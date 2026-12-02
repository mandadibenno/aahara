// The one current meal plan for a person and day. A person can briefly have two "ready" plans
// (a shared household plan and a personal one, or two plan jobs finishing together), so always
// take the newest rather than asking for exactly one row (which fails when there are two).
import type { DayPlan } from "./core/planner.ts";
import type { Admin } from "./supabase.ts";

export interface PlanRow { id: string; content: DayPlan; member_ids: string[]; household_id: string | null; created_at: string }

export async function currentPlan(a: Admin, userId: string, date: string): Promise<PlanRow | null> {
  const { data } = await a.from("meal_plans").select("id, content, member_ids, household_id, created_at")
    .contains("member_ids", [userId]).eq("plan_date", date).eq("status", "ready")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  return (data as PlanRow | null) ?? null;
}
