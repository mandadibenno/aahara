// AI access for every feature: one structured() call that the router sends to the most suitable
// provider (OpenAI, Google Gemini or Anthropic Claude) under the admin's configuration, with privacy
// rules, budgets, usage and cost tracking, controlled retries and fallback. API keys only ever live in
// Edge Function secrets, server-side.
//
// Fallback rules:
// - only when a provider is unavailable (outage, time-out, rate limit, bad key), never after a refusal
// - only to providers allowed for the task's data (see core/airouter.ts)
// - a format error is retried once on the same provider; then the next candidate is tried
import type { z } from "zod";
import { routeFor, recordAttempt, noteOutage, noteSuccess } from "./aiconfig.ts";
import { noRouteMessage, taskSpec } from "./core/airouter.ts";
import type { Effort as RouterEffort, Modality, ProviderId } from "./core/airouter.ts";
import { HttpError, sha256Hex } from "./http.ts";
import { errorCode, structuredOnce, toHttpError, unavailable } from "./llm.ts";
import type { Content_ } from "./llm.ts";
import { safetyId } from "./openai.ts";
import type { Admin } from "./supabase.ts";

export { checkBudget } from "./aiconfig.ts";
export { toHttpError } from "./llm.ts";
export type Effort = RouterEffort;

export interface StructuredRequest<S extends z.ZodType> {
  admin: Admin;
  task: string;
  billTo: string[];
  system: string; // stable text, cached
  context?: string; // per-request text after the system prompt, not cached
  content: Content_;
  schema: S;
  effort: Effort;
  maxTokens?: number;
  /** Quick, time-critical calls (camera checks): each provider's fast model, short time limit. */
  fast?: boolean;
  /** Someone is waiting: the time each provider gets before the next is tried. */
  timeoutMs?: number;
  /** Repeatable, non-personal results (the same food description, the same label photo) are reused for
   *  this many hours. The key is a hash of the request; nothing personal is stored with it. */
  cacheHours?: number;
  signal?: AbortSignal;
}

/** Which kinds of input a request carries, so it only goes to a provider that accepts them. */
export function modalities(content: Content_): Modality[] {
  if (typeof content === "string") return ["text"];
  const m = new Set<Modality>(["text"]);
  for (const b of content) {
    const src = (b as { source?: { media_type?: string } }).source;
    if (b.type === "image") m.add("image");
    else if (b.type === "document") m.add(src?.media_type === "application/pdf" ? "pdf" : "text");
    if (src?.media_type?.startsWith("audio/")) m.add("audio");
  }
  return [...m];
}
const count = (content: Content_, type: string) => (typeof content === "string" ? 0 : content.filter((b) => b.type === type).length);

const REFUSED = () => new HttpError(422, "The AI declined this request. Try rephrasing, or ask your doctor directly.", "ai_refusal");

/** One structured-output call. Throws HttpError with a user-facing message when nothing can answer. */
export async function structured<S extends z.ZodType>(r: StructuredRequest<S>): Promise<{ data: z.infer<S>; model: string; provider: ProviderId }> {
  const spec = taskSpec(r.task);
  const inputs = modalities(r.content);
  const cacheKey = r.cacheHours ? (await sha256Hex(`${r.task}\n${r.system}\n${r.context ?? ""}\n${JSON.stringify(r.content)}`)).slice(0, 64) : null;
  if (cacheKey) {
    const { data: hit } = await r.admin.from("ai_response_cache").select("response, model").eq("key", cacheKey).gt("expires_at", new Date().toISOString()).maybeSingle();
    const parsed = hit ? r.schema.safeParse(hit.response) : null;
    if (parsed?.success) {
      const provider = (hit!.model.startsWith("gemini") ? "gemini" : hit!.model.startsWith("claude") ? "anthropic" : "openai") as ProviderId;
      await recordAttempt(r.admin, { userIds: r.billTo, task: r.task, provider, model: hit!.model, usage: { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0 }, status: "cached", latencyMs: 0 });
      return { data: parsed.data, model: hit!.model, provider };
    }
  }

  const { routing } = await routeFor(r.admin, r.task, { inputs, fast: r.fast, effort: r.effort, userIds: r.billTo });
  if (!routing.candidates.length) {
    // Only a cooling-down provider is worth retrying; a privacy block, a switched-off task or a
    // missing key won't change on retry, so fail once (403 is permanent for the task queue).
    const transient = routing.blocked.some((b) => b.reason === "cooling_down");
    throw new HttpError(transient ? 503 : 403, noRouteMessage(routing), "ai_unavailable");
  }
  const sid = r.billTo[0] ? await safetyId(r.billTo[0]) : undefined;
  const timeoutMs = r.timeoutMs ?? (r.fast ? 25_000 : spec.interactive ? 30_000 : 90_000);
  let lastError: unknown = null;
  let attempt = 0;
  let from: ProviderId | null = null;

  for (const c of routing.candidates) {
    for (let tryNo = 0; tryNo < 2; tryNo++) { // a second try only after a format error
      attempt++;
      const t0 = Date.now();
      try {
        const res = await structuredOnce({
          provider: c.provider, model: c.model, task: r.task, effort: routing.effort, system: r.system, context: r.context, content: r.content,
          schema: r.schema, maxTokens: r.maxTokens, timeoutMs, fast: r.fast, critical: spec.critical, safetyId: sid, signal: r.signal,
        });
        noteSuccess(c.provider);
        await recordAttempt(r.admin, {
          userIds: r.billTo, task: r.task, provider: c.provider, model: res.model, usage: res.usage,
          status: res.finish === "ok" ? "ok" : res.finish === "refused" ? "refused" : "error", attempt, fallbackFrom: from,
          latencyMs: Date.now() - t0, images: count(r.content, "image"), documents: count(r.content, "document"),
          errorCode: res.finish === "ok" || res.finish === "refused" ? null : `${c.provider}_${res.finish}`, requestId: crypto.randomUUID(),
        });
        if (res.finish === "refused") throw REFUSED(); // never shop a refusal around
        if (res.finish === "ok" && res.data != null) {
          if (cacheKey) {
            await r.admin.from("ai_response_cache").upsert({
              key: cacheKey, task: r.task, model: res.model, response: res.data, expires_at: new Date(Date.now() + r.cacheHours! * 3_600_000).toISOString(),
            });
          }
          return { data: res.data, model: res.model, provider: c.provider };
        }
        lastError = new HttpError(502, res.finish === "truncated" ? "The AI response was cut off. Please try again." : "The AI returned an unexpected format. Please try again.", `ai_${res.finish}`);
        if (res.finish === "truncated") break; // the same call would be cut off again
        console.error("ai format mismatch", r.task, c.provider, res.model);
      } catch (e) {
        if (e instanceof HttpError && e.code === "ai_refusal") throw e;
        lastError = e;
        if (!unavailable(e)) {
          await recordAttempt(r.admin, { userIds: r.billTo, task: r.task, provider: c.provider, model: c.model, usage: { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0 }, status: "error", attempt, fallbackFrom: from, latencyMs: Date.now() - t0, errorCode: errorCode(e) });
          throw toHttpError(e);
        }
        noteOutage(c.provider);
        console.error("ai provider unavailable", r.task, c.provider, errorCode(e));
        await recordAttempt(r.admin, { userIds: r.billTo, task: r.task, provider: c.provider, model: c.model, usage: { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0 }, status: "error", attempt, fallbackFrom: from, latencyMs: Date.now() - t0, errorCode: errorCode(e) });
        break; // next provider
      }
    }
    from = c.provider;
  }
  throw toHttpError(lastError);
}

export const SAFETY_RULES = `Safety rules (always apply):
- You support general wellness, nutrition and fitness. You do not diagnose, and you never start, stop or change prescribed medicines or treatments; refer those questions to the person's doctor.
- When data suggests something needs medical attention (abnormal labs flagged "see_doctor" or "urgent", chest pain, fainting, severe symptoms, pregnancy, eating-disorder signs), say so clearly and recommend a qualified professional.
- Never plan below the person's calorie floor (1,200 kcal women / 1,500 kcal men) or promise unrealistic results. Favour sustainable habits over restriction.
- Keep sources straight: lab values "clinical" are confirmed by the person; "clinical_extracted" were read from a report by AI and are unconfirmed; "wearable" values are device estimates; your own suggestions are AI-generated.
- Respect allergies and diet type strictly.`;
