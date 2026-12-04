// One interface over the three providers: a structured (JSON) call, and a streamed chat with tools.
// The router (core/airouter.ts) decides which provider runs; this file only speaks each API.
// Within one chat turn a single provider handles every tool round, so each adapter keeps its own
// native transcript (OpenAI encrypted reasoning, Gemini thought signatures, Claude thinking blocks).
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { env, HttpError } from "./http.ts";
import { BLOCKED, GeminiError, geminiFastModels, geminiModels, generate, generateStream, jsonSchema, systemInstruction, textOf, toParts } from "./gemini.ts";
import type { Content, Part, Usage as GeminiUsage } from "./gemini.ts";
import { dropOptionalNulls, OpenAIError, openaiUnavailable, outputText, refusalOf, respond, respondStream, schemaFor, toInputContent, usageOf as openaiUsage } from "./openai.ts";
import type { OutputItem } from "./openai.ts";
import type { Effort, ProviderId, TokenUsage } from "./core/airouter.ts";

export type Content_ = string | Anthropic.Beta.BetaContentBlockParam[];

// ---- Usage in one shape ----

export function geminiUsage(u: GeminiUsage | undefined): TokenUsage {
  const cached = u?.cachedContentTokenCount ?? 0;
  return { input: Math.max(0, (u?.promptTokenCount ?? 0) - cached), cached, cacheWrite: 0, output: u?.candidatesTokenCount ?? 0, reasoning: u?.thoughtsTokenCount ?? 0 };
}
export function anthropicUsage(u: Anthropic.Beta.BetaUsage | undefined): TokenUsage {
  return { input: u?.input_tokens ?? 0, cached: u?.cache_read_input_tokens ?? 0, cacheWrite: u?.cache_creation_input_tokens ?? 0, output: u?.output_tokens ?? 0, reasoning: 0 };
}

// ---- Errors ----

let client: Anthropic | null = null;
export function anthropic(): Anthropic {
  client ??= new Anthropic({ apiKey: env("ANTHROPIC_API_KEY"), maxRetries: 1, timeout: 120_000 });
  return client;
}

/** The provider didn't answer (busy, rate-limited, down, slow, or its key is wrong): try another. A refusal
 *  or a bad request is not an outage and never moves to another provider. */
export function unavailable(e: unknown): boolean {
  if (e instanceof OpenAIError) return openaiUnavailable(e);
  if (e instanceof GeminiError) return [0, 401, 403, 404, 429, 500, 502, 503, 504].includes(e.status);
  if (e instanceof Anthropic.APIConnectionError) return true;
  if (e instanceof Anthropic.APIError) return [401, 403, 404, 408, 429, 500, 502, 503, 504, 529].includes(e.status ?? 0);
  return e instanceof HttpError && ["ai_busy", "ai_timeout", "ai_rate_limit", "ai_connection", "ai_auth"].includes(String(e.code ?? ""));
}

export const errorCode = (e: unknown): string => {
  if (e instanceof OpenAIError) return `openai_${e.code ?? e.status}`;
  if (e instanceof GeminiError) return `gemini_${e.status}`;
  if (e instanceof Anthropic.APIError) return `anthropic_${e.status ?? "error"}`;
  if (e instanceof HttpError) return e.code ?? `http_${e.status}`;
  return "error";
};

/** The user-facing message for a provider error. */
export function toHttpError(e: unknown): HttpError {
  if (e instanceof HttpError) return e;
  if (e instanceof OpenAIError || e instanceof GeminiError) {
    const s = e.status;
    if (s === 499) return new HttpError(499, "Stopped.", "cancelled");
    if (s === 401 || s === 403) return new HttpError(500, "An AI service key is not set up correctly.", "ai_auth");
    if (s === 429) return new HttpError(429, "The AI service is busy or out of quota. Please try again in a minute.", "ai_rate_limit");
    if (s === 400) return new HttpError(502, "The AI could not process this request.", "ai_bad_request");
    if (s === 0) return new HttpError(503, "The AI service didn't answer in time. Please try again in a minute.", "ai_busy");
    if (s === 504) return new HttpError(504, "The AI stopped part-way through. Please try again.", "ai_timeout");
    return new HttpError(503, "The AI service is very busy right now. Please try again in a minute.", "ai_busy");
  }
  if (e instanceof Anthropic.AuthenticationError) return new HttpError(500, "An AI service key is not set up correctly.", "ai_auth");
  if (e instanceof Anthropic.RateLimitError) return new HttpError(429, "The AI service is busy. Please try again in a minute.", "ai_rate_limit");
  if (e instanceof Anthropic.BadRequestError) return new HttpError(502, "The AI could not process this request.", "ai_bad_request");
  if (e instanceof Anthropic.APIConnectionError) return new HttpError(503, "Could not reach the AI service. Please try again.", "ai_connection");
  if (e instanceof Anthropic.APIError) return new HttpError(502, "The AI service had a problem. Please try again.", "ai_error");
  console.error(e);
  return new HttpError(500, "Unexpected error while talking to the AI service.");
}

// ---- Effort ----

const GEMINI_LEVEL: Record<Effort, string> = { none: "LOW", low: "LOW", medium: "MEDIUM", high: "HIGH" };
export const geminiThinking = (model: string, effort: Effort): Record<string, unknown> =>
  /gemini-([3-9]|\d{2})/.test(model) ? { thinkingConfig: { thinkingLevel: GEMINI_LEVEL[effort] } } : {};
const claudeEffort = (e: Effort): "low" | "medium" | "high" => (e === "none" ? "low" : e);

/** Gemini free-tier quotas are per model: a normal call may move along the list; a critical one may not. */
function geminiList(model: string, fast: boolean, critical: boolean): string[] {
  if (critical) return [model];
  return [...new Set([model, ...(fast ? geminiFastModels() : geminiModels())])];
}

// ---- Structured calls ----

export interface StructuredCall<S extends z.ZodType> {
  provider: ProviderId;
  model: string;
  task: string;
  effort: Effort;
  system: string;
  context?: string;
  content: Content_;
  schema: S;
  maxTokens?: number;
  timeoutMs: number;
  fast?: boolean;
  critical?: boolean;
  safetyId?: string;
  signal?: AbortSignal;
}

export interface StructuredResult<T> {
  data: T | null;
  finish: "ok" | "refused" | "truncated" | "format";
  usage: TokenUsage;
  model: string;
  requestId?: string;
}

function parseJson<S extends z.ZodType>(schema: S, text: string, original?: Record<string, unknown>): z.infer<S> | null {
  let json: unknown;
  try {
    json = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
  const direct = schema.safeParse(json);
  if (direct.success) return direct.data;
  if (original) {
    const cleaned = schema.safeParse(dropOptionalNulls(json, original));
    if (cleaned.success) return cleaned.data;
  }
  return null;
}

export async function structuredOnce<S extends z.ZodType>(c: StructuredCall<S>): Promise<StructuredResult<z.infer<S>>> {
  if (c.provider === "openai") {
    const s = schemaFor(c.schema);
    const res = await respond({
      model: c.model,
      instructions: c.system,
      input: [
        ...(c.context ? [{ role: "developer", content: c.context }] : []),
        { role: "user", content: toInputContent(c.content as never) },
      ],
      text: { format: { type: "json_schema", name: c.task.slice(0, 64), schema: s.schema, strict: s.strict } },
      reasoning: { effort: c.effort },
      max_output_tokens: c.maxTokens ?? 16000,
      store: false,
      prompt_cache_key: `ojas:${c.task}`,
      ...(c.safetyId ? { safety_identifier: c.safetyId } : {}),
    }, { timeoutMs: c.timeoutMs, signal: c.signal });
    const usage = openaiUsage(res.usage);
    const base = { usage, model: res.model ?? c.model, requestId: res.id };
    if (refusalOf(res)) return { ...base, data: null, finish: "refused" };
    if (res.status === "incomplete") {
      return { ...base, data: null, finish: res.incomplete_details?.reason === "content_filter" ? "refused" : "truncated" };
    }
    const data = parseJson(c.schema, outputText(res), s.original);
    return { ...base, data, finish: data == null ? "format" : "ok" };
  }

  if (c.provider === "gemini") {
    const { data, model } = await generate({
      systemInstruction: systemInstruction([c.system, c.context ?? ""]),
      contents: [{ role: "user", parts: toParts(c.content as never) }],
      generationConfig: {
        responseMimeType: "application/json",
        responseJsonSchema: jsonSchema(c.schema),
        maxOutputTokens: Math.max(c.maxTokens ?? 16000, 16000),
        ...geminiThinking(c.model, c.effort),
      },
    }, { models: geminiList(c.model, !!c.fast, !!c.critical), quick: c.fast, deadlineMs: c.timeoutMs });
    const usage = geminiUsage(data.usageMetadata);
    const finish = data.candidates?.[0]?.finishReason ?? "";
    if (data.promptFeedback?.blockReason || BLOCKED.has(finish)) return { data: null, finish: "refused", usage, model };
    if (finish === "MAX_TOKENS") return { data: null, finish: "truncated", usage, model };
    const parsed = parseJson(c.schema, textOf(data));
    return { data: parsed, finish: parsed == null ? "format" : "ok", usage, model };
  }

  // Anthropic Claude.
  const system: Anthropic.Beta.BetaTextBlockParam[] = [{ type: "text", text: c.system, cache_control: { type: "ephemeral" } }];
  if (c.context) system.push({ type: "text", text: c.context });
  const res = await anthropic().beta.messages.parse({
    model: c.model,
    max_tokens: c.maxTokens ?? 16000,
    thinking: { type: "adaptive" },
    output_config: { effort: claudeEffort(c.effort), format: betaZodOutputFormat(c.schema) },
    system,
    messages: [{ role: "user", content: c.content }],
  }, { timeout: c.timeoutMs, maxRetries: 0, signal: c.signal });
  const usage = anthropicUsage(res.usage);
  if (res.stop_reason === "refusal") return { data: null, finish: "refused", usage, model: res.model ?? c.model, requestId: res.id };
  if (res.stop_reason === "max_tokens") return { data: null, finish: "truncated", usage, model: res.model ?? c.model, requestId: res.id };
  return { data: (res.parsed_output as z.infer<S>) ?? null, finish: res.parsed_output ? "ok" : "format", usage, model: res.model ?? c.model, requestId: res.id };
}

// ---- Streamed chat with tools ----

export interface ToolDef { name: string; description: string; schema: z.ZodType }
export interface ToolCall { id: string; name: string; args: unknown }
export interface ChatOptions {
  provider: ProviderId;
  model: string;
  effort: Effort;
  system: string; // stable: cached
  context: string; // per request
  history: { role: "user" | "assistant"; content: string }[];
  user: string;
  tools: ToolDef[];
  maxTokens: number;
  /** The first token must arrive within this long, or the provider counts as unavailable. */
  startMs: number;
  idleMs: number;
  signal?: AbortSignal;
  safetyId?: string;
  critical?: boolean;
}
export interface RoundResult {
  calls: ToolCall[];
  usage: TokenUsage;
  model: string;
  refused: boolean;
  truncated: boolean;
  firstTokenMs: number | null;
  latencyMs: number;
  requestId?: string;
}
export interface Chat {
  round(onText: (t: string) => void): Promise<RoundResult>;
  addResults(results: { call: ToolCall; output: unknown }[]): void;
}

export function openChat(o: ChatOptions): Chat {
  if (o.provider === "openai") return openaiChat(o);
  if (o.provider === "gemini") return geminiChat(o);
  return claudeChat(o);
}

function openaiChat(o: ChatOptions): Chat {
  const tools = o.tools.map((t) => {
    const s = schemaFor(t.schema);
    return { def: { type: "function", name: t.name, description: t.description, parameters: s.schema, strict: s.strict }, original: s.original };
  });
  const input: Record<string, unknown>[] = [
    { role: "developer", content: o.context },
    ...o.history.map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: o.user },
  ];
  return {
    async round(onText) {
      const t0 = Date.now();
      let first: number | null = null;
      const items: OutputItem[] = [];
      let final: { usage?: unknown; status?: string; incomplete_details?: { reason?: string } | null; model?: string; id?: string; output?: OutputItem[] } | null = null;
      let refused = false;
      for await (const ev of respondStream({
        model: o.model,
        instructions: o.system,
        input,
        tools: tools.map((t) => t.def),
        parallel_tool_calls: true,
        reasoning: { effort: o.effort },
        include: ["reasoning.encrypted_content"],
        max_output_tokens: o.maxTokens,
        store: false,
        prompt_cache_key: "ojas:assistant",
        ...(o.safetyId ? { safety_identifier: o.safetyId } : {}),
      }, { timeoutMs: o.startMs + 120_000, startMs: o.startMs, idleMs: o.idleMs, signal: o.signal })) {
        if (ev.type === "response.output_text.delta" && ev.delta) {
          first ??= Date.now() - t0;
          onText(ev.delta);
        } else if (ev.type === "response.refusal.delta") {
          refused = true;
        } else if (ev.type === "response.output_item.done" && ev.item) {
          first ??= Date.now() - t0;
          items.push(ev.item);
        } else if (ev.type === "response.completed" || ev.type === "response.incomplete") {
          final = ev.response ?? null;
        } else if (ev.type === "response.failed" || ev.type === "error") {
          throw new OpenAIError(500, ev.message ?? ev.response?.error?.message ?? "response failed", ev.code ?? "failed");
        }
      }
      const output = final?.output?.length ? final.output : items;
      input.push(...output.map(stripStatus));
      const calls = output.filter((x) => x.type === "function_call").map((x) => {
        let args: unknown = {};
        try {
          args = JSON.parse(x.arguments ?? "{}");
        } catch { /* invalid JSON becomes a validation error */ }
        const orig = tools.find((t) => t.def.name === x.name)?.original;
        return { id: x.call_id ?? x.id ?? crypto.randomUUID(), name: x.name ?? "", args: orig ? dropOptionalNulls(args, orig) : args };
      });
      if (output.some((x) => x.type === "message" && x.content?.some((c) => c.type === "refusal"))) refused = true;
      return {
        calls,
        usage: openaiUsage(final?.usage as never),
        model: final?.model ?? o.model,
        refused,
        truncated: final?.status === "incomplete" && final.incomplete_details?.reason === "max_output_tokens",
        firstTokenMs: first,
        latencyMs: Date.now() - t0,
        requestId: final?.id,
      };
    },
    addResults(results) {
      for (const r of results) input.push({ type: "function_call_output", call_id: r.call.id, output: JSON.stringify(r.output) });
    },
  };
}
// Output items are sent back as input; the read-only status field isn't accepted on input items.
const stripStatus = (x: OutputItem) => {
  const { status: _s, ...rest } = x as OutputItem & { status?: string };
  return rest as Record<string, unknown>;
};

function geminiChat(o: ChatOptions): Chat {
  const contents: Content[] = [
    ...o.history.map((m) => ({ role: m.role === "assistant" ? "model" as const : "user" as const, parts: [{ text: m.content }] })),
    { role: "user", parts: [{ text: o.user }] },
  ];
  const madeUp = new Set<string>(); // ids made for calls that came without one
  const decls = o.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: jsonSchema(t.schema) }));
  return {
    async round(onText) {
      const t0 = Date.now();
      let first: number | null = null;
      const parts: Part[] = [];
      const calls: ToolCall[] = [];
      let usage: GeminiUsage | undefined, model = o.model, finish = "", blocked = false;
      for await (const chunk of generateStream({
        systemInstruction: systemInstruction([o.system, o.context]),
        contents,
        tools: decls.length ? [{ functionDeclarations: decls }] : undefined,
        generationConfig: { maxOutputTokens: o.maxTokens, ...geminiThinking(o.model, o.effort) },
      }, { models: geminiList(o.model, false, !!o.critical), deadlineMs: o.startMs })) {
        if (o.signal?.aborted) throw new GeminiError(499, "cancelled");
        model = chunk.model;
        if (chunk.usageMetadata) usage = chunk.usageMetadata;
        if (chunk.promptFeedback?.blockReason) blocked = true;
        const c = chunk.candidates?.[0];
        if (c?.finishReason) finish = c.finishReason;
        for (const p of c?.content?.parts ?? []) {
          parts.push(p);
          if (typeof p.text === "string" && !p.thought && p.text) {
            first ??= Date.now() - t0;
            onText(p.text);
          }
          const fc = p.functionCall as { name: string; args: unknown; id?: string } | undefined;
          if (fc) {
            first ??= Date.now() - t0;
            const id = fc.id ?? crypto.randomUUID();
            if (!fc.id) madeUp.add(id);
            calls.push({ id, name: fc.name, args: fc.args ?? {} });
          }
        }
      }
      contents.push({ role: "model", parts });
      return { calls, usage: geminiUsage(usage), model, refused: blocked || BLOCKED.has(finish), truncated: finish === "MAX_TOKENS", firstTokenMs: first, latencyMs: Date.now() - t0 };
    },
    addResults(results) {
      contents.push({
        role: "user",
        parts: results.map((r) => ({ functionResponse: { name: r.call.name, ...(madeUp.has(r.call.id) ? {} : { id: r.call.id }), response: { result: r.output } } })),
      });
    },
  };
}

function claudeChat(o: ChatOptions): Chat {
  const system: Anthropic.Beta.BetaTextBlockParam[] = [
    { type: "text", text: o.system, cache_control: { type: "ephemeral" } },
    { type: "text", text: o.context },
  ];
  const messages: Anthropic.Beta.BetaMessageParam[] = [...o.history.map((m) => ({ role: m.role, content: m.content })), { role: "user", content: o.user }];
  const tools: Anthropic.Beta.BetaTool[] = o.tools.map((t) => ({ name: t.name, description: t.description, input_schema: jsonSchema(t.schema) as Anthropic.Beta.BetaTool["input_schema"] }));
  return {
    async round(onText) {
      const t0 = Date.now();
      let first: number | null = null;
      const s = anthropic().beta.messages.stream({
        model: o.model,
        max_tokens: o.maxTokens,
        thinking: { type: "adaptive" },
        output_config: { effort: claudeEffort(o.effort) },
        system,
        tools,
        messages,
      }, { timeout: o.startMs + 120_000, maxRetries: 0, signal: o.signal });
      s.on("text", (d) => {
        first ??= Date.now() - t0;
        onText(d);
      });
      const msg = await s.finalMessage();
      messages.push({ role: "assistant", content: msg.content as Anthropic.Beta.BetaContentBlockParam[] });
      const calls = msg.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, args: b.input }));
      return {
        calls, usage: anthropicUsage(msg.usage), model: msg.model ?? o.model, refused: msg.stop_reason === "refusal",
        truncated: msg.stop_reason === "max_tokens", firstTokenMs: first, latencyMs: Date.now() - t0, requestId: msg.id,
      };
    },
    addResults(results) {
      messages.push({ role: "user", content: results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.call.id, content: JSON.stringify(r.output) })) });
    },
  };
}

