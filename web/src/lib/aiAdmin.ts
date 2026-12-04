// Admin AI section: usage and cost from the database (admin_ai_stats), live provider status and the
// benchmark from the ai-admin Edge Function, and configuration edited through admin-only table policies.
// The browser never sees an API key: only whether each one is set on the server.
import { useQuery } from "@tanstack/react-query";
import type { BenchStat, Blocked, Candidate, Effort, ProviderConfig, ProviderId, RouteConfig } from "@core/airouter.ts";
import { callFunction } from "./api.ts";
import { supabase } from "./supabase.ts";
import { useUserId } from "./hooks.ts";

async function rows<T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data as T;
}

export function useIsAdmin() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["is_admin", uid],
    enabled: !!uid,
    staleTime: 10 * 60_000,
    // Readable only by admins (RLS), so anyone else gets no row.
    queryFn: async () => ((await rows<{ user_id: string }[]>(supabase.from("app_admins").select("user_id").eq("user_id", uid))).length > 0),
  });
}

export interface Totals {
  requests: number; ok: number; failed: number; refused: number; cached: number; fallbacks: number; cost: number; list_cost: number;
  input_tokens: number; output_tokens: number; reasoning_tokens: number; cached_tokens: number; avg_latency_ms: number | null; avg_first_token_ms: number | null; users: number;
}
export interface ModelRow { provider: ProviderId; model: string; requests: number; failed: number; cost: number; list_cost: number; input_tokens: number; output_tokens: number; reasoning_tokens: number; images: number; documents: number; avg_latency_ms: number | null; avg_first_token_ms: number | null }
export interface TaskRow { task: string; requests: number; failed: number; fallbacks: number; cost: number; list_cost: number; avg_latency_ms: number | null; providers: string | null }
export interface DayRow { day: string; requests: number; cost: number; list_cost: number; users: number }
export interface UserRow { user_id: string; name: string; requests: number; cost: number; list_cost: number; active_days: number }
export interface Stats { totals: Totals; by_model: ModelRow[]; by_task: TaskRow[]; by_day: DayRow[]; by_user: UserRow[]; month_to_date: { cost: number; list_cost: number } }

export function useAiStats(days: number) {
  return useQuery({
    queryKey: ["admin_ai_stats", days],
    queryFn: async () => {
      const to = new Date(Date.now() + 60_000);
      const from = new Date(to.getTime() - days * 86_400_000);
      const { data, error } = await supabase.rpc("admin_ai_stats", { p_from: from.toISOString(), p_to: to.toISOString() });
      if (error) throw new Error(error.message);
      return data as Stats;
    },
  });
}

export interface StorageStats {
  database_bytes: number;
  tables: { table: string; bytes: number; rows: number }[];
  buckets: { bucket: string; files: number; bytes: number }[];
  by_user: { user_id: string | null; name: string; files: number; bytes: number; photo_bytes: number; document_bytes: number }[];
}
export function useStorageStats() {
  return useQuery({
    queryKey: ["admin_storage_stats"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_storage_stats");
      if (error) throw new Error(error.message);
      return data as StorageStats;
    },
  });
}
export interface BackupRun { id: string; created_at: string; ok: boolean; kind: "full" | "incremental"; db_bytes: number | null; files: number | null; file_bytes: number | null; tables_checked: number | null; mismatches: number | null; note: string | null; run_url: string | null }
export function useBackupRuns() {
  return useQuery({ queryKey: ["backup_runs"], queryFn: () => rows<BackupRun[]>(supabase.from("backup_runs").select("id, created_at, ok, kind, db_bytes, files, file_bytes, tables_checked, mismatches, note, run_url").order("created_at", { ascending: false }).limit(7)) });
}

export const bytes = (n: number | null | undefined) => {
  const v = Number(n ?? 0);
  return v >= 1e9 ? `${(v / 1e9).toFixed(2)} GB` : v >= 1e6 ? `${(v / 1e6).toFixed(1)} MB` : v >= 1e3 ? `${Math.round(v / 1e3)} kB` : `${v} B`;
};

export interface ProviderStatus extends ProviderConfig { label: string; defaults: { model: string; fast: string } }
export interface TaskStatus { task: string; label: string; sensitive: boolean; critical: boolean; candidates: Candidate[]; blocked: Blocked[]; effort: Effort }
export interface Status {
  providers: ProviderStatus[];
  settings: Settings;
  tasks: TaskStatus[];
  bench: BenchStat[];
  runs: { id: string; status: "running" | "done" | "failed"; started_at: string; finished_at: string | null; note: string | null }[];
  cases: { id: string; task: string; label: string }[];
}
export interface Settings { data_mode: "real" | "synthetic"; auto_route: boolean; monthly_budget_usd: number; default_user_budget_usd: number; hard_stop: boolean }

export function useAiStatus() {
  return useQuery({ queryKey: ["ai_admin_status"], queryFn: () => callFunction<Status>("ai-admin", { action: "status" }) });
}

export interface BenchResult { id: string; run_id: string; case_id: string; task: string; provider: ProviderId; model: string; ok: boolean; score: number; latency_ms: number | null; first_token_ms: number | null; input_tokens: number; output_tokens: number; reasoning_tokens: number; cost_usd: number; error: string | null; details: { notes?: string[] } }
export function useBenchResults(runId: string | null) {
  return useQuery({
    queryKey: ["ai_bench_results", runId],
    enabled: !!runId,
    queryFn: () => rows<BenchResult[]>(supabase.from("ai_benchmark_results").select("id, run_id, case_id, task, provider, model, ok, score, latency_ms, first_token_ms, input_tokens, output_tokens, reasoning_tokens, cost_usd, error, details").eq("run_id", runId!)),
  });
}

export interface PriceRow { model: string; provider: ProviderId; effective_from: string; input_per_m: number; cached_input_per_m: number; cache_write_per_m: number; output_per_m: number; source: string | null }
export function usePrices() {
  return useQuery({ queryKey: ["ai_prices"], queryFn: () => rows<PriceRow[]>(supabase.from("ai_prices").select("model, provider, effective_from, input_per_m, cached_input_per_m, cache_write_per_m, output_per_m, source").order("provider").order("model").order("effective_from")) });
}
export function useRoutes() {
  return useQuery({ queryKey: ["ai_routes"], queryFn: () => rows<RouteConfig[]>(supabase.from("ai_routes").select("task, primary_provider, fallback_providers, allow_fallback, effort, enabled").order("task")) });
}
export interface AlertRow { id: string; period: string; scope: "global" | "user"; user_id: string | null; threshold: number; spent_usd: number; budget_usd: number; created_at: string }
export function useAlerts() {
  return useQuery({ queryKey: ["ai_alerts"], queryFn: () => rows<AlertRow[]>(supabase.from("ai_alerts").select("id, period, scope, user_id, threshold, spent_usd, budget_usd, created_at").order("created_at", { ascending: false }).limit(20)) });
}

const uid = async () => (await supabase.auth.getSession()).data.session?.user.id ?? null;

export async function saveSettings(patch: Partial<Settings>) {
  await rows(supabase.from("ai_settings").update({ ...patch, updated_by: await uid() }).eq("id", 1));
}
export async function saveProvider(provider: ProviderId, patch: Partial<Pick<ProviderConfig, "enabled" | "billing_tier" | "allow_health_data">> & { model?: string | null; fast_model?: string | null }) {
  await rows(supabase.from("ai_providers").update({ ...patch, updated_by: await uid() }).eq("provider", provider));
}
export async function saveRoute(task: string, patch: Partial<Omit<RouteConfig, "task">>) {
  await rows(supabase.from("ai_routes").update({ ...patch, updated_by: await uid() }).eq("task", task));
}
export async function savePrice(p: Omit<PriceRow, "source"> & { source?: string | null }) {
  await rows(supabase.from("ai_prices").upsert(p, { onConflict: "model,effective_from" }));
}
export const runBenchmark = (providers?: ProviderId[]) => callFunction<{ run_id: string; cases: number; providers: ProviderId[] }>("ai-admin", { action: "benchmark", providers });
export const testProviders = () => callFunction<{ results: { provider: ProviderId; model: string; ok: boolean; ms: number; error: string | null }[]; missing_keys: ProviderId[] }>("ai-admin", { action: "test" });

export const usd = (n: number | null | undefined, digits = 2) => {
  const v = Number(n ?? 0);
  if (v > 0 && v < 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toFixed(digits)}`;
};
export const tokens = (n: number | null | undefined) => {
  const v = Number(n ?? 0);
  return v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : String(Math.round(v));
};
export const ms = (n: number | null | undefined) => (n == null ? "–" : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`);

/** Per-person monthly cost from observed usage: their cost per active day x 30, at paid list prices. */
export function perUserMonthly(users: UserRow[]): { median: number; max: number; people: number } {
  const per = users.filter((u) => u.active_days > 0).map((u) => (Number(u.list_cost) / u.active_days) * 30).sort((a, b) => a - b);
  if (!per.length) return { median: 0, max: 0, people: 0 };
  const mid = Math.floor(per.length / 2);
  return { median: per.length % 2 ? per[mid] : (per[mid - 1] + per[mid]) / 2, max: per[per.length - 1], people: per.length };
}

/** Benchmark table: one row per case, one cell per provider. */
export function benchTable(results: BenchResult[]): { case_id: string; task: string; cells: Partial<Record<ProviderId, BenchResult>> }[] {
  const byCase = new Map<string, { case_id: string; task: string; cells: Partial<Record<ProviderId, BenchResult>> }>();
  for (const r of results) {
    const row = byCase.get(r.case_id) ?? { case_id: r.case_id, task: r.task, cells: {} };
    row.cells[r.provider] = r;
    byCase.set(r.case_id, row);
  }
  return [...byCase.values()];
}
