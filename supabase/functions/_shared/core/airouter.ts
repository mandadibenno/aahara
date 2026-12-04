// Which AI provider and model handles each task. Pure and deterministic: the Edge Functions load the
// admin's configuration, the latest benchmark and the circuit-breaker state, then call route().
//
// Order of checks for every candidate provider:
//   1. the task is enabled, the provider is enabled and its API key is set on the server
//   2. the provider accepts this kind of input (text, image, PDF, audio)
//   3. privacy: a task that carries health data only goes to a provider approved for health data,
//      unless this environment is marked as holding synthetic test data only
//   4. it isn't cooling down after repeated failures (circuit breaker)
// Then the order: the admin's pinned provider first; otherwise the latest benchmark (quality, then cost,
// then speed) when automatic routing is on; otherwise the built-in preference below. Fallbacks follow,
// unless the admin turned them off for the task. A "critical" task never falls back to a provider without
// benchmark evidence that it does the task well enough.

export type ProviderId = "openai" | "gemini" | "anthropic";
export const PROVIDERS: ProviderId[] = ["openai", "gemini", "anthropic"];
export const PROVIDER_LABEL: Record<ProviderId, string> = { openai: "OpenAI", gemini: "Google Gemini", anthropic: "Anthropic Claude" };

export type Modality = "text" | "image" | "pdf" | "audio";
export type Effort = "none" | "low" | "medium" | "high";

/** What each provider's API accepts as input (from their model pages). */
export const CAPABILITIES: Record<ProviderId, Modality[]> = {
  openai: ["text", "image", "pdf"],
  gemini: ["text", "image", "pdf", "audio"],
  anthropic: ["text", "image", "pdf"],
};

export interface TaskSpec {
  label: string;
  /** Carries health information (profile, conditions, labs, logs, documents). */
  sensitive: boolean;
  /** Wrong output could mislead about health (extracted lab values): no fallback without evidence. */
  critical?: boolean;
  /** Someone is waiting for it on screen. */
  interactive: boolean;
  effort: Effort;
  /** Built-in preference when there's no admin choice and no benchmark yet. */
  prefer: ProviderId[];
}

// Built-in preferences: OpenAI GPT-6 Luna for language, reasoning, tool use and structured text tasks
// (cheapest per token, function calling, prompt caching); Gemini for photos, documents and audio
// (broadest multimodal input). Benchmarks override this per task.
export const TASKS: Record<string, TaskSpec> = {
  assistant: { label: "Assistant chat and actions", sensitive: true, interactive: true, effort: "low", prefer: ["openai", "gemini", "anthropic"] },
  daily_plan: { label: "Meal plans", sensitive: true, interactive: false, effort: "medium", prefer: ["openai", "gemini", "anthropic"] },
  daily_summary: { label: "Daily summary", sensitive: true, interactive: false, effort: "low", prefer: ["openai", "gemini", "anthropic"] },
  weekly_report: { label: "Weekly report", sensitive: true, interactive: false, effort: "medium", prefer: ["openai", "gemini", "anthropic"] },
  context_summary: { label: "Summaries for answers", sensitive: true, interactive: true, effort: "low", prefer: ["openai", "gemini", "anthropic"] },
  records_search: { label: "Health records search", sensitive: true, interactive: true, effort: "low", prefer: ["openai", "gemini", "anthropic"] },
  analyze_document: { label: "Medical report extraction", sensitive: true, critical: true, interactive: false, effort: "medium", prefer: ["gemini", "openai", "anthropic"] },
  food_photo: { label: "Food photo estimate", sensitive: false, interactive: true, effort: "low", prefer: ["gemini", "openai", "anthropic"] },
  food_text: { label: "Food description estimate", sensitive: false, interactive: true, effort: "low", prefer: ["openai", "gemini", "anthropic"] },
  food_label: { label: "Nutrition label reading", sensitive: false, interactive: true, effort: "low", prefer: ["gemini", "openai", "anthropic"] },
  pantry_photo: { label: "Kitchen photo", sensitive: false, interactive: true, effort: "low", prefer: ["gemini", "openai", "anthropic"] },
  pantry_voice: { label: "Kitchen voice note", sensitive: false, interactive: true, effort: "none", prefer: ["openai", "gemini", "anthropic"] },
  grocery_alternatives: { label: "Grocery swaps", sensitive: false, interactive: true, effort: "low", prefer: ["openai", "gemini", "anthropic"] },
  benchmark: { label: "Benchmark (synthetic data)", sensitive: false, interactive: false, effort: "low", prefer: ["openai", "gemini", "anthropic"] },
};

export const taskSpec = (task: string): TaskSpec =>
  TASKS[task] ?? { label: task, sensitive: true, interactive: true, effort: "low", prefer: ["openai", "gemini", "anthropic"] };

export interface ProviderConfig {
  provider: ProviderId;
  enabled: boolean;
  model: string;
  fast_model: string;
  billing_tier: "free" | "paid";
  allow_health_data: boolean;
  /** The API key is set on the server (checked by name only). */
  configured: boolean;
}

export interface RouteConfig {
  task: string;
  primary_provider: ProviderId | null;
  fallback_providers: ProviderId[];
  allow_fallback: boolean;
  effort: Effort | null;
  enabled: boolean;
}

export interface RouterSettings {
  data_mode: "real" | "synthetic";
  auto_route: boolean;
}

/** Benchmark summary for one task and provider (latest run). */
export interface BenchStat {
  task: string;
  provider: ProviderId;
  score: number; // 0..1, mean over cases
  ok_rate: number; // 0..1
  latency_ms: number;
  cost_usd: number; // mean per case
  n: number;
}

/** A critical task may only fall back to a provider scoring at least this on its benchmark. */
export const CRITICAL_MIN_SCORE = 0.85;
/** Scores within this margin count as equal; cost then decides. */
export const SCORE_TIE = 0.03;

export interface Candidate { provider: ProviderId; model: string; why: string }
export interface Blocked { provider: ProviderId; reason: "disabled" | "no_key" | "input" | "privacy" | "cooling_down" | "not_proven" }
export interface Routing { task: string; effort: Effort; candidates: Candidate[]; blocked: Blocked[] }

export const BLOCK_REASON: Record<Blocked["reason"], string> = {
  disabled: "turned off by an admin",
  no_key: "API key not set on the server",
  input: "doesn't accept this kind of input",
  privacy: "not approved for health data",
  cooling_down: "paused after repeated failures",
  not_proven: "not proven accurate enough for this task as a fallback",
};

export interface RouteInput {
  task: string;
  inputs: Modality[];
  providers: ProviderConfig[];
  route?: RouteConfig | null;
  settings: RouterSettings;
  bench?: BenchStat[];
  /** Providers currently cooling down. */
  cooling?: ProviderId[];
  /** Quick calls use each provider's fast model. */
  fast?: boolean;
  /** Overrides (assistant: simple questions use less reasoning). */
  effort?: Effort;
}

/** Orders providers by benchmark: higher score first; near-equal scores by cost, then latency. */
export function benchOrder(stats: BenchStat[]): ProviderId[] {
  return [...stats].filter((s) => s.n > 0).sort((a, b) => {
    if (Math.abs(a.score - b.score) > SCORE_TIE) return b.score - a.score;
    if (Math.abs(a.cost_usd - b.cost_usd) > 1e-7) return a.cost_usd - b.cost_usd;
    return a.latency_ms - b.latency_ms;
  }).map((s) => s.provider);
}

export function route(r: RouteInput): Routing {
  const spec = taskSpec(r.task);
  const blocked: Blocked[] = [];
  const effort = r.effort ?? r.route?.effort ?? spec.effort;
  if (r.route && !r.route.enabled) {
    return { task: r.task, effort, candidates: [], blocked: PROVIDERS.map((p) => ({ provider: p, reason: "disabled" as const })) };
  }
  const bench = (r.bench ?? []).filter((b) => b.task === r.task);
  const benchSorted = r.settings.auto_route ? benchOrder(bench) : [];

  // Preferred order.
  const order: { provider: ProviderId; why: string }[] = [];
  const push = (p: ProviderId, why: string) => { if (!order.some((o) => o.provider === p)) order.push({ provider: p, why }); };
  if (r.route?.primary_provider) push(r.route.primary_provider, "chosen by an admin");
  for (const p of benchSorted) push(p, "best in the latest benchmark");
  for (const p of spec.prefer) push(p, "default for this kind of task");
  const fallbackAllowed = r.route?.allow_fallback !== false;
  const extra = r.route?.fallback_providers ?? [];
  // Admin-listed fallbacks come right after the first choice.
  if (extra.length && order.length) {
    const [first, ...rest] = order;
    const listed = extra.filter((p) => p !== first.provider).map((p) => ({ provider: p, why: "fallback chosen by an admin" }));
    order.splice(0, order.length, first, ...listed, ...rest.filter((o) => !extra.includes(o.provider)));
  }

  const candidates: Candidate[] = [];
  for (const { provider, why } of order) {
    const cfg = r.providers.find((p) => p.provider === provider);
    if (!cfg || !cfg.enabled) { blocked.push({ provider, reason: "disabled" }); continue; }
    if (!cfg.configured) { blocked.push({ provider, reason: "no_key" }); continue; }
    if (!r.inputs.every((m) => CAPABILITIES[provider].includes(m))) { blocked.push({ provider, reason: "input" }); continue; }
    if (spec.sensitive && r.settings.data_mode === "real" && (!cfg.allow_health_data || cfg.billing_tier === "free")) {
      blocked.push({ provider, reason: "privacy" });
      continue;
    }
    if (r.cooling?.includes(provider)) { blocked.push({ provider, reason: "cooling_down" }); continue; }
    if (candidates.length > 0) {
      if (!fallbackAllowed) continue;
      if (spec.critical) {
        const s = bench.find((b) => b.provider === provider);
        if (!s || s.score < CRITICAL_MIN_SCORE) { blocked.push({ provider, reason: "not_proven" }); continue; }
      }
    }
    candidates.push({ provider, model: r.fast ? cfg.fast_model : cfg.model, why: candidates.length ? `fallback (${why})` : why });
  }
  return { task: r.task, effort, candidates, blocked };
}

/** Plain-language reason nothing could run, for the error message. */
export function noRouteMessage(r: Routing): string {
  const spec = taskSpec(r.task);
  if (r.blocked.every((b) => b.reason === "disabled")) return `${spec.label} is turned off right now.`;
  if (r.blocked.some((b) => b.reason === "privacy") && r.blocked.every((b) => b.reason === "privacy" || b.reason === "disabled" || b.reason === "no_key")) {
    return `${spec.label} needs an AI service approved for health data, and none is set up yet. An admin can approve one in Admin → AI once its data terms are confirmed.`;
  }
  if (r.blocked.some((b) => b.reason === "cooling_down")) return "The AI services are having problems right now. Please try again in a few minutes.";
  if (r.blocked.every((b) => b.reason === "no_key" || b.reason === "disabled")) return "No AI service is set up on the server yet.";
  return `No AI service can handle ${spec.label.toLowerCase()} right now. Please try again later.`;
}

// ---- Reasoning effort for chat ----

const NEEDS_THOUGHT = /\b(plan|week|compare|why|explain|analy[sz]e|report|trend|recipe|substitut|swap|budget|diabetes|thyroid|cholesterol|pcos|pregnan|kidney|lab|result)\b/i;
const ACTION = /\b(log|add|remind|create|make|schedule|set|record|track|update|delete|remove|mark|drank|ate|had|weigh)\b/i;

/** Simple requests shouldn't trigger expensive reasoning: greetings and one-line logs use none; questions
 *  that need planning or explanation use more. */
export function chatEffort(text: string, base: Effort = "low"): Effort {
  const t = text.trim();
  const words = t.split(/\s+/).length;
  if (words <= 4 && !NEEDS_THOUGHT.test(t)) return "none";
  if (NEEDS_THOUGHT.test(t) && (words > 12 || /\b(plan|week|report|compare|analy[sz]e)\b/i.test(t))) return "medium";
  if (ACTION.test(t) && words <= 20) return base === "none" ? "none" : "low";
  return base;
}

// ---- Prices and cost ----

export interface Price {
  model: string;
  provider: ProviderId;
  effective_from: string; // YYYY-MM-DD
  input_per_m: number;
  cached_input_per_m: number;
  cache_write_per_m: number;
  output_per_m: number;
}

export interface TokenUsage {
  input: number; // uncached input tokens
  cached: number; // input tokens read from cache
  cacheWrite: number;
  output: number; // visible output tokens
  reasoning: number; // thinking tokens, billed as output
}

export const ZERO_USAGE: TokenUsage = { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0 };
export const addUsage = (a: TokenUsage, b: TokenUsage): TokenUsage => ({
  input: a.input + b.input, cached: a.cached + b.cached, cacheWrite: a.cacheWrite + b.cacheWrite, output: a.output + b.output, reasoning: a.reasoning + b.reasoning,
});

/** The price in force on `date` for a model; versioned model names ("gpt-6-luna-2026-11-01") match their base. */
export function priceFor(prices: Price[], model: string, date: string): Price | null {
  const base = (m: string) => m.replace(/-\d{4}-\d{2}-\d{2}$/, "").replace(/-\d{3,}$/, "");
  const rows = prices.filter((p) => p.model === model || p.model === base(model)).filter((p) => p.effective_from <= date)
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return rows[0] ?? null;
}

/** OpenAI bills long prompts (over 272K tokens) at 2x input and 1.5x output. */
export const LONG_PROMPT_TOKENS = 272_000;

export function costUsd(price: Price | null, u: TokenUsage): number {
  if (!price) return 0;
  const long = price.provider === "openai" && u.input + u.cached + u.cacheWrite > LONG_PROMPT_TOKENS;
  const inMul = long ? 2 : 1, outMul = long ? 1.5 : 1;
  const usd = (u.input * price.input_per_m * inMul + u.cached * price.cached_input_per_m * inMul + u.cacheWrite * price.cache_write_per_m * inMul +
    (u.output + u.reasoning) * price.output_per_m * outMul) / 1_000_000;
  return Math.round(usd * 1e6) / 1e6;
}

// ---- Circuit breaker ----

export interface BreakerState { failures: number[]; openUntil: number }
export const BREAKER_WINDOW_MS = 120_000;
export const BREAKER_FAILURES = 3;
export const BREAKER_COOLDOWN_MS = 60_000;

/** Records an outage-type failure; three within two minutes pause the provider for a minute. */
export function breakerFail(s: BreakerState, now: number): BreakerState {
  const failures = [...s.failures.filter((t) => now - t < BREAKER_WINDOW_MS), now];
  return failures.length >= BREAKER_FAILURES ? { failures: [], openUntil: now + BREAKER_COOLDOWN_MS } : { failures, openUntil: s.openUntil };
}
export const breakerOpen = (s: BreakerState | undefined, now: number) => !!s && s.openUntil > now;

// ---- Monthly projection ----

/** Projects a month from the days observed: average per active day x 30. */
export function projectMonthly(costs: { day: string; cost: number }[]): { perDay: number; perMonth: number; days: number } {
  const days = new Set(costs.map((c) => c.day)).size;
  const total = costs.reduce((s, c) => s + c.cost, 0);
  const perDay = days ? total / days : 0;
  return { perDay, perMonth: perDay * 30, days };
}
