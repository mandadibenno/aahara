// Called by Supabase Cron every minute. Queues due work for every user,
// dispatches context-aware reminders, and hands AI tasks to agent-worker.
// Runs whether or not anyone has the app open.
import { background, env, json, serve } from "../_shared/http.ts";
import { adminClient, requireCronSecret } from "../_shared/supabase.ts";
import { dispatchReminders } from "../_shared/dispatch.ts";
import { contextTick } from "../_shared/context.ts";
import { briefingTick } from "../_shared/briefing.ts";
import { deliverCloud } from "../_shared/voice.ts";

serve(async (req) => {
  requireCronSecret(req);
  const a = adminClient();
  const out: Record<string, unknown> = {};

  const enq = await a.rpc("enqueue_due_agent_tasks");
  out.enqueued = enq.error ? `error: ${enq.error.message}` : enq.data;

  try {
    out.reminders = await dispatchReminders(a);
  } catch (e) {
    console.error("reminder dispatch failed", e);
    out.reminders = "error";
  }

  try {
    out.context = await contextTick(a);
  } catch (e) {
    console.error("context tick failed", e);
    out.context = "error";
  }

  try {
    out.briefings = await briefingTick(a);
  } catch (e) {
    console.error("briefing tick failed", e);
    out.briefings = "error";
  }

  try {
    out.cloud_voice = await deliverCloud(a);
  } catch (e) {
    console.error("cloud voice failed", e);
    out.cloud_voice = "error";
  }

  const limit = Math.min(10, Math.max(1, Number(env("AGENT_TASKS_PER_TICK", "4"))));
  const { data: tasks, error } = await a.rpc("claim_agent_tasks", { p_limit: limit });
  if (error) throw error;
  for (const t of tasks ?? []) {
    background(fetch(`${env("SUPABASE_URL")}/functions/v1/agent-worker`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-cron-secret": env("CRON_SECRET") },
      body: JSON.stringify({ task_id: t.id, claimed: true }),
    }));
  }
  out.dispatched = tasks?.length ?? 0;
  return json(req, out);
});
