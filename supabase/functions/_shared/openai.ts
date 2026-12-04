// OpenAI Responses API (REST, no SDK). The key lives only in the OPENAI_API_KEY function secret and is
// never logged or returned. Every request sets store: false, so OpenAI doesn't keep the response for
// later retrieval; reasoning is carried between tool rounds as encrypted content instead.
import type { z } from "zod";
import { env, sha256Hex } from "./http.ts";
import { jsonSchema } from "./gemini.ts";
import type { TokenUsage } from "./core/airouter.ts";

const URL = "https://api.openai.com/v1/responses";
export const OPENAI_DEFAULT_MODEL = "gpt-6-luna";
export const openaiConfigured = () => !!Deno.env.get("OPENAI_API_KEY")?.trim();
export const openaiModel = () => Deno.env.get("OPENAI_MODEL")?.trim() || OPENAI_DEFAULT_MODEL;

export class OpenAIError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

// ---- Input conversion (the app builds Anthropic-style content blocks) ----

type Block =
  | { type: "text"; text: string }
  | { type: "image" | "document"; source: { type: "base64"; media_type: string; data: string } }
  | { type: string; [k: string]: unknown };

export function toInputContent(content: string | Block[]): Record<string, unknown>[] {
  if (typeof content === "string") return [{ type: "input_text", text: content }];
  const out: Record<string, unknown>[] = [];
  for (const b of content) {
    if (b.type === "text") out.push({ type: "input_text", text: (b as { text: string }).text });
    else if ((b.type === "image" || b.type === "document") && (b as { source?: { type?: string } }).source?.type === "base64") {
      const s = (b as { source: { media_type: string; data: string } }).source;
      if (s.media_type === "application/pdf") out.push({ type: "input_file", filename: "document.pdf", file_data: `data:application/pdf;base64,${s.data}` });
      else out.push({ type: "input_image", image_url: `data:${s.media_type};base64,${s.data}`, detail: "auto" });
    }
  }
  return out;
}

// ---- Strict JSON schema ----
// Strict structured outputs need every property listed as required and no extra properties. Optional
// fields become "nullable and required"; the nulls are removed again before the zod check.

type JS = Record<string, unknown>;
class NotStrict extends Error {}

function nullable(p: JS): JS {
  if (typeof p.type === "string") {
    const out: JS = { ...p, type: [p.type, "null"] };
    if (Array.isArray(p.enum)) out.enum = [...p.enum, null];
    return out;
  }
  if (Array.isArray(p.type)) return p.type.includes("null") ? p : { ...p, type: [...p.type, "null"] };
  if (Array.isArray(p.anyOf)) return { ...p, anyOf: [...p.anyOf as JS[], { type: "null" }] };
  return { anyOf: [p, { type: "null" }] };
}

function strictify(s: JS): JS {
  if (s.$ref) return s;
  const out: JS = { ...s };
  if (Array.isArray(s.anyOf) || Array.isArray(s.oneOf)) {
    out.anyOf = ((s.anyOf ?? s.oneOf) as JS[]).map(strictify);
    delete out.oneOf;
  }
  if (s.allOf) throw new NotStrict();
  const isObject = s.type === "object" || (Array.isArray(s.type) && s.type.includes("object")) || !!s.properties;
  if (isObject) {
    const props = (s.properties ?? {}) as Record<string, JS>;
    if (!s.properties && s.additionalProperties && typeof s.additionalProperties === "object") throw new NotStrict(); // records
    const required = new Set((s.required as string[] | undefined) ?? []);
    out.properties = Object.fromEntries(Object.entries(props).map(([k, v]) => [k, required.has(k) ? strictify(v) : nullable(strictify(v))]));
    out.required = Object.keys(props);
    out.additionalProperties = false;
    delete out.propertyNames;
  }
  if (s.items && typeof s.items === "object" && !Array.isArray(s.items)) out.items = strictify(s.items as JS);
  if (s.$defs) out.$defs = Object.fromEntries(Object.entries(s.$defs as Record<string, JS>).map(([k, v]) => [k, strictify(v)]));
  const typed = out.type || out.anyOf || out.$ref || out.enum || out.const !== undefined;
  if (!typed) throw new NotStrict(); // "any" values can't be strict
  return out;
}

/** The schema for text.format / tool parameters, and whether strict mode can be used. */
export function schemaFor(schema: z.ZodType): { schema: JS; strict: boolean; original: JS } {
  const original = jsonSchema(schema);
  try {
    return { schema: strictify(original), strict: true, original };
  } catch (e) {
    if (e instanceof NotStrict) return { schema: original, strict: false, original };
    throw e;
  }
}

/** Removes nulls the strict schema added for optional fields, guided by the original schema. */
export function dropOptionalNulls(value: unknown, schema: JS, defs: Record<string, JS> = (schema.$defs as Record<string, JS>) ?? {}): unknown {
  let s = schema;
  if (typeof s.$ref === "string") s = defs[s.$ref.replace(/^#\/\$defs\//, "")] ?? s;
  if (Array.isArray(value)) {
    const items = (s.items as JS | undefined) ?? firstVariant(s, "array")?.items as JS | undefined;
    return items ? value.map((v) => dropOptionalNulls(v, items, defs)) : value;
  }
  if (value && typeof value === "object") {
    const obj = s.properties ? s : firstVariant(s, "object") ?? s;
    const props = (obj.properties ?? {}) as Record<string, JS>;
    const required = new Set((obj.required as string[] | undefined) ?? []);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null && !required.has(k)) continue;
      out[k] = props[k] ? dropOptionalNulls(v, props[k], defs) : v;
    }
    return out;
  }
  return value;
}
function firstVariant(s: JS, type: string): JS | undefined {
  return ((s.anyOf ?? s.oneOf) as JS[] | undefined)?.find((v) => v.type === type || (type === "object" && !!v.properties) || (type === "array" && !!v.items));
}

// ---- Responses ----

export interface OutputItem {
  type: string;
  id?: string;
  role?: string;
  content?: { type: string; text?: string; refusal?: string }[];
  call_id?: string;
  name?: string;
  arguments?: string;
  encrypted_content?: string;
  summary?: unknown[];
}
export interface OAUsage {
  input_tokens?: number;
  input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
  output_tokens?: number;
  output_tokens_details?: { reasoning_tokens?: number };
}
export interface OAResponse {
  id?: string;
  model?: string;
  status?: string;
  output?: OutputItem[];
  usage?: OAUsage;
  incomplete_details?: { reason?: string } | null;
  error?: { message?: string; code?: string } | null;
}

export function usageOf(u: OAUsage | undefined): TokenUsage {
  const cached = u?.input_tokens_details?.cached_tokens ?? 0;
  const cacheWrite = u?.input_tokens_details?.cache_write_tokens ?? 0;
  const reasoning = u?.output_tokens_details?.reasoning_tokens ?? 0;
  return {
    input: Math.max(0, (u?.input_tokens ?? 0) - cached - cacheWrite),
    cached,
    cacheWrite,
    output: Math.max(0, (u?.output_tokens ?? 0) - reasoning),
    reasoning,
  };
}

export const outputText = (r: OAResponse) =>
  (r.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []).filter((c) => c.type === "output_text").map((c) => c.text ?? "").join("");
export const refusalOf = (r: OAResponse) =>
  (r.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []).find((c) => c.type === "refusal")?.refusal ?? null;
export const functionCalls = (r: OAResponse) => (r.output ?? []).filter((o) => o.type === "function_call");

/** A hashed, stable id per person so OpenAI can spot abuse without learning who they are. */
export const safetyId = async (userId: string) => (await sha256Hex(`ojas:${userId}`)).slice(0, 32);

export interface CallOptions {
  /** Total time for the call (including one retry). */
  timeoutMs: number;
  signal?: AbortSignal;
}

function key(): string {
  return env("OPENAI_API_KEY").trim().replace(/^["']|["']$/g, "");
}

async function errorOf(res: Response): Promise<OpenAIError> {
  const text = await res.text().catch(() => "");
  let msg = text.slice(0, 300), code: string | undefined;
  try {
    const j = JSON.parse(text);
    msg = j?.error?.message ?? msg;
    code = j?.error?.code ?? j?.error?.type;
  } catch { /* not JSON */ }
  // Never echo anything that looks like a key.
  return new OpenAIError(res.status, msg.replace(/sk-[A-Za-z0-9_-]{8,}/g, "sk-…"), code);
}

const RETRYABLE = new Set([500, 502, 503]);

async function post(body: JS, opts: CallOptions & { stream?: boolean; startMs?: number }): Promise<{ res: Response; abort: () => void; clear: () => void }> {
  const deadline = Date.now() + opts.timeoutMs;
  let last: OpenAIError | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining < 2_000) break;
    if (attempt === 1) await new Promise((r) => setTimeout(r, 300 + Math.random() * 400));
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const limit = opts.stream ? Math.min(opts.startMs ?? remaining, remaining) : remaining;
    const timer = setTimeout(() => ctrl.abort(), limit);
    let res: Response;
    try {
      res = await fetch(URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${key()}`, "User-Agent": "Ojas/1.0" },
        body: JSON.stringify({ ...body, stream: !!opts.stream }),
        signal: ctrl.signal,
      });
    } catch (e) {
      clearTimeout(timer);
      if (opts.signal?.aborted) throw new OpenAIError(499, "cancelled", "cancelled");
      last = new OpenAIError(0, ctrl.signal.aborted ? "no answer in time" : e instanceof Error ? e.message : String(e), ctrl.signal.aborted ? "timeout" : "connection");
      break; // a timeout uses the whole budget; let the router try another provider
    }
    // A stream's start limit ends here; a plain call keeps its timer until the body is read.
    if (opts.stream) clearTimeout(timer);
    if (res.ok) return { res, abort: () => ctrl.abort(), clear: () => { clearTimeout(timer); opts.signal?.removeEventListener("abort", onAbort); } };
    clearTimeout(timer);
    last = await errorOf(res);
    console.error("openai error", res.status, last.code ?? "", last.message.slice(0, 200));
    if (!RETRYABLE.has(res.status)) break;
  }
  throw last ?? new OpenAIError(0, "no answer in time", "timeout");
}

/** One non-streaming Responses call. */
export async function respond(body: JS, opts: CallOptions): Promise<OAResponse> {
  const { res, clear } = await post(body, opts);
  let data: OAResponse;
  try {
    data = await res.json() as OAResponse;
  } catch {
    throw new OpenAIError(0, "no answer in time", "timeout");
  } finally {
    clear();
  }
  if (data.status === "failed") throw new OpenAIError(500, data.error?.message ?? "response failed", data.error?.code ?? "failed");
  return data;
}

export interface StreamEvent { type: string; delta?: string; item?: OutputItem; response?: OAResponse; message?: string; code?: string }

/** Streams a Responses call; yields each server event. A stream must start within startMs and may not
 *  go silent for longer than idleMs. */
export async function* respondStream(body: JS, opts: CallOptions & { startMs: number; idleMs: number }): AsyncGenerator<StreamEvent> {
  const { res, abort, clear } = await post(body, { ...opts, stream: true });
  if (!res.body) return;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const onAbort = () => abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  let buf = "";
  try {
    while (true) {
      let idle: ReturnType<typeof setTimeout> | undefined;
      const quiet = new Promise<never>((_, reject) => {
        idle = setTimeout(() => {
          abort();
          reject(new OpenAIError(504, "the reply stopped part-way", "stalled"));
        }, opts.idleMs);
      });
      let step: ReadableStreamReadResult<string>;
      try {
        step = await Promise.race([reader.read(), quiet]);
      } finally {
        clearTimeout(idle);
      }
      if (step.done) break;
      buf += step.value;
      let idx;
      while ((idx = buf.search(/\r?\n\r?\n/)) >= 0) {
        const raw = buf.slice(0, idx);
        buf = buf.slice(idx).replace(/^\r?\n\r?\n/, "");
        const data = raw.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
        if (!data || data === "[DONE]") continue;
        try {
          yield JSON.parse(data) as StreamEvent;
        } catch {
          console.error("openai: unparseable SSE chunk");
        }
      }
    }
  } finally {
    opts.signal?.removeEventListener("abort", onAbort);
    clear();
  }
}

/** Whether the model id is available to this API key (GET /v1/models/{id}). Null if it couldn't be checked. */
export async function modelAvailable(model: string): Promise<boolean | null> {
  try {
    const res = await fetch(`https://api.openai.com/v1/models/${encodeURIComponent(model)}`, { headers: { Authorization: `Bearer ${key()}`, "User-Agent": "Ojas/1.0" }, signal: AbortSignal.timeout(10_000) });
    await res.body?.cancel();
    return res.ok ? true : res.status === 404 ? false : null;
  } catch {
    return null;
  }
}

/** Didn't answer (busy, rate-limited, down, slow or misconfigured), as opposed to refusing or a bad request. */
export const openaiUnavailable = (e: unknown) => e instanceof OpenAIError && [0, 401, 403, 404, 408, 409, 429, 500, 502, 503, 504].includes(e.status);
