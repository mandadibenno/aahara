// "Make a plan now": queues a plan task for the person (or their household)
// and starts it immediately. The app watches the task and the plan table.
import { background, env, HttpError, json, readJson, serve } from "../_shared/http.ts";
import { requireConsent, requireUser } from "../_shared/supabase.ts";
import { loadProfile } from "../_shared/health.ts";
import { addDays, localDate } from "../_shared/core/time.ts";

serve(async (req) => {
  const { user, admin: a } = await requireUser(req);
  const body = await readJson<{ date?: string; scope?: "household" | "me"; notes?: string; available_ingredients?: string }>(req);
  await requireConsent(a, user.id, ["ai_processing"]);
  const profile = await loadProfile(a, user.id);
  if (!profile.onboarded_at) throw new HttpError(409, "Finish setting up your profile first.", "not_onboarded");

  const today = localDate(new Date(), profile.timezone);
  const date = body.date ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < addDays(today, -1) || date > addDays(today, 7)) {
    throw new HttpError(400, "Pick a date between yesterday and a week from today.");
  }

  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await a.from("agent_tasks").select("id", { count: "exact", head: true })
    .eq("user_id", user.id).like("idempotency_key", "manual:%").gte("created_at", since);
  if ((count ?? 0) >= 10) throw new HttpError(429, "That's a lot of plans in an hour. Please wait a little.");

  const { data: membership } = await a.from("household_members").select("household_id").eq("user_id", user.id).maybeSingle();
  let householdId: string | null = null;
  let memberIds = [user.id];
  if (body.scope !== "me" && membership) {
    const [{ data: hh }, { data: members }] = await Promise.all([
      a.from("households").select("shared_planning").eq("id", membership.household_id).single(),
      a.from("household_members").select("user_id").eq("household_id", membership.household_id).order("joined_at"),
    ]);
    if (hh?.shared_planning && (members?.length ?? 0) > 1) {
      householdId = membership.household_id;
      memberIds = (members ?? []).map((m) => m.user_id);
    }
  }

  const { data: task, error } = await a.from("agent_tasks").insert({
    kind: "daily_plan",
    user_id: user.id,
    household_id: householdId,
    target_date: date,
    idempotency_key: `manual:${crypto.randomUUID()}`,
    payload: {
      origin: "user",
      member_ids: memberIds,
      notes: body.notes?.slice(0, 600) ?? null,
      available_ingredients: body.available_ingredients?.slice(0, 600) ?? null,
    },
  }).select("id").single();
  if (error) throw error;

  background(fetch(`${env("SUPABASE_URL")}/functions/v1/agent-worker`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-cron-secret": env("CRON_SECRET") },
    body: JSON.stringify({ task_id: task.id }),
  }));
  return json(req, { task_id: task.id, date, shared: householdId != null }, 202);
});
