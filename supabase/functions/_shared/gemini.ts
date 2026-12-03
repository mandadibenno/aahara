// Google Gemini API provider (REST, no SDK). Used when AI_PROVIDER=gemini.
// The key lives only in the GEMINI_API_KEY function secret.
//
// Free-tier quotas are per model, so calls walk a list of models: if one is
// unavailable (404) or out of quota (429), the next is tried.
import { z } from "zod";
import { env, HttpError } from "./http.ts";

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/** GEMINI_MODEL may be a comma-separated list, tried in order. */
export function geminiModels(): string[] {
  const list = (Deno.env.get("GEMINI_MODEL") || "gemini-3-flash-preview,gemini-flash-latest,gemini-3.1-flash-lite,gemini-flash-lite-latest")
    .split(",").map((s) => s.trim()).filter(Boolean);
  return [...new Set(list)];
}

/** Light models for quick image checks; they stay available when the big ones are overloaded. */
export function geminiFastModels(): string[] {
  const list = (Deno.env.get("GEMINI_FAST_MODEL") || "gemini-flash-lite-latest,gemini-3.1-flash-lite,gemini-flash-latest")
    .split(",").map((s) => s.trim()).filter(Boolean);
  return [...new Set(list)];
}

export class GeminiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// ---- Content conversion (the app builds Anthropic-style blocks; map them to Gemini parts) ----

export type Part = Record<string, unknown>;
export interface Content {
  role: "user" | "model";
  parts: Part[];
}

type Block =
  | { type: "text"; text: string }
  | { type: "image" | "document"; source: { type: "base64"; media_type: string; data: string } }
  | { type: string; [k: string]: unknown };

export function toParts(content: string | Block[]): Part[] {
  if (typeof content === "string") return [{ text: content }];
  const parts: Part[] = [];
  for (const b of content) {
    if (b.type === "text") parts.push({ text: (b as { text: string }).text });
    else if ((b.type === "image" || b.type === "document") && (b as { source?: { type?: string } }).source?.type === "base64") {
      const s = (b as { source: { media_type: string; data: string } }).source;
      parts.push({ inlineData: { mimeType: s.media_type, data: s.data } });
    }
  }
  return parts;
}

/** Zod schema -> plain JSON Schema accepted by responseJsonSchema / parametersJsonSchema. */
export function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const js = z.toJSONSchema(schema, { target: "draft-2020-12", unrepresentable: "any" }) as Record<string, unknown>;
  delete js.$schema;
  return js;
}

// ---- HTTP ----

export interface Usage {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  cachedContentTokenCount?: number;
}

export interface GenResponse {
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: Usage;
  modelVersion?: string;
}

const RETRY_NEXT = new Set([404, 429, 500, 503]);

/** POSTs to each model in turn until one accepts the request. Returns the open Response. */
type PostOptions = { models?: string[]; quick?: boolean; /** total time to find a model that answers */ deadlineMs?: number };
/** Test switch (server secret GEMINI_SIMULATE): "down" = every call fails at once, "slow" = no answer
 *  until the time limit. Used to check that Ojas keeps working when Gemini is unavailable. */
const simulate = () => (Deno.env.get("GEMINI_SIMULATE") ?? "").trim().toLowerCase();
/** How long a streamed reply may take to start, and how long it may then go silent. */
export const STREAM_START_MS = 20_000;
export const STREAM_IDLE_MS = 30_000;
async function post(method: "generateContent" | "streamGenerateContent", body: unknown, opts: PostOptions = {}): Promise<{ res: Response; model: string; abort: () => void }> {
  // Tolerate stray whitespace or quotes from pasting the key into a shell.
  const key = env("GEMINI_API_KEY").trim().replace(/^["']|["']$/g, "");
  let last: GeminiError | null = null;
  // Time budget for finding a model that answers. Background jobs are stopped by the platform after
  // about 150 s, so a plan attempt must fail cleanly (and be retried) well before that.
  const stream = method === "streamGenerateContent";
  const budget = opts.deadlineMs ?? (opts.quick ? 25_000 : 70_000);
  const deadline = Date.now() + budget;
  // Two rounds: if every model was busy (500/503), wait a moment and try the list once more.
  for (let round = 0; round < (opts.quick || budget < 30_000 ? 1 : 2); round++) {
  if (round === 1) {
    if (!last || ![500, 503].includes(last.status) || Date.now() > deadline - 10_000) break;
    await new Promise((r) => setTimeout(r, 2500));
  }
  for (const model of opts.models ?? geminiModels()) {
    const remaining = deadline - Date.now();
    if (remaining < 3_000) break;
    const url = `${BASE}/${encodeURIComponent(model)}:${method}${method === "streamGenerateContent" ? "?alt=sse" : ""}`;
    let res: Response;
    // A stream must START within STREAM_START_MS (a busy model can sit silent for minutes while the
    // next one would answer at once); once started, generateStream watches for it going quiet.
    const ctrl = new AbortController();
    const limit = stream ? Math.min(STREAM_START_MS, remaining) : Math.min(remaining, opts.quick ? 20_000 : 60_000);
    const sim = simulate();
    if (sim === "down") { last = new GeminiError(503, `${model}: simulated outage`); continue; }
    if (sim === "slow") { await new Promise((r) => setTimeout(r, limit)); last = new GeminiError(0, `${model}: no answer in time (simulated)`); continue; }
    const timer = setTimeout(() => ctrl.abort(), limit);
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
    } catch (e) {
      clearTimeout(timer);
      last = new GeminiError(0, ctrl.signal.aborted ? `${model}: no answer in time` : e instanceof Error ? e.message : String(e));
      console.error("gemini", last.message);
      continue;
    }
    if (stream) clearTimeout(timer);
    if (res.ok) return { res, model, abort: () => ctrl.abort() };
    const text = await res.text().catch(() => "");
    let msg = text.slice(0, 500);
    try {
      msg = JSON.parse(text)?.error?.message ?? msg;
    } catch { /* not JSON */ }
    last = new GeminiError(res.status, `${model}: ${msg}`);
    console.error("gemini error", res.status, model, msg);
    if (/api key/i.test(msg)) last = new GeminiError(401, msg); // Google reports a bad key as 400
    if (!RETRY_NEXT.has(res.status)) break;
  }
  }
  throw last ?? new GeminiError(500, "No Gemini model configured.");
}

export function systemInstruction(texts: string[]) {
  return { parts: texts.filter(Boolean).map((text) => ({ text })) };
}

export async function generate(body: Record<string, unknown>, opts?: PostOptions): Promise<{ data: GenResponse; model: string }> {
  const { res, model } = await post("generateContent", body, opts);
  const data = await res.json() as GenResponse;
  return { data, model: data.modelVersion || model };
}

/** Streams a generateContent call; yields each SSE chunk. */
export async function* generateStream(body: Record<string, unknown>, opts?: PostOptions): AsyncGenerator<GenResponse & { model: string }> {
  const { res, model, abort } = await post("streamGenerateContent", body, opts);
  if (!res.body) return;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  while (true) {
    let idle: ReturnType<typeof setTimeout> | undefined;
    const quiet = new Promise<never>((_, reject) => {
      idle = setTimeout(() => {
        abort();
        reject(new GeminiError(504, `${model}: the reply stopped part-way`));
      }, STREAM_IDLE_MS);
    });
    let step: ReadableStreamReadResult<string>;
    try {
      step = await Promise.race([reader.read(), quiet]);
    } finally {
      clearTimeout(idle);
    }
    const { value, done } = step;
    if (done) break;
    buf += value;
    let idx;
    while ((idx = buf.search(/\r?\n\r?\n/)) >= 0) {
      const event = buf.slice(0, idx);
      buf = buf.slice(idx).replace(/^\r?\n\r?\n/, "");
      const data = event.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
      if (!data) continue;
      try {
        const chunk = JSON.parse(data) as GenResponse;
        yield { ...chunk, model: chunk.modelVersion || model };
      } catch {
        console.error("gemini: unparseable SSE chunk");
      }
    }
  }
}

export const BLOCKED = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT"]);

export function textOf(r: GenResponse): string {
  return (r.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => typeof p.text === "string" && !p.thought)
    .map((p) => p.text as string).join("");
}

/** Gemini usage in the shape the app records (thinking tokens are billed as output). */
export function usageOf(u: Usage | undefined) {
  return {
    input_tokens: (u?.promptTokenCount ?? 0) - (u?.cachedContentTokenCount ?? 0),
    output_tokens: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
    cache_read_input_tokens: u?.cachedContentTokenCount ?? 0,
    cache_creation_input_tokens: 0,
  };
}

export function geminiHttpError(e: GeminiError): HttpError {
  if (e.status === 401 || e.status === 403) return new HttpError(500, "The Gemini API key is not valid. Check GEMINI_API_KEY in the server secrets.", "ai_auth");
  if (e.status === 429) {
    return new HttpError(429, "The free AI quota is used up for now. Please try again later (free limits reset daily).", "ai_rate_limit");
  }
  if (e.status === 400) return new HttpError(502, "The AI could not process this request.", "ai_bad_request");
  if (e.status === 0) {
    return /in time/.test(e.message)
      ? new HttpError(503, "Google Gemini is very busy right now. Please try again in a minute.", "ai_busy")
      : new HttpError(503, "Could not reach the AI service. Please try again.", "ai_connection");
  }
  if (e.status === 504) return new HttpError(504, "The AI stopped part-way through. Please try again.", "ai_timeout");
  if (e.status === 503 || e.status === 500) return new HttpError(503, "Google Gemini is very busy right now. Please try again in a minute.", "ai_busy");
  return new HttpError(502, "The AI service had a problem. Please try again.", "ai_error");
}
