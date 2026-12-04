// Called by Supabase Cron every minute. Queues due work for every user,
// dispatches context-aware reminders, hands AI tasks to agent-worker, and
// syncs a couple of due WHOOP/Oura connections (each roughly every 3 hours).
// Runs whether or not anyone has the app open.
import { background, env, json, serve } from "../_shared/http.ts";
import { adminClient, requireCronSecret } from "../_shared/supabase.ts";
import { dispatchReminders } from "../_shared/dispatch.ts";
import { syncConnection } from "../_shared/connectors.ts";
import type { ConnectionRow } from "../_shared/connectors.ts";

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

  // Connected services: claim a few due connections (locked, so a manual sync can't overlap) and sync them after the response.
  const due = await a.rpc("claim_due_connections", { p_limit: Math.min(5, Math.max(1, Number(env("CONNECTIONS_PER_TICK", "2")))) });
  if (due.error) out.connections = `error: ${due.error.message}`;
  else {
    for (const c of (due.data ?? []) as ConnectionRow[]) background(syncConnection(a, c, "scheduled"));
    out.connections = due.data?.length ?? 0;
  }

  // AI spending alerts (each threshold once a month; admins get a notification).
  const alerts = await a.rpc("ai_check_spend_alerts");
  out.ai_alerts = alerts.error ? `error: ${alerts.error.message}` : alerts.data ?? 0;
  return json(req, out);
});
