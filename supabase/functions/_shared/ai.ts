// AI access: structured outputs, usage and cost tracking, monthly budgets and
// refusal handling. Provider is chosen per deployment with AI_PROVIDER:
// "anthropic" (Claude, default) or "gemini" (Google Gemini). API keys only ever
// live here, server-side.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { env, HttpError } from "./http.ts";
import { BLOCKED, GeminiError, geminiFastModels, geminiHttpError, geminiModels, generate, jsonSchema, systemInstruction, textOf, toParts, usageOf } from "./gemini.ts";
import type { Admin } from "./supabase.ts";

export type Effort = "low" | "medium" | "high";

export type Provider = "anthropic" | "gemini";
export const aiProvider = (): Provider => (Deno.env.get("AI_PROVIDER") === "gemini" ? "gemini" : "anthropic");

/** Claude model (AI_MODEL). Default: Claude Opus 5.5. Gemini models come from GEMINI_MODEL. */
export const aiModel = () => Deno.env.get("AI_MODEL") || "claude-opus-5-5";

// Server-side refusal fallback: if the model declines for policy reasons, the API retries on a fallback model.
const BETAS = ["server-side-fallback-2026-07-01"];

// USD per million tokens. Unknown models are costed at the default model's rates.
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

export interface UsageLike {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

export function costUsd(model: string, u: UsageLike): number {
  // Gemini is used on Google's free tier: no charge. Set GEMINI_PRICE_IN/OUT (USD per million) if billing is enabled.
  if (model.startsWith("gemini")) {
    const pin = Number(Deno.env.get("GEMINI_PRICE_IN") || 0), pout = Number(Deno.env.get("GEMINI_PRICE_OUT") || 0);
    return ((u.input_tokens + (u.cache_read_input_tokens ?? 0)) * pin + u.output_tokens * pout) / 1_000_000;
  }
  const p = PRICES[model] ?? PRICES["claude-opus-5-5"];
  return (
    (u.input_tokens * p.input + u.output_tokens * p.output + (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * p.cacheWrite) / 1_000_000
  );
}

let client: Anthropic | null = null;
export function anthropic(): Anthropic {
  client ??= new Anthropic({ apiKey: env("ANTHROPIC_API_KEY"), maxRetries: 2, timeout: 180_000 });
  return client;
}

export async function checkBudget(a: Admin, userId: string): Promise<void> {
  const [spent, settings] = await Promise.all([
    a.rpc("ai_spend_this_month", { p_user: userId }),
    a.from("user_settings").select("ai_monthly_budget_usd").eq("user_id", userId).maybeSingle(),
  ]);
  const budget = Number(settings.data?.ai_monthly_budget_usd ?? 15);
  if (Number(spent.data ?? 0) >= budget) {
    throw new HttpError(402, `This month's AI budget ($${budget}) is used up. Raise it in Settings, or it resets on the 1st.`, "ai_budget");
  }
}

/** Records usage, split evenly between the people a call served (e.g. a shared meal plan). */
export async function recordUsage(a: Admin, userIds: (string | null)[], task: string, model: string, u: UsageLike): Promise<void> {
  const ids = userIds.length ? userIds : [null];
  const share = 1 / ids.length;
  const rows = ids.map((id) => ({
    user_id: id,
    task,
    model,
    input_tokens: Math.round(u.input_tokens * share),
    output_tokens: Math.round(u.output_tokens * share),
    cache_read_tokens: Math.round((u.cache_read_input_tokens ?? 0) * share),
    cache_write_tokens: Math.round((u.cache_creation_input_tokens ?? 0) * share),
    cost_usd: Math.round(costUsd(model, u) * share * 100000) / 100000,
  }));
  const { error } = await a.from("ai_usage").insert(rows);
  if (error) console.error("ai_usage insert failed", error.message);
}

export interface StructuredRequest<S extends z.ZodType> {
  admin: Admin;
  task: string;
  billTo: string[];
  system: string; // stable text, cached
  context?: string; // per-request text appended to the system prompt, not cached
  content: string | Anthropic.Beta.BetaContentBlockParam[];
  schema: S;
  effort: Effort;
  maxTokens?: number;
  /** Quick, time-critical calls (camera checks): fast Gemini models only, give up within ~30 s. */
  fast?: boolean;
  /** Someone is waiting: give Gemini at most this long (ms) before using the backup or failing. */
  timeoutMs?: number;
}

/** Optional backup when Gemini is busy or down: Claude Haiku, only if ANTHROPIC_API_KEY is set on the server. */
export const backupModel = () => Deno.env.get("AI_BACKUP_MODEL") || "claude-haiku-5-5";
export const backupAvailable = () => aiProvider() === "gemini" && !!Deno.env.get("ANTHROPIC_API_KEY");
const BACKUP_TIMEOUT_MS = 25_000;

/** Gemini didn't answer (busy, rate-limited, down or too slow), as opposed to refusing or a bad request. */
export function geminiUnavailable(e: unknown): boolean {
  if (e instanceof GeminiError) return [0, 404, 429, 500, 502, 503, 504].includes(e.status);
  return e instanceof HttpError && ["ai_busy", "ai_timeout", "ai_rate_limit", "ai_connection"].includes(String((e as { code?: string }).code ?? ""));
}

/** The backup call: Claude Haiku with structured output, low effort, a short time limit and no retries. */
async function structuredBackup<S extends z.ZodType>(r: StructuredRequest<S>): Promise<{ data: z.infer<S>; model: string }> {
  const model = backupModel();
  const system: Anthropic.Beta.BetaTextBlockParam[] = [{ type: "text", text: r.system }];
  if (r.context) system.push({ type: "text", text: r.context });
  let res;
  try {
    res = await anthropic().beta.messages.parse({
      model,
      max_tokens: Math.min(r.maxTokens ?? 8000, 8000),
      thinking: { type: "adaptive" },
      output_config: { effort: "low", format: betaZodOutputFormat(r.schema) },
      system,
      messages: [{ role: "user", content: r.content }],
    }, { timeout: BACKUP_TIMEOUT_MS, maxRetries: 0 });
  } catch (e) {
    throw toHttpError(e);
  }
  await recordUsage(r.admin, r.billTo, r.task, res.model ?? model, res.usage);
  if (res.stop_reason === "refusal") throw new HttpError(422, "The AI declined this request. Try rephrasing, or ask your doctor directly.", "ai_refusal");
  if (!res.parsed_output) throw new HttpError(502, "The AI returned an unexpected format. Please try again.", "ai_format");
  return { data: res.parsed_output as z.infer<S>, model: res.model ?? model };
}

/** One structured-output call. Throws HttpError with a user-facing message on refusal or malformed output. */
export async function structured<S extends z.ZodType>(r: StructuredRequest<S>): Promise<{ data: z.infer<S>; model: string }> {
  if (aiProvider() === "gemini") {
    try {
      return await structuredGemini(r);
    } catch (e) {
      if (!backupAvailable() || !geminiUnavailable(e)) throw toHttpError(e);
      console.error("gemini unavailable, using backup", r.task, e instanceof Error ? e.message : e);
      return await structuredBackup(r);
    }
  }
  const model = aiModel();
  const system: Anthropic.Beta.BetaTextBlockParam[] = [{ type: "text", text: r.system, cache_control: { type: "ephemeral" } }];
  if (r.context) system.push({ type: "text", text: r.context });
  let res;
  try {
    res = await anthropic().beta.messages.parse({
      model,
      max_tokens: r.maxTokens ?? 16000,
      betas: BETAS,
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: r.effort, format: betaZodOutputFormat(r.schema) },
      system,
      messages: [{ role: "user", content: r.content }],
    });
  } catch (e) {
    throw toHttpError(e);
  }
  await recordUsage(r.admin, r.billTo, r.task, res.model ?? model, res.usage);
  if (res.stop_reason === "refusal") {
    throw new HttpError(422, "The AI declined this request. Try rephrasing, or ask your doctor directly.", "ai_refusal");
  }
  if (res.stop_reason === "max_tokens") throw new HttpError(502, "The AI response was cut off. Please try again.", "ai_truncated");
  if (!res.parsed_output) throw new HttpError(502, "The AI returned an unexpected format. Please try again.", "ai_format");
  return { data: res.parsed_output as z.infer<S>, model: res.model ?? model };
}

const THINKING: Record<Effort, string> = { low: "LOW", medium: "MEDIUM", high: "HIGH" };

/** Gemini thinking level, only for Gemini 3+ models (older ones reject thinkingLevel). */
export function geminiThinking(effort: Effort): Record<string, unknown> {
  return /gemini-[3-9]/.test(geminiModels()[0] ?? "") ? { thinkingConfig: { thinkingLevel: THINKING[effort] } } : {};
}

async function structuredGemini<S extends z.ZodType>(r: StructuredRequest<S>): Promise<{ data: z.infer<S>; model: string }> {
  const body = {
    systemInstruction: systemInstruction([r.system, r.context ?? ""]),
    contents: [{ role: "user", parts: toParts(r.content as never) }],
    generationConfig: {
      responseMimeType: "application/json",
      responseJsonSchema: jsonSchema(r.schema),
      maxOutputTokens: Math.max(r.maxTokens ?? 16000, 16000),
      ...geminiThinking(r.effort),
    },
  };
  // Free-tier models occasionally return JSON that does not match the schema; try once more.
  for (let attempt = 0; attempt < 2; attempt++) {
    let res;
    try {
      res = await generate(body, r.fast ? { models: geminiFastModels(), quick: true, deadlineMs: r.timeoutMs } : r.timeoutMs ? { deadlineMs: r.timeoutMs } : undefined);
    } catch (e) {
      if (geminiUnavailable(e)) throw e; // lets structured() switch to the backup
      throw toHttpError(e);
    }
    const { data, model } = res;
    await recordUsage(r.admin, r.billTo, r.task, model, usageOf(data.usageMetadata));
    const finish = data.candidates?.[0]?.finishReason ?? "";
    if (data.promptFeedback?.blockReason || BLOCKED.has(finish)) {
      throw new HttpError(422, "The AI declined this request. Try rephrasing, or ask your doctor directly.", "ai_refusal");
    }
    if (finish === "MAX_TOKENS") throw new HttpError(502, "The AI response was cut off. Please try again.", "ai_truncated");
    let json: unknown;
    try {
      json = JSON.parse(textOf(data).trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
    } catch {
      continue;
    }
    const parsed = r.schema.safeParse(json);
    if (parsed.success) return { data: parsed.data as z.infer<S>, model };
    console.error("gemini schema mismatch", r.task, parsed.error.issues.slice(0, 3));
  }
  throw new HttpError(502, "The AI returned an unexpected format. Please try again.", "ai_format");
}

export function toHttpError(e: unknown): HttpError {
  if (e instanceof HttpError) return e;
  if (e instanceof GeminiError) return geminiHttpError(e);
  if (e instanceof Anthropic.AuthenticationError) return new HttpError(500, "The AI service key is not set up correctly.", "ai_auth");
  if (e instanceof Anthropic.RateLimitError) return new HttpError(429, "The AI service is busy. Please try again in a minute.", "ai_rate_limit");
  if (e instanceof Anthropic.BadRequestError) {
    console.error("AI bad request", e.message);
    return new HttpError(502, "The AI could not process this request.", "ai_bad_request");
  }
  if (e instanceof Anthropic.APIError) return new HttpError(502, "The AI service had a problem. Please try again.", "ai_error");
  if (e instanceof Anthropic.APIConnectionError) return new HttpError(503, "Could not reach the AI service. Please try again.", "ai_connection");
  console.error(e);
  return new HttpError(500, "Unexpected error while talking to the AI service.");
}

export const SAFETY_RULES = `Safety rules (always apply):
- You support general wellness, nutrition and fitness. You do not diagnose, and you never start, stop or change prescribed medicines or treatments; refer those questions to the person's doctor.
- When data suggests something needs medical attention (abnormal labs flagged "see_doctor" or "urgent", chest pain, fainting, severe symptoms, pregnancy, eating-disorder signs), say so clearly and recommend a qualified professional.
- Never plan below the person's calorie floor (1,200 kcal women / 1,500 kcal men) or promise unrealistic results. Favour sustainable habits over restriction.
- Keep sources straight: lab values "clinical" are confirmed by the person; "clinical_extracted" were read from a report by AI and are unconfirmed; "wearable" values are device estimates; your own suggestions are AI-generated.
- Respect allergies and diet type strictly.`;
