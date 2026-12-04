// Admin → AI: what the AI costs and how it performs, which provider does what, and the settings that
// control it (providers, routing, budgets, prices). Admins only; everything here is real usage and
// real configuration, and nothing is shown for providers that aren't set up.
import { useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { BLOCK_REASON, PROVIDER_LABEL, PROVIDERS, TASKS } from "@core/airouter.ts";
import type { Effort, ProviderId } from "@core/airouter.ts";
import { AlertTriangle, RefreshCw } from "../components/icons.tsx";
import { Alert, Button, Card, Chip, Loading, Segmented, Stat, Switch } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";
import { relativeTime } from "../lib/format.ts";
import {
  benchTable, bytes, ms, perUserMonthly, runBenchmark, saveProvider, saveRoute, saveSettings, savePrice, testProviders, tokens, usd,
  useAiStats, useAiStatus, useAlerts, useBenchResults, useIsAdmin, usePrices, useBackupRuns, useRoutes, useStorageStats,
} from "../lib/aiAdmin.ts";
import type { PriceRow, ProviderStatus, Settings } from "../lib/aiAdmin.ts";

type Tab = "usage" | "storage" | "providers" | "routing" | "budgets" | "benchmark";

export function AdminAI() {
  const admin = useIsAdmin();
  const [tab, setTab] = useState<Tab>("usage");
  if (admin.isLoading) return <Loading />;
  if (!admin.data) {
    return (
      <div className="stack stack-lg">
        <PageHeader back="/me" title="AI administration" />
        <Alert tone="info">This page is for Ojas administrators.</Alert>
      </div>
    );
  }
  return (
    <div className="stack stack-lg">
      <PageHeader back="/me" title="AI administration" sub="Usage, cost, routing and safeguards for every AI feature." />
      <Segmented<Tab> label="Section" value={tab} onChange={setTab} options={[
        { value: "usage", label: "Usage" }, { value: "storage", label: "Storage" }, { value: "providers", label: "Providers" }, { value: "routing", label: "Routing" },
        { value: "budgets", label: "Budgets" }, { value: "benchmark", label: "Benchmark" },
      ]} />
      {tab === "usage" && <Usage />}
      {tab === "storage" && <Storage />}
      {tab === "providers" && <Providers />}
      {tab === "routing" && <Routing />}
      {tab === "budgets" && <Budgets />}
      {tab === "benchmark" && <Benchmark />}
    </div>
  );
}

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    for (const k of ["ai_admin_status", "ai_routes", "ai_prices", "admin_ai_stats", "ai_alerts", "admin_storage_stats"]) void qc.invalidateQueries({ queryKey: [k] });
  };
}

// ---- Usage and cost ----

function Usage() {
  const [days, setDays] = useState<"1" | "7" | "30">("7");
  const stats = useAiStats(Number(days));
  const status = useAiStatus();
  const alerts = useAlerts();
  const [customers, setCustomers] = useState(1000);
  if (stats.isLoading) return <Loading />;
  if (stats.error) return <Alert tone="bad">{(stats.error as Error).message}</Alert>;
  const s = stats.data!;
  const t = s.totals;
  const budget = status.data?.settings.monthly_budget_usd ?? 0;
  const per = perUserMonthly(s.by_user);
  const freeShare = t.list_cost > 0 ? 1 - Number(t.cost) / Number(t.list_cost) : 0;

  return (
    <div className="stack stack-lg">
      <Segmented<"1" | "7" | "30"> label="Period" value={days} onChange={setDays} options={[{ value: "1", label: "24 hours" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }]} />
      {t.requests === 0 && <Alert tone="info">No AI requests in this period yet.</Alert>}
      <div className="grid-2">
        <Stat label="Requests" value={t.requests.toLocaleString("en-IN")} sub={`${t.users} ${t.users === 1 ? "person" : "people"}`} />
        <Stat label="Spent" value={usd(t.cost)} sub={freeShare > 0.01 ? `${usd(t.list_cost)} at paid prices` : "at configured prices"} />
        <Stat label="Avg. response" value={ms(t.avg_latency_ms)} sub={`first word ${ms(t.avg_first_token_ms)}`} />
        <Stat label="Failures" value={`${t.failed}`} sub={`${t.fallbacks} fallbacks · ${t.refused} declined · ${t.cached} cached`} />
      </div>
      <Card title="This month">
        <div className="stack">
          <p className="small"><strong>{usd(s.month_to_date.cost)}</strong> spent of the {usd(budget, 0)} monthly budget{s.month_to_date.list_cost > s.month_to_date.cost ? ` (${usd(s.month_to_date.list_cost)} at paid prices)` : ""}.</p>
          {budget > 0 && <div className="meter" role="img" aria-label={`${Math.round((s.month_to_date.cost / budget) * 100)}% of budget`}><span style={{ width: `${Math.min(100, (s.month_to_date.cost / budget) * 100)}%` }} /></div>}
          <p className="xs muted">Tokens in this period: {tokens(t.input_tokens)} input ({tokens(t.cached_tokens)} from cache), {tokens(t.output_tokens)} output including {tokens(t.reasoning_tokens)} reasoning.</p>
        </div>
      </Card>

      <Card title="By model">
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Model</th><th className="num">Requests</th><th className="num">Spent</th><th className="num">At paid prices</th><th className="num">Tokens in / out</th><th className="num">Reasoning</th><th className="num">Images / docs</th><th className="num">Latency</th><th className="num">First word</th></tr></thead>
            <tbody>
              {s.by_model.map((m) => (
                <tr key={m.model}>
                  <td>{m.model}<br /><span className="xs muted">{PROVIDER_LABEL[m.provider] ?? m.provider}{m.failed ? ` · ${m.failed} failed` : ""}</span></td>
                  <td className="num">{m.requests}</td><td className="num">{usd(m.cost)}</td><td className="num">{usd(m.list_cost)}</td>
                  <td className="num">{tokens(m.input_tokens)} / {tokens(m.output_tokens)}</td><td className="num">{tokens(m.reasoning_tokens)}</td>
                  <td className="num">{m.images} / {m.documents}</td><td className="num">{ms(m.avg_latency_ms)}</td><td className="num">{ms(m.avg_first_token_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="By feature">
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Feature</th><th>Providers</th><th className="num">Requests</th><th className="num">Failed</th><th className="num">Fallbacks</th><th className="num">Spent</th><th className="num">At paid prices</th><th className="num">Latency</th></tr></thead>
            <tbody>
              {s.by_task.map((x) => (
                <tr key={x.task}>
                  <td>{TASKS[x.task]?.label ?? x.task}</td><td className="xs">{x.providers ?? "–"}</td><td className="num">{x.requests}</td><td className="num">{x.failed}</td>
                  <td className="num">{x.fallbacks}</td><td className="num">{usd(x.cost)}</td><td className="num">{usd(x.list_cost)}</td><td className="num">{ms(x.avg_latency_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Per person">
        <div className="stack">
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Person</th><th className="num">Requests</th><th className="num">Active days</th><th className="num">Per active day</th><th className="num">Month at this rate</th></tr></thead>
              <tbody>
                {s.by_user.map((u) => (
                  <tr key={u.user_id}>
                    <td>{u.name}</td><td className="num">{u.requests}</td><td className="num">{u.active_days}</td>
                    <td className="num">{usd(u.active_days ? u.list_cost / u.active_days : 0, 3)}</td><td className="num">{usd(u.active_days ? (u.list_cost / u.active_days) * 30 : 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="xs muted">At paid list prices, so free-tier use counts as if it were paid. Rates come from real usage in this period; a week of normal use gives a fair estimate.</p>
        </div>
      </Card>

      <Card title="Commercial projection">
        {per.people ? (
          <div className="stack">
            <p className="small">Typical person: <strong>{usd(per.median)}</strong> a month (heaviest so far {usd(per.max)}), from {per.people} {per.people === 1 ? "person" : "people"}' actual use.</p>
            <label className="row small">Customers <input className="input" type="number" min={1} max={10000000} value={customers} onChange={(e) => setCustomers(Math.max(1, Number(e.target.value) || 1))} style={{ width: 130 }} /></label>
            <p className="small">≈ <strong>{usd(per.median * customers, 0)}</strong> a month for {customers.toLocaleString("en-IN")} customers at typical use; {usd(per.max * customers, 0)} if all used it like the heaviest user.</p>
            <p className="xs muted">Prices change: Gemini 3.8 Flash doubles on 1 Jan 2027 (Budgets → Prices has the dated rates). Projections use today's prices.</p>
          </div>
        ) : <p className="small muted">Appears once people have used AI features.</p>}
      </Card>

      <Card title="Spending alerts">
        {alerts.data?.length ? (
          <div className="list">
            {alerts.data.map((x) => (
              <div key={x.id} className="list-item small">
                <AlertTriangle size={16} aria-hidden />
                <span className="grow">{x.scope === "global" ? `Monthly AI spending reached ${x.threshold}%` : `A person reached their own AI limit`} · {usd(x.spent_usd)} of {usd(x.budget_usd)}</span>
                <span className="xs muted">{relativeTime(x.created_at)}</span>
              </div>
            ))}
          </div>
        ) : <p className="small muted">No alerts this month.</p>}
      </Card>
    </div>
  );
}

// ---- Storage ----

function Backups() {
  const runs = useBackupRuns();
  const [now] = useState(() => Date.now());
  const last = runs.data?.[0];
  const lastGood = runs.data?.find((r) => r.ok);
  const stale = !lastGood || now - Date.parse(lastGood.created_at) > 36 * 3_600_000;
  return (
    <Card title="Backups">
      {runs.isLoading ? <Loading /> : !last ? (
        <p className="small muted">No backup has run yet. The nightly backup is set up as described in docs/backups.md.</p>
      ) : (
        <div className="stack">
          {last.ok ? null : <Alert tone="bad">The last backup failed{last.note ? `: ${last.note}` : "."}</Alert>}
          {stale && lastGood ? <Alert tone="warn">No successful backup for more than a day and a half.</Alert> : null}
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>When</th><th>Result</th><th className="num">Database</th><th className="num">Files</th><th className="num">Tables checked</th></tr></thead>
              <tbody>{runs.data!.map((r) => (
                <tr key={r.id}>
                  <td>{relativeTime(r.created_at)}<br /><span className="xs muted">{r.kind === "full" ? "all files" : "changed files"}</span></td>
                  <td>{r.ok ? <Chip tone="good">Verified</Chip> : <Chip tone="bad">Failed</Chip>}{r.run_url ? <><br /><a className="xs" href={r.run_url} target="_blank" rel="noreferrer">Run log</a></> : null}</td>
                  <td className="num">{bytes(r.db_bytes)}</td><td className="num">{r.files ?? "–"} · {bytes(r.file_bytes)}</td>
                  <td className="num">{r.tables_checked ?? "–"}{r.mismatches ? ` (${r.mismatches} off)` : ""}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="xs muted">Encrypted before leaving the backup job; restoring needs the key you keep offline. Every backup is restored into a scratch database and every table's rows are counted.</p>
        </div>
      )}
    </Card>
  );
}

function Storage() {
  const st = useStorageStats();
  if (st.isLoading) return <Loading />;
  if (st.error) return <Alert tone="bad">{(st.error as Error).message}</Alert>;
  const s = st.data!;
  const files = s.buckets.reduce((n, b) => n + Number(b.bytes), 0);
  const people = s.by_user.filter((u) => u.user_id);
  const label = (b: string) => (b === "food-photos" ? "Food photos" : b === "medical-documents" ? "Medical documents" : b);
  return (
    <div className="stack stack-lg">
      <div className="grid-2">
        <Stat label="Database" value={bytes(s.database_bytes)} sub="all tables and indexes" />
        <Stat label="Files" value={bytes(files)} sub={`${s.buckets.reduce((n, b) => n + Number(b.files), 0)} files`} />
      </div>
      <Card title="Files by type">
        {s.buckets.length ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Bucket</th><th className="num">Files</th><th className="num">Size</th><th className="num">Average</th></tr></thead>
              <tbody>{s.buckets.map((b) => (
                <tr key={b.bucket}><td>{label(b.bucket)}</td><td className="num">{b.files}</td><td className="num">{bytes(b.bytes)}</td><td className="num">{bytes(b.files ? b.bytes / b.files : 0)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="small muted">No files uploaded yet.</p>}
      </Card>
      <Card title="Files per person">
        {people.length ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Person</th><th className="num">Files</th><th className="num">Photos</th><th className="num">Documents</th><th className="num">Total</th></tr></thead>
              <tbody>{people.map((u) => (
                <tr key={u.user_id}><td>{u.name}</td><td className="num">{u.files}</td><td className="num">{bytes(u.photo_bytes)}</td><td className="num">{bytes(u.document_bytes)}</td><td className="num">{bytes(u.bytes)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="small muted">Appears once people upload photos or reports.</p>}
      </Card>
      <Backups />
      <Card title="Largest tables">
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Table</th><th className="num">Rows (approx.)</th><th className="num">Size</th></tr></thead>
            <tbody>{s.tables.map((x) => (
              <tr key={x.table}><td>{x.table}</td><td className="num">{Number(x.rows).toLocaleString("en-IN")}</td><td className="num">{bytes(x.bytes)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </Card>
      <p className="xs muted">Sizes only: no file names or contents are shown. Compare with your Supabase plan's quota under Dashboard → Organization → Usage.</p>
    </div>
  );
}

// ---- Providers ----

function Providers() {
  const status = useAiStatus();
  const refresh = useRefresh();
  const [test, setTest] = useState<Awaited<ReturnType<typeof testProviders>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (status.isLoading) return <Loading />;
  if (status.error) return <Alert tone="bad">{(status.error as Error).message}</Alert>;
  async function runTest() {
    setBusy(true);
    setError(null);
    try {
      setTest(await testProviders());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack stack-lg">
      <Alert tone="info" title="Health data">
        Approve a provider for health data only after confirming its data terms. OpenAI: API data isn't used for training, but is kept up to 30 days for abuse monitoring unless zero data retention is approved; personal health information needs its signed healthcare addendum. Google's free Gemini tier may use content to improve its products, so it can never be approved.
      </Alert>
      {error && <Alert tone="bad">{error}</Alert>}
      <Button variant="secondary" loading={busy} onClick={runTest}><RefreshCw size={16} aria-hidden /> Test connections</Button>
      {test && (
        <Alert tone={test.results.every((r) => r.ok) ? "good" : "warn"}>
          {test.results.map((r) => <div key={r.provider}>{PROVIDER_LABEL[r.provider]} ({r.model}): {r.ok ? `working, ${ms(r.ms)}` : `not working (${r.error})`}</div>)}
          {test.missing_keys.length > 0 && <div>No API key set for: {test.missing_keys.map((p) => PROVIDER_LABEL[p]).join(", ")}.</div>}
        </Alert>
      )}
      {status.data!.providers.map((p) => <ProviderCard key={p.provider} p={p} onSaved={refresh} />)}
    </div>
  );
}

function ProviderCard({ p, onSaved }: { p: ProviderStatus; onSaved: () => void }) {
  const [model, setModel] = useState(p.model === p.defaults.model ? "" : p.model);
  const [fast, setFast] = useState(p.fast_model === p.defaults.fast ? "" : p.fast_model);
  const [error, setError] = useState<string | null>(null);
  const save = async (patch: Parameters<typeof saveProvider>[1]) => {
    setError(null);
    try {
      await saveProvider(p.provider, patch);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Card title={p.label} action={<Chip tone={p.configured ? "good" : "warn"}>{p.configured ? "Key set" : "No key"}</Chip>}>
      <div className="stack">
        {!p.configured && <p className="small muted">Set its API key as a server secret to use it. See docs/ai-setup.md.</p>}
        <Switch label="Enabled" checked={p.enabled} onChange={(v) => save({ enabled: v })} />
        <label className="stack small" style={{ ["--gap" as string]: "4px" }}>Model
          <input className="input" value={model} placeholder={`Server default: ${p.defaults.model}`} onChange={(e) => setModel(e.target.value)} onBlur={() => save({ model: model.trim() || null })} />
        </label>
        <label className="stack small" style={{ ["--gap" as string]: "4px" }}>Fast model (quick checks)
          <input className="input" value={fast} placeholder={`Server default: ${p.defaults.fast}`} onChange={(e) => setFast(e.target.value)} onBlur={() => save({ fast_model: fast.trim() || null })} />
        </label>
        <Segmented<"free" | "paid"> label="Billing" value={p.billing_tier} onChange={(v) => save(v === "free" ? { billing_tier: v, allow_health_data: false } : { billing_tier: v })}
          options={[{ value: "free", label: "Free tier" }, { value: "paid", label: "Paid" }]} />
        <Switch label="Approved for health data" description={p.billing_tier === "free" ? "Not possible on a free tier." : "Only after its data-processing terms are confirmed."}
          checked={p.allow_health_data} disabled={p.billing_tier === "free"} onChange={(v) => save({ allow_health_data: v })} />
        {error && <Alert tone="bad">{error}</Alert>}
      </div>
    </Card>
  );
}

// ---- Routing ----

function Routing() {
  const status = useAiStatus();
  const routes = useRoutes();
  const refresh = useRefresh();
  const [error, setError] = useState<string | null>(null);
  if (status.isLoading || routes.isLoading) return <Loading />;
  if (status.error) return <Alert tone="bad">{(status.error as Error).message}</Alert>;
  const st = status.data!;
  const save = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="stack stack-lg">
      {error && <Alert tone="bad">{error}</Alert>}
      <Card title="How providers are chosen">
        <div className="stack">
          <Switch label="Route by benchmark" description="Where no provider is pinned, use the best-scoring one from the latest benchmark (then the cheapest, then the fastest)."
            checked={st.settings.auto_route} onChange={(v) => save(() => saveSettings({ auto_route: v }))} />
          <Segmented<Settings["data_mode"]> label="Data in this environment" value={st.settings.data_mode} onChange={(v) => save(() => saveSettings({ data_mode: v }))}
            options={[{ value: "real", label: "Real people" }, { value: "synthetic", label: "Test data only" }]} />
          <p className="xs muted">{st.settings.data_mode === "real"
            ? "Features that use health data only go to providers approved for health data."
            : "Test data only: any enabled provider may receive any feature. Never use this where real people's data is."}</p>
        </div>
      </Card>
      {st.tasks.map((t) => {
        const r = routes.data?.find((x) => x.task === t.task);
        return (
          <Card key={t.task} title={t.label} action={<span className="row" style={{ ["--gap" as string]: "6px" }}>{t.sensitive && <Chip tone="warn">Health data</Chip>}{t.critical && <Chip tone="bad">Critical</Chip>}</span>}>
            <div className="stack">
              <p className="small">{t.candidates.length
                ? <>Now: {t.candidates.map((c, i) => <span key={c.provider}>{i > 0 && " → "}<strong>{PROVIDER_LABEL[c.provider]}</strong> <span className="xs muted">({c.model}, {c.why})</span></span>)}</>
                : <span className="bad">Nothing can run this right now.</span>}</p>
              {t.blocked.length > 0 && <p className="xs muted">Skipped: {t.blocked.map((b) => `${PROVIDER_LABEL[b.provider]} (${BLOCK_REASON[b.reason]})`).join("; ")}</p>}
              {r && (
                <div className="row wrap" style={{ gap: 8 }}>
                  <select className="input" aria-label="Preferred provider" value={r.primary_provider ?? ""} style={{ width: "auto" }}
                    onChange={(e) => save(() => saveRoute(t.task, { primary_provider: (e.target.value || null) as ProviderId | null }))}>
                    <option value="">Automatic</option>
                    {PROVIDERS.map((p) => <option key={p} value={p}>{PROVIDER_LABEL[p]}</option>)}
                  </select>
                  <select className="input" aria-label="Reasoning effort" value={r.effort ?? ""} style={{ width: "auto" }}
                    onChange={(e) => save(() => saveRoute(t.task, { effort: (e.target.value || null) as Effort | null }))}>
                    <option value="">Effort: default ({TASKS[t.task]?.effort})</option>
                    {(["none", "low", "medium", "high"] as Effort[]).map((x) => <option key={x} value={x}>Effort: {x}</option>)}
                  </select>
                  <Switch label="Fallback" checked={r.allow_fallback} onChange={(v) => save(() => saveRoute(t.task, { allow_fallback: v }))} />
                  <Switch label="On" checked={r.enabled} onChange={(v) => save(() => saveRoute(t.task, { enabled: v }))} />
                </div>
              )}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

// ---- Budgets and prices ----

function Budgets() {
  const status = useAiStatus();
  const prices = usePrices();
  const refresh = useRefresh();
  const [error, setError] = useState<string | null>(null);
  if (status.isLoading || prices.isLoading) return <Loading />;
  if (status.error) return <Alert tone="bad">{(status.error as Error).message}</Alert>;
  const st = status.data!.settings;
  const save = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="stack stack-lg">
      {error && <Alert tone="bad">{error}</Alert>}
      <Card title="Budgets">
        <div className="stack">
          <label className="row small">Monthly budget for everyone (USD)
            <input className="input" type="number" min={0} step={1} defaultValue={st.monthly_budget_usd} style={{ width: 120 }}
              onBlur={(e) => save(() => saveSettings({ monthly_budget_usd: Math.max(0, Number(e.target.value) || 0) }))} />
          </label>
          <label className="row small">Default limit per person (USD a month)
            <input className="input" type="number" min={0} step={1} defaultValue={st.default_user_budget_usd} style={{ width: 120 }}
              onBlur={(e) => save(() => saveSettings({ default_user_budget_usd: Math.max(0, Number(e.target.value) || 0) }))} />
          </label>
          <Switch label="Pause AI at 100%" description="Off: only alert. Rule-based answers, logging and everything else keep working either way."
            checked={st.hard_stop} onChange={(v) => save(() => saveSettings({ hard_stop: v }))} />
          <p className="xs muted">Admins get an inbox alert at 50%, 80% and 100% of the monthly budget.</p>
        </div>
      </Card>
      <Card title="Prices (USD per million tokens)">
        <div className="stack">
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Model</th><th>From</th><th className="num">Input</th><th className="num">Cached</th><th className="num">Cache write</th><th className="num">Output</th></tr></thead>
              <tbody>{(prices.data ?? []).map((p) => <PriceEdit key={`${p.model}|${p.effective_from}`} p={p} onSave={(x) => save(() => savePrice(x))} />)}</tbody>
            </table>
          </div>
          <p className="xs muted">Reasoning tokens are billed as output. OpenAI charges 2× input and 1.5× output above 272K prompt tokens. Add a row with a later date for an announced price change.</p>
          <NewPrice onSave={(x) => save(() => savePrice(x))} />
        </div>
      </Card>
    </div>
  );
}

function PriceEdit({ p, onSave }: { p: PriceRow; onSave: (p: PriceRow) => void }) {
  const cell = (k: "input_per_m" | "cached_input_per_m" | "cache_write_per_m" | "output_per_m") => (
    <td className="num"><input className="input" type="number" min={0} step={0.001} defaultValue={p[k]} aria-label={`${p.model} ${k}`} style={{ width: 84 }}
      onBlur={(e) => { const v = Number(e.target.value); if (v >= 0 && v !== Number(p[k])) onSave({ ...p, [k]: v }); }} /></td>
  );
  return <tr><td>{p.model}<br /><span className="xs muted">{PROVIDER_LABEL[p.provider]}</span></td><td className="xs">{p.effective_from}</td>{cell("input_per_m")}{cell("cached_input_per_m")}{cell("cache_write_per_m")}{cell("output_per_m")}</tr>;
}

function NewPrice({ onSave }: { onSave: (p: PriceRow) => void }) {
  const [p, setP] = useState<PriceRow>({ model: "", provider: "openai", effective_from: new Date().toISOString().slice(0, 10), input_per_m: 0, cached_input_per_m: 0, cache_write_per_m: 0, output_per_m: 0, source: null });
  return (
    <div className="row wrap small" style={{ gap: 8 }}>
      <input className="input" placeholder="Model id" value={p.model} onChange={(e) => setP({ ...p, model: e.target.value.trim() })} style={{ width: 170 }} />
      <select className="input" value={p.provider} onChange={(e) => setP({ ...p, provider: e.target.value as ProviderId })} style={{ width: "auto" }}>
        {PROVIDERS.map((x) => <option key={x} value={x}>{PROVIDER_LABEL[x]}</option>)}
      </select>
      <input className="input" type="date" value={p.effective_from} onChange={(e) => setP({ ...p, effective_from: e.target.value })} style={{ width: 150 }} />
      <input className="input" type="number" min={0} step={0.001} placeholder="Input" aria-label="Input price" onChange={(e) => setP({ ...p, input_per_m: Number(e.target.value) })} style={{ width: 90 }} />
      <input className="input" type="number" min={0} step={0.001} placeholder="Output" aria-label="Output price" onChange={(e) => setP({ ...p, output_per_m: Number(e.target.value) })} style={{ width: 90 }} />
      <Button size="sm" variant="secondary" disabled={p.model.length < 3} onClick={() => onSave(p)}>Add price</Button>
    </div>
  );
}

// ---- Benchmark ----

function Benchmark() {
  const status = useAiStatus();
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = status.data?.runs[0] ?? null;
  const results = useBenchResults(latest?.id ?? null);
  if (status.isLoading) return <Loading />;
  if (status.error) return <Alert tone="bad">{(status.error as Error).message}</Alert>;
  const st = status.data!;
  const ready = st.providers.filter((p) => p.enabled && p.configured);
  const table = benchTable(results.data ?? []);
  const shown = PROVIDERS.filter((p) => table.some((r) => r.cells[p]));
  async function start() {
    setBusy(true);
    setError(null);
    try {
      await runBenchmark();
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack stack-lg">
      <Card title="Run the benchmark">
        <div className="stack">
          <p className="small">{st.cases.length} tests on made-up data (no real person's information): report extraction from text and PDF, a meal plan within diet and calorie limits, mixed Telugu-English grocery speech, food calories, a daily summary, Telugu and Hindi answers, one- and two-step app actions, and a short voice answer.</p>
          <p className="xs muted">Real food-photo recognition can't be judged honestly without labelled photos of real meals, so it isn't scored here. Each run costs a few cents at paid prices and appears under Usage as "benchmark".</p>
          {ready.length ? <Button loading={busy} disabled={latest?.status === "running"} onClick={start}>Run on {ready.map((p) => p.label).join(" and ")}</Button>
            : <Alert tone="warn">No provider is enabled with its API key set.</Alert>}
          {latest?.status === "running" && <p className="small muted">Running since {relativeTime(latest.started_at)}… <button className="link" onClick={refresh}>Refresh</button></p>}
          {error && <Alert tone="bad">{error}</Alert>}
        </div>
      </Card>

      {st.bench.length > 0 && (
        <Card title="By feature (latest results)">
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Feature</th><th>Provider</th><th className="num">Score</th><th className="num">Passed</th><th className="num">Latency</th><th className="num">Cost / task</th></tr></thead>
              <tbody>
                {st.bench.slice().sort((a, b) => a.task.localeCompare(b.task) || b.score - a.score).map((b) => (
                  <tr key={`${b.task}|${b.provider}`}>
                    <td>{TASKS[b.task]?.label ?? b.task}</td><td>{PROVIDER_LABEL[b.provider]}</td><td className="num">{Math.round(b.score * 100)}%</td>
                    <td className="num">{Math.round(b.ok_rate * 100)}%</td><td className="num">{ms(b.latency_ms)}</td><td className="num">{usd(b.cost_usd, 4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {latest && table.length > 0 && (
        <Card title={`Latest run · ${relativeTime(latest.started_at)}`} action={<Chip tone={latest.status === "done" ? "good" : latest.status === "running" ? "info" : "bad"}>{latest.status}</Chip>}>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Test</th>{shown.map((p) => <th key={p}>{PROVIDER_LABEL[p]}</th>)}</tr></thead>
              <tbody>
                {table.map((r) => (
                  <tr key={r.case_id}>
                    <td>{st.cases.find((c) => c.id === r.case_id)?.label ?? r.case_id}</td>
                    {shown.map((p) => {
                      const c = r.cells[p];
                      if (!c) return <td key={p}>–</td>;
                      return (
                        <td key={p}>
                          <strong className={c.ok ? "good" : c.score > 0 ? "" : "bad"}>{Math.round(c.score * 100)}%</strong> <span className="xs muted">{ms(c.latency_ms)}{c.first_token_ms ? `, first ${ms(c.first_token_ms)}` : ""} · {usd(c.cost_usd, 4)}</span>
                          {(c.error || c.details.notes?.length) ? <><br /><span className="xs muted">{c.error ?? c.details.notes!.join("; ")}</span></> : null}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <p className="xs muted">Results only change routing when "Route by benchmark" is on (Routing) and no provider is pinned for that feature. <Link to="/admin/ai">Back to top</Link></p>
    </div>
  );
}
