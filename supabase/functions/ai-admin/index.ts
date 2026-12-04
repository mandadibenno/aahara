// Admin AI tools (admins, or server-side operators holding CRON_SECRET): provider status and live routing, a connection test per provider, and
// the benchmark on synthetic data. Configuration itself (providers, routes, budgets, prices) is edited
// in the app through admin-only table policies; this function never returns key values, only whether
// each key is set.
import { z } from "zod";
import { clearConfigCache, costs, defaultModels, keyConfigured, loadConfig, recordAttempt } from "../_shared/aiconfig.ts";
import { PROVIDER_LABEL, PROVIDERS, route, TASKS } from "../_shared/core/airouter.ts";
import type { ProviderConfig, ProviderId, TokenUsage } from "../_shared/core/airouter.ts";
import { CASES, gradeFood, gradeGrocery, gradeLabs, gradeLanguage, gradePlan, gradeSummary, gradeTools, gradeVoice, textPdf } from "../_shared/core/aibench.ts";
import type { BenchCase, Graded } from "../_shared/core/aibench.ts";
import { TOOLS } from "../_shared/aitools.ts";
import { errorCode, openChat, structuredOnce } from "../_shared/llm.ts";
import type { Content_ } from "../_shared/llm.ts";
import { background, HttpError, json, readJson, serve } from "../_shared/http.ts";
import { adminClient, requireCronSecret, requireUser } from "../_shared/supabase.ts";
import { modelAvailable } from "../_shared/openai.ts";
import type { Admin } from "../_shared/supabase.ts";

const SCHEMAS = {
  labs: z.object({ tests: z.array(z.object({ code: z.string(), name: z.string(), value: z.number().nullable(), unit: z.string().nullable() })) }),
  plan: z.object({ meals: z.array(z.object({ slot: z.string(), title: z.string(), ingredients: z.array(z.string()), kcal: z.number() })) }),
  grocery: z.object({ items: z.array(z.object({ name: z.string(), qty: z.number().nullable(), unit: z.enum(["g", "kg", "ml", "l", "pc"]).nullable() })) }),
  food: z.object({ items: z.array(z.object({ name: z.string(), amount: z.string() })), kcal: z.number(), protein_g: z.number() }),
  summary: z.object({ summary: z.string(), tip: z.string() }),
};
const BENCH_TOOLS = TOOLS.filter((t) => ["log_water", "add_to_grocery_list", "create_reminder", "log_food", "remember"].includes(t.name));

serve(async (req) => {
  // Operators (setup checks from a terminal) use the server's cron secret; people need an admin row.
  let a, startedBy: string | null = null;
  if (req.headers.get("x-cron-secret")) {
    requireCronSecret(req);
    a = adminClient();
  } else {
    const u = await requireUser(req);
    a = u.admin;
    startedBy = u.user.id;
    const { data: isAdmin } = await a.from("app_admins").select("user_id").eq("user_id", startedBy).maybeSingle();
    if (!isAdmin) throw new HttpError(403, "Admins only.");
  }
  const body = await readJson<{ action?: string; providers?: ProviderId[]; cases?: string[] }>(req);

  switch (body.action) {
    case "status": {
      clearConfigCache(); // show what's saved right now
      const config = await loadConfig(a);
      const tasks = Object.entries(TASKS).filter(([t]) => t !== "benchmark").map(([task, spec]) => {
        const r = route({
          task, inputs: ["text"], providers: config.providers, route: config.routes.find((x) => x.task === task) ?? null, settings: config.settings, bench: config.bench,
        });
        return { task, label: spec.label, sensitive: spec.sensitive, critical: !!spec.critical, candidates: r.candidates, blocked: r.blocked, effort: r.effort };
      });
      const { data: runs } = await a.from("ai_benchmark_runs").select("id, status, started_at, finished_at, note").order("started_at", { ascending: false }).limit(5);
      return json(req, {
        providers: config.providers.map((p) => ({ ...p, label: PROVIDER_LABEL[p.provider], defaults: defaultModels(p.provider) })),
        settings: config.settings,
        tasks,
        bench: config.bench,
        runs: runs ?? [],
        cases: CASES.map((c) => ({ id: c.id, task: c.task, label: c.label })),
      });
    }

    case "test": {
      const config = await loadConfig(a);
      const results = await Promise.all(config.providers.filter((p) => p.enabled && keyConfigured(p.provider)).map(async (p) => {
        const t0 = Date.now();
        try {
          const r = await structuredOnce({
            provider: p.provider, model: p.fast_model, task: "connection_test", effort: "none", system: "Answer the question.",
            content: "Is 2 + 2 equal to 4? Answer ok=true or ok=false.", schema: z.object({ ok: z.boolean() }), maxTokens: 200, timeoutMs: 25_000,
          });
          await recordAttempt(a, { userIds: [], task: "benchmark", provider: p.provider, model: r.model, usage: r.usage, status: r.finish === "ok" ? "ok" : "error", latencyMs: Date.now() - t0 });
          const listed = p.provider === "openai" ? await modelAvailable(p.model) : null;
          return { provider: p.provider, model: r.model, ok: r.finish === "ok" && r.data?.ok === true, ms: Date.now() - t0, error: r.finish === "ok" ? null : r.finish, model_listed: listed };
        } catch (e) {
          return { provider: p.provider, model: p.fast_model, ok: false, ms: Date.now() - t0, error: errorCode(e) };
        }
      }));
      const missing = PROVIDERS.filter((p) => !keyConfigured(p));
      return json(req, { results, missing_keys: missing });
    }

    case "benchmark": {
      const config = await loadConfig(a);
      const providers = config.providers.filter((p) => p.enabled && p.configured && (!body.providers?.length || body.providers.includes(p.provider)));
      if (!providers.length) throw new HttpError(409, "No AI provider is enabled with its API key set.");
      const cases = CASES.filter((c) => !body.cases?.length || body.cases.includes(c.id));
      const { data: running } = await a.from("ai_benchmark_runs").select("id").eq("status", "running").gte("started_at", new Date(Date.now() - 15 * 60_000).toISOString()).limit(1);
      if (running?.length) throw new HttpError(409, "A benchmark is already running. Wait for it to finish.");
      const { data: run, error } = await a.from("ai_benchmark_runs").insert({
        started_by: startedBy, note: `${cases.length} cases × ${providers.map((p) => p.model).join(", ")}`,
      }).select("id").single();
      if (error) throw error;
      background(runBenchmark(a, run.id, providers, cases));
      return json(req, { run_id: run.id, cases: cases.length, providers: providers.map((p) => p.provider) }, 202);
    }

    default:
      throw new HttpError(400, "Unknown action.");
  }
});

async function runBenchmark(a: Admin, runId: string, providers: ProviderConfig[], cases: BenchCase[]) {
  const config = await loadConfig(a);
  try {
    // Providers run side by side; each provider's cases two at a time, to stay inside rate limits.
    await Promise.all(providers.map(async (p) => {
      const queue = [...cases];
      await Promise.all([0, 1].map(async () => {
        for (let c = queue.shift(); c; c = queue.shift()) {
          const row = await runCase(p, c);
          const { cost, list } = costs(config, p.provider, row.model, row.usage);
          await recordAttempt(a, { userIds: [], task: "benchmark", provider: p.provider, model: row.model, usage: row.usage, status: row.error ? "error" : "ok", latencyMs: row.latency, firstTokenMs: row.first, errorCode: row.error });
          await a.from("ai_benchmark_results").insert({
            run_id: runId, case_id: c.id, task: c.task, provider: p.provider, model: row.model, ok: row.graded.ok, score: Math.round(row.graded.score * 1000) / 1000,
            latency_ms: row.latency, first_token_ms: row.first, input_tokens: row.usage.input + row.usage.cached, output_tokens: row.usage.output + row.usage.reasoning,
            reasoning_tokens: row.usage.reasoning, cost_usd: list, error: row.error?.slice(0, 300) ?? null,
            details: { notes: row.graded.notes.slice(0, 6), charged_usd: cost, sample: row.sample?.slice(0, 400) ?? null },
          });
        }
      }));
    }));
    await a.from("ai_benchmark_runs").update({ status: "done", finished_at: new Date().toISOString() }).eq("id", runId);
  } catch (e) {
    console.error("benchmark failed", e);
    await a.from("ai_benchmark_runs").update({ status: "failed", finished_at: new Date().toISOString(), note: "Stopped by an error; partial results kept." }).eq("id", runId);
  }
  clearConfigCache();
}

interface CaseRun { graded: Graded; usage: TokenUsage; model: string; latency: number; first: number | null; error: string | null; sample?: string }
const NONE: TokenUsage = { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0 };

async function runCase(p: ProviderConfig, c: BenchCase): Promise<CaseRun> {
  const t0 = Date.now();
  try {
    if (c.kind === "structured") {
      const content: Content_ = c.pdf
        ? [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: b64(textPdf(c.prompt)) } }, { type: "text", text: "Extract the results from this report." }]
        : c.prompt;
      const schema = SCHEMAS[c.schema!];
      const r = await structuredOnce({ provider: p.provider, model: p.model, task: `bench_${c.id}`, effort: c.effort, system: c.system, content, schema, maxTokens: c.maxTokens, timeoutMs: 90_000 });
      const data = r.finish === "ok" ? r.data as never : null;
      const graded = c.schema === "labs" ? gradeLabs(data) : c.schema === "plan" ? gradePlan(data) : c.schema === "grocery" ? gradeGrocery(data)
        : c.schema === "food" ? gradeFood(data) : gradeSummary(data);
      return { graded: r.finish === "ok" ? graded : { score: 0, ok: false, notes: [r.finish] }, usage: r.usage, model: r.model, latency: Date.now() - t0, first: null, error: r.finish === "ok" ? null : r.finish, sample: data ? JSON.stringify(data) : undefined };
    }
    const chat = openChat({
      provider: p.provider, model: p.model, effort: c.effort, system: c.system, context: "Synthetic test. Today is 2026-12-04, 09:00.", history: [], user: c.prompt,
      tools: c.id.startsWith("tool_") ? BENCH_TOOLS : [], maxTokens: c.maxTokens, startMs: 30_000, idleMs: 30_000,
    });
    let text = "";
    const r = await chat.round((t) => { text += t; });
    const calls = r.calls.map((x) => ({ name: x.name, args: (x.args ?? {}) as Record<string, unknown> }));
    const graded = c.id === "telugu" ? gradeLanguage(text, "te") : c.id === "hindi" ? gradeLanguage(text, "hi")
      : c.id === "voice_short" ? gradeVoice(text, r.firstTokenMs) : gradeTools(c.id as "tool_single" | "tool_multi", calls);
    return { graded, usage: r.usage, model: r.model, latency: r.latencyMs, first: r.firstTokenMs, error: null, sample: text || JSON.stringify(calls) };
  } catch (e) {
    return { graded: { score: 0, ok: false, notes: ["failed"] }, usage: NONE, model: p.model, latency: Date.now() - t0, first: null, error: errorCode(e) };
  }
}

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
