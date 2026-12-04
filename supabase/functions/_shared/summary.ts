// Daily summaries and weekly progress reports. Metrics are computed in code;
// the AI turns them into short, encouraging, non-judgemental language and
// may suggest preferences to remember (which the person can review).
import { z } from "zod";
import { checkBudget, SAFETY_RULES, structured } from "./ai.ts";
import { computeTargets, dailyIntake, languageInstruction, LIFE_NOTE, loadProfile, weightSeries } from "./health.ts";
import { addDays } from "./core/time.ts";
import { detectPlateau, weeklyRate } from "./core/weight.ts";
import type { Admin } from "./supabase.ts";

const MEMORY = z.object({ kind: z.enum(["preference", "habit", "feedback"]), content: z.string() });

const DailySchema = z.object({
  headline: z.string(),
  went_well: z.array(z.string()),
  to_improve: z.array(z.string()),
  tomorrow_focus: z.array(z.string()),
  memory_suggestions: z.array(MEMORY),
});

const WeeklySchema = z.object({
  headline: z.string(),
  highlights: z.array(z.string()),
  concerns: z.array(z.string()),
  adjustments: z.array(z.string()),
  next_week_focus: z.array(z.string()),
  encouragement: z.string(),
  memory_suggestions: z.array(MEMORY),
});

const COACH_SYSTEM = `You are the coaching voice of Ojas, a personal nutrition and weight app used in India. You turn computed metrics into a short, warm, specific note.

Style: plain language, no judgement, no shame, no exclamation-mark hype. Celebrate consistency. Point at one or two concrete, doable changes (an Indian food swap, a 10-minute walk, an earlier dinner). Use the person's name. Each list item under 25 words; 2-4 items per list.
Data notes: "wearable" numbers are device estimates; missing data means the person did not log or sync, not that they did nothing, so say "not logged" rather than assuming.
memory_suggestions: only durable preferences or habits clearly shown by the data or notes (e.g. "Often skips the evening snack on office days"). Leave empty if unsure.

${SAFETY_RULES}`;

async function rememberSuggestions(a: Admin, userId: string, items: { kind: string; content: string }[]) {
  if (!items.length) return;
  const { data: existing } = await a.from("ai_memories").select("content").eq("user_id", userId).eq("active", true);
  const seen = new Set((existing ?? []).map((m) => m.content.toLowerCase().trim()));
  const rows = items
    .filter((m) => m.content.length >= 8 && !seen.has(m.content.toLowerCase().trim()))
    .slice(0, 3)
    .map((m) => ({ user_id: userId, kind: m.kind, content: m.content.slice(0, 500), source: "agent", confidence: 0.6 }));
  if (rows.length) await a.from("ai_memories").insert(rows);
}

async function dayMetrics(a: Admin, userId: string, date: string, tz: string) {
  const [intake, water, wear, sleep, ex, plan] = await Promise.all([
    dailyIntake(a, userId, date, date),
    a.from("water_logs").select("amount_ml").eq("user_id", userId).eq("log_date", date),
    a.from("wearable_daily").select("metric, value").eq("user_id", userId).eq("date", date),
    a.from("sleep_sessions").select("asleep_minutes").eq("user_id", userId).eq("sleep_date", date),
    a.from("exercise_sessions").select("duration_min, exercise_type").eq("user_id", userId).eq("session_date", date),
    a.from("meal_plans").select("content").contains("member_ids", [userId]).eq("plan_date", date).eq("status", "ready").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const d = intake.get(date);
  const metric = (k: string) => {
    const v = (wear.data ?? []).find((w) => w.metric === k);
    return v ? Number(v.value) : null;
  };
  const plannedSlots = new Set<string>((plan.data?.content?.meals ?? []).map((m: { slot: string }) => m.slot));
  const loggedSlots = d ? [...d.slots] : [];
  void tz;
  return {
    date,
    intake: d ? { kcal: Math.round(d.kcal), protein_g: Math.round(d.protein_g), carbs_g: Math.round(d.carbs_g), fat_g: Math.round(d.fat_g), fibre_g: Math.round(d.fibre_g), entries: d.entries } : null,
    water_ml: (water.data ?? []).reduce((s, w) => s + w.amount_ml, 0),
    steps: metric("steps"),
    active_kcal: metric("active_kcal"),
    resting_hr: metric("resting_hr"),
    sleep_min: (sleep.data ?? []).reduce((s, x) => s + x.asleep_minutes, 0) || null,
    exercise: (ex.data ?? []).map((e) => `${e.exercise_type} ${e.duration_min} min`),
    plan: plannedSlots.size ? { planned_meals: plannedSlots.size, logged_of_planned: loggedSlots.filter((s) => plannedSlots.has(s)).length } : null,
  };
}

/** Writes the day's note. Returns false, without calling the AI, when nothing was logged or synced that day. */
export async function dailySummary(a: Admin, userId: string, date: string): Promise<boolean> {
  const profile = await loadProfile(a, userId);
  const metrics = await dayMetrics(a, userId, date, profile.timezone);
  if (!hasActivity(metrics)) return false;
  await checkBudget(a, userId);
  const targets = await computeTargets(a, userId, date, false);
  const { data } = await structured({
    admin: a,
    task: "daily_summary",
    billTo: [userId],
    system: COACH_SYSTEM,
    content: `${languageInstruction(profile.language)}${LIFE_NOTE(profile)}Write ${profile.display_name || "this person"}'s note for ${date}.\nTargets: ${JSON.stringify(targets.targets)} (floor ${targets.floor} kcal); steps target ${profile.steps_target}.\nWeight trend ${targets.weight.trendKg} kg, rate ${targets.weight.ratePerWeek ?? "n/a"} kg/week${targets.weight.plateau ? ", plateau" : ""}.\nToday's metrics: ${JSON.stringify(metrics)}`,
    schema: DailySchema,
    effort: "low",
    maxTokens: 4000,
  });
  const { memory_suggestions, ...note } = data;
  await a.from("daily_summaries").upsert({ user_id: userId, summary_date: date, content: { metrics, targets: targets.targets, note } }, { onConflict: "user_id,summary_date" });
  await rememberSuggestions(a, userId, memory_suggestions);
  return true;
}

/** True when the day has anything to write about: food, water, steps, sleep or exercise. */
export function hasActivity(m: { intake: unknown; water_ml: number; steps: number | null; sleep_min: number | null; exercise: string[] }): boolean {
  return !!m.intake || m.water_ml > 0 || m.steps != null || m.sleep_min != null || m.exercise.length > 0;
}

/** Writes the week's report. Returns false, without calling the AI, when nothing was logged all week. */
export async function weeklyReport(a: Admin, userId: string, weekStart: string): Promise<boolean> {
  const profile = await loadProfile(a, userId);
  const weekEnd = addDays(weekStart, 6);
  const days = await Promise.all(Array.from({ length: 7 }, (_, i) => dayMetrics(a, userId, addDays(weekStart, i), profile.timezone)));
  const series = await weightSeries(a, userId, profile.timezone, 60);
  if (!days.some(hasActivity) && !series.some((s) => s.date >= weekStart && s.date <= weekEnd)) return false;
  await checkBudget(a, userId);
  const targets = await computeTargets(a, userId, addDays(weekEnd, 1), false);
  const logged = days.filter((d) => d.intake && d.intake.entries >= 3);
  const avg = (xs: (number | null | undefined)[]) => {
    const v = xs.filter((x): x is number => x != null);
    return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null;
  };
  const inWeek = series.filter((s) => s.date >= weekStart && s.date <= weekEnd);
  const metrics = {
    week: `${weekStart} to ${weekEnd}`,
    days_fully_logged: logged.length,
    avg_kcal: avg(logged.map((d) => d.intake?.kcal)),
    avg_protein_g: avg(logged.map((d) => d.intake?.protein_g)),
    avg_fibre_g: avg(logged.map((d) => d.intake?.fibre_g)),
    avg_water_ml: avg(days.map((d) => d.water_ml || null)),
    avg_steps: avg(days.map((d) => d.steps)),
    avg_sleep_min: avg(days.map((d) => d.sleep_min)),
    exercise_sessions: days.reduce((s, d) => s + d.exercise.length, 0),
    weigh_ins: inWeek.length,
    trend_start_kg: inWeek[0]?.trend ?? null,
    trend_end_kg: inWeek[inWeek.length - 1]?.trend ?? null,
    rate_kg_per_week: weeklyRate(series),
    plateau: detectPlateau(series, targets.goal?.goal_type === "lose").plateau,
    plan_adherence: (() => {
      const p = days.filter((d) => d.plan);
      const planned = p.reduce((s, d) => s + (d.plan?.planned_meals ?? 0), 0);
      return planned ? Math.round((p.reduce((s, d) => s + (d.plan?.logged_of_planned ?? 0), 0) / planned) * 100) : null;
    })(),
    targets: targets.targets,
    target_source: targets.source,
    adaptive_tdee: targets.tdee.adaptive,
  };
  const { data } = await structured({
    admin: a,
    task: "weekly_report",
    billTo: [userId],
    system: COACH_SYSTEM,
    content: `${languageInstruction(profile.language)}${LIFE_NOTE(profile)}Write ${profile.display_name || "this person"}'s weekly progress report. If a plateau is detected or progress is slower than 0.25 kg/week while losing, suggest one or two sustainable adjustments (more steps, protein, fewer refined carbs or liquid calories), never a crash diet.\nGoal: ${targets.goal ? `${targets.goal.goal_type} to ${targets.goal.target_weight_kg} kg` : "none"}.\nMetrics: ${JSON.stringify(metrics)}`,
    schema: WeeklySchema,
    effort: "medium",
    maxTokens: 6000,
  });
  const { memory_suggestions, ...note } = data;
  await a.from("weekly_reports").upsert({ user_id: userId, week_start: weekStart, content: { metrics, note } }, { onConflict: "user_id,week_start" });
  await rememberSuggestions(a, userId, memory_suggestions);
  return true;
}
