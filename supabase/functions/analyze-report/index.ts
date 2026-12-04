// Queues analysis of an uploaded medical document and starts it at once.
// Runs as an agent task so failures are retried automatically.
import { background, env, HttpError, json, readJson, serve } from "../_shared/http.ts";
import { requireConsent, requireUser } from "../_shared/supabase.ts";

serve(async (req) => {
  const { user, admin: a } = await requireUser(req);
  const { document_id } = await readJson<{ document_id?: string }>(req);
  if (!document_id) throw new HttpError(400, "document_id is required.");
  const { data: doc } = await a.from("medical_documents").select("id, user_id, status").eq("id", document_id).maybeSingle();
  if (!doc || doc.user_id !== user.id) throw new HttpError(404, "Document not found.");
  if (doc.status === "processing") return json(req, { status: "already processing" }, 202);
  await requireConsent(a, user.id, ["health_data", "ai_processing"]);

  const { data: task, error } = await a.from("agent_tasks").insert({
    kind: "analyze_document",
    user_id: user.id,
    idempotency_key: `analyze:${document_id}:${Date.now()}`,
    payload: { document_id },
    max_attempts: 2,
  }).select("id").single();
  if (error) throw error;
  await a.from("medical_documents").update({ status: "processing", error: null, progress: "queued", progress_at: new Date().toISOString() }).eq("id", document_id);

  background(fetch(`${env("SUPABASE_URL")}/functions/v1/agent-worker`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-cron-secret": env("CRON_SECRET") },
    body: JSON.stringify({ task_id: task.id }),
  }));
  return json(req, { task_id: task.id }, 202);
});
