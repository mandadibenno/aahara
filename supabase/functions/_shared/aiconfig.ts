// The admin's AI configuration (providers, routes, budgets, prices) plus the latest benchmark, loaded
// from the database and kept for a minute per function instance. Also: usage recording with real and
// list-price cost, budgets, and a per-instance circuit breaker. Keys are only checked by name.
import { breakerFail, breakerOpen, costUsd, priceFor, PROVIDERS, route, taskSpec } from "./core/airouter.ts";
import type { BenchStat, BreakerState, Effort, Modality, Price, ProviderConfig, ProviderId, RouteConfig, RouterSettings, Routing, TokenUsage } from "./core/airouter.ts";
import { HttpError } from "./http.ts";
import { OPENAI_DEFAULT_MODEL, openaiConfigured } from "./openai.ts";
import type { Admin } from "./supabase.ts";

export interface Settings extends RouterSettings {
  monthly_budget_usd: number;
  default_user_budget_usd: number;
  hard_stop: boolean;
}

export interface AiConfig {
  providers: ProviderConfig[];
  routes: RouteConfig[];
  settings: Settings;
  prices: Price[];
  bench: BenchStat[];
  /** Test accounts that hold only made-up data (table synthetic_accounts, set by an admin in SQL). */
  synthetic: Set<string>;
  loadedAt: number;
}

const DEFAULT_SETTINGS: Settings = { data_mode: "real", auto_route: true, monthly_budget_usd: 50, default_user_budget_usd: 15, hard_stop: true };

const first = (v: string | undefined) => v?.split(",").map((s) => s.trim()).find(Boolean);
const hasKey = (name: string) => !!Deno.env.get(name)?.trim();

/** Server defaults for each provider's models (secrets OPENAI_MODEL, GEMINI_MODEL, AI_MODEL), used when
 *  an admin hasn't chosen one. */
export function defaultModels(p: ProviderId): { model: string; fast: string } {
  switch (p) {
    case "openai": return { model: first(Deno.env.get("OPENAI_MODEL")) || OPENAI_DEFAULT_MODEL, fast: first(Deno.env.get("OPENAI_FAST_MODEL")) || first(Deno.env.get("OPENAI_MODEL")) || OPENAI_DEFAULT_MODEL };
    case "gemini": return { model: first(Deno.env.get("GEMINI_MODEL")) || "gemini-3.8-flash", fast: first(Deno.env.get("GEMINI_FAST_MODEL")) || "gemini-3.5-flash-lite" };
    case "anthropic": return { model: Deno.env.get("AI_MODEL")?.trim() || "claude-opus-5-5", fast: Deno.env.get("AI_BACKUP_MODEL")?.trim() || "claude-haiku-5-5" };
  }
}

export const keyConfigured = (p: ProviderId) => p === "openai" ? openaiConfigured() : p === "gemini" ? hasKey("GEMINI_API_KEY") : hasKey("ANTHROPIC_API_KEY");

let cache: AiConfig | null = null;
let loading: Promise<AiConfig> | null = null;
const TTL_MS = 60_000;

export function clearConfigCache() {
  cache = null;
}

export async function loadConfig(a: Admin): Promise<AiConfig> {
  if (cache && Date.now() - cache.loadedAt < TTL_MS) return cache;
  loading ??= (async () => {
    try {
      const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
      const [prov, routes, settings, prices, bench, synthetic] = await Promise.all([
        a.from("ai_providers").select("provider, enabled, model, fast_model, billing_tier, allow_health_data"),
        a.from("ai_routes").select("task, primary_provider, fallback_providers, allow_fallback, effort, enabled"),
        a.from("ai_settings").select("monthly_budget_usd, default_user_budget_usd, hard_stop, data_mode, auto_route").eq("id", 1).maybeSingle(),
        a.from("ai_prices").select("model, provider, effective_from, input_per_m, cached_input_per_m, cache_write_per_m, output_per_m"),
        a.from("ai_benchmark_results").select("run_id, task, provider, ok, score, latency_ms, cost_usd, created_at").gte("created_at", since)
          .order("created_at", { ascending: false }).limit(3000),
        a.from("synthetic_accounts").select("user_id"),
      ]);
      if (prov.error) console.error("ai config: providers", prov.error.message);
      const providers: ProviderConfig[] = PROVIDERS.map((p) => {
        const row = prov.data?.find((r) => r.provider === p);
        const d = defaultModels(p);
        return {
          provider: p,
          // Without the table (not migrated yet) every provider with a key is on, with no health-data approval.
          enabled: row ? !!row.enabled : true,
          model: row?.model || d.model,
          fast_model: row?.fast_model || d.fast,
          billing_tier: (row?.billing_tier ?? (p === "gemini" ? "free" : "paid")) as "free" | "paid",
          allow_health_data: !!row?.allow_health_data,
          configured: keyConfigured(p),
        };
      });
      cache = {
        providers,
        routes: (routes.data ?? []) as RouteConfig[],
        settings: settings.data
          ? {
            data_mode: settings.data.data_mode === "synthetic" ? "synthetic" : "real",
            auto_route: !!settings.data.auto_route,
            monthly_budget_usd: Number(settings.data.monthly_budget_usd),
            default_user_budget_usd: Number(settings.data.default_user_budget_usd),
            hard_stop: !!settings.data.hard_stop,
          }
          : DEFAULT_SETTINGS,
        prices: (prices.data ?? []).map((p) => ({ ...p, input_per_m: Number(p.input_per_m), cached_input_per_m: Number(p.cached_input_per_m), cache_write_per_m: Number(p.cache_write_per_m), output_per_m: Number(p.output_per_m) })) as Price[],
        bench: summariseBench(bench.data ?? []),
        synthetic: new Set((synthetic.data ?? []).map((r) => r.user_id as string)),
        loadedAt: Date.now(),
      };
      return cache;
    } finally {
      loading = null;
    }
  })();
  return loading;
}

/** Mean score, success rate, latency and cost per task and provider, from each pair's latest run. */
export function summariseBench(rows: { run_id: string; task: string; provider: string; ok: boolean; score: number | string; latency_ms: number | null; cost_usd: number | string }[]): BenchStat[] {
  const latestRun = new Map<string, string>();
  for (const r of rows) { const k = `${r.task}|${r.provider}`; if (!latestRun.has(k)) latestRun.set(k, r.run_id); }
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.task}|${r.provider}`;
    if (latestRun.get(k) !== r.run_id) continue;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.entries()].map(([k, g]) => {
    const [task, provider] = k.split("|");
    const mean = (xs: number[]) => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
    return {
      task, provider: provider as ProviderId, n: g.length,
      score: mean(g.map((r) => Number(r.score))),
      ok_rate: mean(g.map((r) => (r.ok ? 1 : 0))),
      latency_ms: mean(g.filter((r) => r.latency_ms != null).map((r) => Number(r.latency_ms))),
      cost_usd: mean(g.map((r) => Number(r.cost_usd))),
    };
  });
}

// ---- Circuit breaker (per function instance) ----

const breakers = new Map<ProviderId, BreakerState>();
export const cooling = (): ProviderId[] => PROVIDERS.filter((p) => breakerOpen(breakers.get(p), Date.now()));
export function noteOutage(p: ProviderId) {
  breakers.set(p, breakerFail(breakers.get(p) ?? { failures: [], openUntil: 0 }, Date.now()));
}
export function noteSuccess(p: ProviderId) {
  breakers.delete(p);
}

/** True only when the request concerns people and every one of them is a synthetic test account. */
export const onlySynthetic = (config: Pick<AiConfig, "synthetic">, userIds: string[] | undefined) =>
  !!userIds?.length && userIds.every((u) => config.synthetic.has(u));

export async function routeFor(a: Admin, task: string, opts: { inputs?: Modality[]; fast?: boolean; effort?: Effort; userIds?: string[] } = {}): Promise<{ routing: Routing; config: AiConfig }> {
  const config = await loadConfig(a);
  // Made-up data may go to any enabled provider; anything touching a real person keeps the health-data rules.
  const settings = onlySynthetic(config, opts.userIds) ? { ...config.settings, data_mode: "synthetic" as const } : config.settings;
  const routing = route({
    task,
    inputs: opts.inputs?.length ? opts.inputs : ["text"],
    providers: config.providers,
    route: config.routes.find((r) => r.task === task) ?? null,
    settings,
    bench: config.bench,
    cooling: cooling(),
    fast: opts.fast,
    effort: opts.effort,
  });
  return { routing, config };
}

// ---- Budgets ----

/** Stops AI calls when the person's own monthly budget, or (with hard stop on) the whole app's, is used up. */
export async function checkBudget(a: Admin, userId: string): Promise<void> {
  const config = await loadConfig(a);
  const [spent, settings, global] = await Promise.all([
    a.rpc("ai_spend_this_month", { p_user: userId }),
    a.from("user_settings").select("ai_monthly_budget_usd").eq("user_id", userId).maybeSingle(),
    config.settings.hard_stop && config.settings.monthly_budget_usd > 0 ? a.rpc("ai_spend_global_month") : Promise.resolve({ data: 0 }),
  ]);
  const budget = Number(settings.data?.ai_monthly_budget_usd ?? config.settings.default_user_budget_usd);
  if (Number(spent.data ?? 0) >= budget) {
    throw new HttpError(402, `This month's AI budget ($${budget}) is used up. Raise it in Settings, or it resets on the 1st.`, "ai_budget");
  }
  if (config.settings.hard_stop && config.settings.monthly_budget_usd > 0 && Number(global.data ?? 0) >= config.settings.monthly_budget_usd) {
    throw new HttpError(402, "Ojas has reached its AI budget for this month, so AI features are paused. Everything else still works.", "ai_budget_global");
  }
}

// ---- Usage ----

export interface Attempt {
  userIds: (string | null)[];
  task: string;
  provider: ProviderId;
  model: string;
  usage: TokenUsage;
  status: "ok" | "error" | "refused" | "cached";
  attempt?: number;
  fallbackFrom?: ProviderId | null;
  latencyMs?: number;
  firstTokenMs?: number | null;
  images?: number;
  documents?: number;
  errorCode?: string | null;
  requestId?: string;
}

const today = () => new Date().toISOString().slice(0, 10);

/** Cost at the configured price; nothing is charged on a free tier, but the list price is kept for projections. */
export function costs(config: AiConfig, provider: ProviderId, model: string, usage: TokenUsage): { cost: number; list: number } {
  const list = costUsd(priceFor(config.prices, model, today()), usage);
  const tier = config.providers.find((p) => p.provider === provider)?.billing_tier ?? "paid";
  return { cost: tier === "free" ? 0 : list, list };
}

/** Records one attempt, split evenly between the people it served (e.g. a shared meal plan). */
export async function recordAttempt(a: Admin, x: Attempt): Promise<void> {
  const config = await loadConfig(a);
  const { cost, list } = costs(config, x.provider, x.model, x.usage);
  const ids = x.userIds.length ? x.userIds : [null];
  const share = 1 / ids.length;
  const r = (n: number) => Math.round(n * share);
  const rows = ids.map((id) => ({
    user_id: id,
    task: x.task,
    model: x.model,
    provider: x.provider,
    status: x.status,
    attempt: Math.min(x.attempt ?? 1, 9),
    fallback_from: x.fallbackFrom ?? null,
    latency_ms: x.latencyMs != null ? Math.round(x.latencyMs) : null,
    first_token_ms: x.firstTokenMs != null ? Math.round(x.firstTokenMs) : null,
    input_tokens: r(x.usage.input),
    output_tokens: r(x.usage.output + x.usage.reasoning),
    reasoning_tokens: r(x.usage.reasoning),
    cache_read_tokens: r(x.usage.cached),
    cache_write_tokens: r(x.usage.cacheWrite),
    image_count: x.images ?? 0,
    document_count: x.documents ?? 0,
    cost_usd: Math.round(cost * share * 100000) / 100000,
    list_cost_usd: Math.round(list * share * 100000) / 100000,
    error_code: x.errorCode?.slice(0, 40) ?? null,
    request_id: x.requestId ?? null,
  }));
  const { error } = await a.from("ai_usage").insert(rows);
  if (error) {
    // Before the migration: fall back to the original columns.
    const { error: e2 } = await a.from("ai_usage").insert(rows.map((row) => ({
      user_id: row.user_id, task: row.task, model: row.model, input_tokens: row.input_tokens, output_tokens: row.output_tokens,
      cache_read_tokens: row.cache_read_tokens, cache_write_tokens: row.cache_write_tokens, cost_usd: row.cost_usd,
    })));
    if (e2) console.error("ai_usage insert failed", e2.message);
  }
}

export const isSensitive = (task: string) => taskSpec(task).sensitive;
