// Runs one agent task in the background with its own time budget.
// Retries (with backoff) and duplicate prevention live in the database queue.
import { background, HttpError, json, readJson, serve } from "../_shared/http.ts";
import { adminClient, agentLog, requireCronSecret } from "../_shared/supabase.ts";
import type { Admin } from "../_shared/supabase.ts";
import { isPermanent, runTask } from "../_shared/tasks.ts";
import type { AgentTask } from "../_shared/tasks.ts";
import { notify } from "../_shared/push.ts";

async function execute(a: Admin, task: AgentTask): Promise<void> {
  const started = Date.now();
  try {
    const result = await runTask(a, task);
    await a.rpc("finish_agent_task", { p_id: task.id, p_ok: true, p_result: { ...result, ms: Date.now() - started } });
    await agentLog(a, task.id, task.user_id, "info", `${task.kind} succeeded`, { ms: Date.now() - started });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (isPermanent(e)) await a.from("agent_tasks").update({ attempts: task.max_attempts }).eq("id", task.id);
    const { data: status } = await a.rpc("finish_agent_task", { p_id: task.id, p_ok: false, p_error: message });
    await agentLog(a, task.id, task.user_id, "error", `${task.kind} failed (${status})`, { message, attempt: task.attempts });
    if (status === "dead" && task.user_id && (task.kind === "daily_plan" || task.kind === "analyze_document")) {
      const title = task.kind === "daily_plan" ? "Couldn't prepare your meal plan" : "Couldn't analyse your report";
      const body = e instanceof HttpError ? message : "Something went wrong. Open the app to try again.";
      const url = task.kind === "daily_plan" ? "/food" : "/health/records";
      // The same failure again within 6 hours goes to the inbox only, so a phone isn't buzzed repeatedly.
      const { count: repeat } = await a.from("notifications").select("id", { count: "exact", head: true })
        .eq("user_id", task.user_id).eq("kind", "agent_error").eq("title", title).eq("body", body)
        .gte("created_at", new Date(Date.now() - 6 * 3600_000).toISOString());
      if (repeat) await a.from("notifications").insert({ user_id: task.user_id, kind: "agent_error", title, body, url, status: "inbox" });
      else await notify(a, task.user_id, "agent_error", { title, body, url, tag: `agent-error-${task.kind}` });
    }
  }
}

serve(async (req) => {
  requireCronSecret(req);
  const { task_id, claimed } = await readJson<{ task_id?: string; claimed?: boolean }>(req);
  if (!task_id) throw new HttpError(400, "task_id is required");
  const a = adminClient();
  let task: AgentTask | null = null;
  if (claimed) {
    const { data } = await a.from("agent_tasks").select("*").eq("id", task_id).eq("status", "running").maybeSingle();
    task = data;
  } else {
    const { data } = await a.rpc("claim_agent_task", { p_id: task_id });
    task = data?.[0] ?? null;
  }
  if (!task) return json(req, { skipped: "not runnable (already claimed or finished)" });
  background(execute(a, task));
  return json(req, { accepted: task.id }, 202);
});
