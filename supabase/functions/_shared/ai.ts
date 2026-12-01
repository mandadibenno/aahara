// Claude API access: structured outputs, usage and cost tracking, monthly
// budgets and refusal handling. The API key only ever lives here, server-side.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { env, HttpError } from "./http.ts";
import type { Admin } from "./supabase.ts";

export type Effort = "low" | "medium" | "high";

/** Model is configurable per deployment (AI_MODEL). Default: Claude Opus 5.5. */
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
}

/** One structured-output call. Throws HttpError with a user-facing message on refusal or malformed output. */
export async function structured<S extends z.ZodType>(r: StructuredRequest<S>): Promise<{ data: z.infer<S>; model: string }> {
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

export function toHttpError(e: unknown): HttpError {
  if (e instanceof HttpError) return e;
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
