// "Make a plan now": queues a plan task for the person (or their household) and starts it
// immediately. The app watches the task and the plan table. `days` plans several days in a row
// (one task after another, so the days vary); `slot` changes one meal of an existing plan.
import { background, env, HttpError, json, readJson, serve } from "../_shared/http.ts";
import { requireConsent, requireUser } from "../_shared/supabase.ts";
import { loadProfile } from "../_shared/health.ts";
import { addDays, localDate } from "../_shared/core/time.ts";
import { MEAL_SLOTS } from "../_shared/core/planner.ts";
import type { MealSlot } from "../_shared/core/planner.ts";
import { currentPlan } from "../_shared/plans.ts";

serve(async (req) => {
  const { user, admin: a } = await requireUser(req);
  const body = await readJson<{ date?: string; scope?: "household" | "me"; notes?: string; available_ingredients?: string; days?: number; slot?: MealSlot }>(req);
  await requireConsent(a, user.id, ["ai_processing"]);
  const profile = await loadProfile(a, user.id);
  if (!profile.onboarded_at) throw new HttpError(409, "Finish setting up your profile first.", "not_onboarded");

  const today = localDate(new Date(), profile.timezone);
  const date = body.date ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < addDays(today, -1) || date > addDays(today, 7)) {
    throw new HttpError(400, "Pick a date between yesterday and a week from today.");
  }
  const days = Math.round(body.days ?? 1);
  if (!(days >= 1 && days <= 7) || addDays(date, days - 1) > addDays(today, 7)) throw new HttpError(400, "Plans can cover up to a week ahead.");
  if (body.slot && (!(MEAL_SLOTS as readonly string[]).includes(body.slot) || days > 1)) throw new HttpError(400, "Choose one meal to change.");

  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await a.from("agent_tasks").select("id", { count: "exact", head: true })
    .eq("user_id", user.id).like("idempotency_key", "manual:%").gte("created_at", since);
  if ((count ?? 0) >= 10) throw new HttpError(429, "That's a lot of plans in an hour. Please wait a little.");

  const { data: membership } = await a.from("household_members").select("household_id").eq("user_id", user.id).maybeSingle();
  let householdId: string | null = null;
  let memberIds = [user.id];
  const base = body.slot ? await currentPlan(a, user.id, date) : null;
  if (body.slot && !base?.content.meals.some((m) => m.slot === body.slot)) throw new HttpError(404, "That meal isn't in the plan any more. Refresh and try again.");
  if (base) {
    // Changing one meal keeps the plan's people.
    householdId = base.household_id;
    memberIds = base.member_ids;
  } else if (body.scope !== "me" && membership) {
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
      only_slot: body.slot ?? null,
      then_dates: Array.from({ length: days - 1 }, (_, i) => addDays(date, i + 1)),
      week_start: days > 1 ? date : null,
    },
  }).select("id").single();
  if (error) throw error;

  background(fetch(`${env("SUPABASE_URL")}/functions/v1/agent-worker`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-cron-secret": env("CRON_SECRET") },
    body: JSON.stringify({ task_id: task.id }),
  }));
  return json(req, { task_id: task.id, date, days, shared: householdId != null }, 202);
});
