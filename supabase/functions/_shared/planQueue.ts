// Queues a meal-plan job for a person (or their household) and starts it at once. Used by the
// "Make a plan" button (generate-plan) and by the assistant's create_meal_plan tool.
import { background, env, HttpError } from "./http.ts";
import { addDays } from "./core/time.ts";
import { MEAL_SLOTS } from "./core/planner.ts";
import type { MealSlot } from "./core/planner.ts";
import { currentPlan } from "./plans.ts";
import type { Admin } from "./supabase.ts";

export interface PlanRequest {
  date: string;
  today: string;
  scope?: "household" | "me";
  notes?: string | null;
  available_ingredients?: string | null;
  days?: number;
  slot?: MealSlot | null;
  origin?: "user" | "assistant";
}

/** Task states that mean a plan job is still on its way ("failed" is a retry waiting to run). */
export const ACTIVE_TASK = ["queued", "running", "failed"] as const;

/** The dates a plan task will still produce: its own date plus the days queued after it. */
export function taskDates(t: { target_date: string | null; payload: Record<string, unknown> | null }): string[] {
  const then = (t.payload?.then_dates as string[] | undefined) ?? [];
  return [t.target_date, ...then].filter((d): d is string => !!d);
}

/** A plan job that is already working on any of these dates for this person or their household. */
export async function activePlanTask(a: Admin, userId: string, householdId: string | null, dates: string[]) {
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
  let q = a.from("agent_tasks").select("id, target_date, household_id, payload")
    .eq("kind", "daily_plan").in("status", [...ACTIVE_TASK]).gte("created_at", since);
  q = householdId ? q.or(`user_id.eq.${userId},household_id.eq.${householdId}`) : q.eq("user_id", userId);
  const { data } = await q.order("created_at", { ascending: false }).limit(20);
  return (data ?? []).find((t) => taskDates(t).some((d) => dates.includes(d))) ?? null;
}

export async function queuePlan(a: Admin, userId: string, body: PlanRequest): Promise<{ task_id: string; date: string; days: number; shared: boolean; existing?: boolean }> {
  const { date, today } = body;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < addDays(today, -1) || date > addDays(today, 7)) {
    throw new HttpError(400, "Pick a date between yesterday and a week from today.");
  }
  const days = Math.round(body.days ?? 1);
  if (!(days >= 1 && days <= 7) || addDays(date, days - 1) > addDays(today, 7)) throw new HttpError(400, "Plans can cover up to a week ahead.");
  if (body.slot && (!(MEAL_SLOTS as readonly string[]).includes(body.slot) || days > 1)) throw new HttpError(400, "Choose one meal to change.");

  // One job per date: a second tap, another device or the assistant joins the job already running
  // instead of paying for a second AI request.
  const { data: member } = await a.from("household_members").select("household_id").eq("user_id", userId).maybeSingle();
  const wanted = Array.from({ length: days }, (_, i) => addDays(date, i));
  const running = await activePlanTask(a, userId, member?.household_id ?? null, wanted);
  if (running) return { task_id: running.id, date: running.target_date ?? date, days: taskDates(running).length, shared: running.household_id != null, existing: true };

  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await a.from("agent_tasks").select("id", { count: "exact", head: true })
    .eq("user_id", userId).like("idempotency_key", "manual:%").gte("created_at", since);
  if ((count ?? 0) >= 10) throw new HttpError(429, "That's a lot of plans in an hour. Please wait a little.");

  const membership = member;
  let householdId: string | null = null;
  let memberIds = [userId];
  const base = body.slot ? await currentPlan(a, userId, date) : null;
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
    user_id: userId,
    household_id: householdId,
    target_date: date,
    idempotency_key: `manual:${crypto.randomUUID()}`,
    payload: {
      origin: body.origin ?? "user",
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
  return { task_id: task.id as string, date, days, shared: householdId != null };
}

/** Waits for a queued plan to finish (or fail), up to `ms`. */
export async function waitForPlan(a: Admin, taskId: string, ms: number, signal?: AbortSignal): Promise<"succeeded" | "failed" | "pending"> {
  const end = Date.now() + ms;
  while (Date.now() < end && !signal?.aborted) {
    await new Promise((r) => setTimeout(r, 2500));
    const { data } = await a.from("agent_tasks").select("status").eq("id", taskId).maybeSingle();
    if (data?.status === "succeeded") return "succeeded";
    if (data?.status === "failed" || data?.status === "dead" || data?.status === "cancelled") return "failed";
  }
  return "pending";
}
