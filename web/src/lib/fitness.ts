// Fitness data for the Workouts screen: your setup, this week's plan, your logs, and the inputs to
// today's readiness check gathered from sleep, heart data, symptoms and home readings.
import { useQuery } from "@tanstack/react-query";
import { baseline, buildWeek, healthLimits } from "@core/fitness.ts";
import type { FitnessProfile, HealthLimits, LoggedItem, ReadinessInput, WeekPlan } from "@core/fitness.ts";
import { addDays } from "@core/time.ts";
import { supabase } from "./supabase.ts";
import { useUserId } from "./hooks.ts";
import type { JournalEntry, Vital } from "./logs.ts";

export interface FitnessProfileRow extends FitnessProfile { user_id: string; notes: string | null; updated_at: string }
export interface WorkoutPlanRow { id: string; user_id: string; week_start: string; plan: WeekPlan; created_at: string }
export interface WorkoutLog {
  id: string;
  user_id: string;
  performed_on: string;
  plan_id: string | null;
  day_key: string | null;
  kind: "strength" | "cardio" | "mobility" | "other";
  title: string;
  items: LoggedItem[];
  duration_min: number;
  rpe: number | null;
  pain: boolean;
  pain_area: string | null;
  notes: string | null;
  created_at: string;
}

async function rows<T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data as T;
}

export function useFitnessProfile() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["fitness_profile", uid],
    enabled: !!uid,
    queryFn: () => rows<FitnessProfileRow | null>(supabase.from("fitness_profiles").select("*").eq("user_id", uid).maybeSingle()),
  });
}

export function useWorkoutPlan(weekStart: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["workout_plan", uid, weekStart],
    enabled: !!uid,
    queryFn: () => rows<WorkoutPlanRow | null>(supabase.from("workout_plans").select("*").eq("user_id", uid).eq("week_start", weekStart).maybeSingle()),
  });
}

export function useWorkoutLogs(days = 60) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["workout_logs", uid, days],
    enabled: !!uid,
    queryFn: () => rows<WorkoutLog[]>(supabase.from("workout_logs").select("*").eq("user_id", uid)
      .gte("performed_on", new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)).order("performed_on", { ascending: false }).order("created_at", { ascending: false })),
  });
}

/** Build this week's plan from your setup and save it (replacing any earlier version of the week). */
export async function savePlan(uid: string, profile: FitnessProfile, limits: HealthLimits, weekStart: string): Promise<WorkoutPlanRow> {
  const plan = buildWeek(profile, limits, weekStart);
  return rows<WorkoutPlanRow>(supabase.from("workout_plans").upsert({ user_id: uid, week_start: weekStart, plan }, { onConflict: "user_id,week_start" }).select("*").single());
}

export function limitsFor(conditions: string[], lifeStage: "none" | "pregnant" | "breastfeeding" | null | undefined, age: number | null): HealthLimits {
  return healthLimits({ conditions, lifeStage: lifeStage ?? null, age });
}

/** Gather readiness inputs from what's recorded. Missing data stays null; nothing is guessed. */
export function readinessInput(x: {
  today: string;
  now: number;
  sleep: { sleep_date: string; asleep_minutes: number }[];
  wearable: { date: string; metric: string; value: number }[];
  logs: Pick<WorkoutLog, "performed_on" | "rpe" | "pain" | "pain_area">[];
  journal: Pick<JournalEntry, "kind" | "name" | "logged_at">[];
  vitals: Pick<Vital, "kind" | "value" | "value2" | "measured_at">[];
}): ReadinessInput {
  const lastNight = x.sleep.filter((s) => s.sleep_date === x.today).reduce((s, r) => s + r.asleep_minutes, 0);
  const metric = (m: string) => {
    const today = x.wearable.find((w) => w.metric === m && w.date === x.today)?.value ?? null;
    const prior = x.wearable.filter((w) => w.metric === m && w.date < x.today && w.date >= addDays(x.today, -14)).map((w) => Number(w.value));
    return { today: today == null ? null : Number(today), base: baseline(prior) };
  };
  const rhr = metric("resting_hr"), hrv = metric("hrv_rmssd_ms");
  const within = (iso: string, min: number) => x.now - Date.parse(iso) <= min * 60_000 && Date.parse(iso) <= x.now + 60_000;
  const day = x.vitals.filter((v) => within(v.measured_at, 24 * 60)).sort((a, b) => b.measured_at.localeCompare(a.measured_at));
  const temps = day.filter((v) => v.kind === "temperature").map((v) => Number(v.value));
  const bp = day.find((v) => v.kind === "bp" && v.value2 != null);
  const glucose = day.find((v) => v.kind === "glucose" && within(v.measured_at, 60));
  return {
    today: x.today,
    sleepLastNightMin: lastNight || null,
    restingHr: rhr.today, restingHrBaseline: rhr.base,
    hrv: hrv.today, hrvBaseline: hrv.base,
    recent: x.logs.filter((l) => l.performed_on >= addDays(x.today, -3) && l.performed_on <= x.today),
    symptoms: x.journal.filter((j) => j.kind === "symptom" && j.name && within(j.logged_at, 24 * 60)).map((j) => j.name!),
    maxTempC: temps.length ? Math.max(...temps) : null,
    bp: bp ? { sys: Number(bp.value), dia: Number(bp.value2) } : null,
    glucose: glucose ? Number(glucose.value) : null,
  };
}
