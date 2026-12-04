// Reminder dispatcher (runs every 5 minutes from agent-tick). Deterministic:
// it decides from the person's own data whether a due reminder is useful now.
import { evaluateReminder, nextFireAt } from "./core/reminders.ts";
import type { ReminderContext, ReminderRow } from "./core/reminders.ts";
import { addDays, localDate, zonedToUtc } from "./core/time.ts";
import { buildList, eveningReminder } from "./core/grocery.ts";
import { buildBriefing, reminderCanSpeak, remindersOn } from "./core/briefing.ts";
import type { DayPlan } from "./core/planner.ts";
import { localWeekday } from "./core/reminders.ts";
import { loadKitchen } from "./grocery.ts";
import { notify } from "./push.ts";
import type { Admin } from "./supabase.ts";

const STALE_MS = 30 * 60_000; // a reminder missed by more than 30 min (e.g. outage) is not sent late
// In Office Mode with focus on, only reminders that matter during work go out. The grocery reminder is
// not held: its whole point is to catch you on the way home from work, at the time you chose.
const OFFICE_HOLD = new Set(["walk", "meal_prep", "weigh_in", "custom"]);
// Left out of the morning briefing's reminder list: the briefing itself, and ones it already covers or that repeat all day.
const BRIEFING_SKIP = new Set(["briefing", "meal", "water", "food_log"]);

export async function dispatchReminders(a: Admin, now = new Date()): Promise<{ initialised: number; sent: number; skipped: number }> {
  const { data: due, error } = await a.from("reminders").select("*").eq("enabled", true)
    .or(`next_fire_at.is.null,next_fire_at.lte.${now.toISOString()}`).limit(500);
  if (error) throw error;
  const byUser = new Map<string, typeof due>();
  for (const r of due ?? []) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r]);

  let initialised = 0, sent = 0, skipped = 0;
  for (const [userId, rows] of byUser) {
    const [{ data: p }, { data: s }, { data: uc }] = await Promise.all([
      a.from("profiles").select("display_name, timezone, wake_time, sleep_time, steps_target").eq("id", userId).single(),
      a.from("user_settings").select("quiet_start, quiet_end").eq("user_id", userId).single(),
      a.from("user_context").select("mode, office_focus").eq("user_id", userId).maybeSingle(),
    ]);
    const officeFocus = uc?.mode === "office" && uc.office_focus !== false;
    if (!p) continue;
    const tz = p.timezone;
    let ctx: ReminderContext | null = null;
    let plan: { meals?: { slot: string; title: string; dishes: { name: string }[] }[] } | null = null;

    for (const r of rows ?? []) {
      const schedule = r.schedule ?? { times: [] };
      if (!r.next_fire_at) {
        await a.from("reminders").update({ next_fire_at: nextFireAt(schedule, tz, now)?.toISOString() ?? null }).eq("id", r.id);
        initialised++;
        continue;
      }
      const next = nextFireAt(schedule, tz, now)?.toISOString() ?? null;
      if (now.getTime() - Date.parse(r.next_fire_at) > STALE_MS) {
        await a.from("reminders").update({ next_fire_at: next }).eq("id", r.id);
        skipped++;
        continue;
      }
      if (!ctx) {
        const today = localDate(now, tz);
        const midnight = zonedToUtc(today, "00:00", tz).toISOString();
        const [logs, water, steps, weighed, target, planRow, exercised, trained] = await Promise.all([
          a.from("food_logs").select("meal_slot").eq("user_id", userId).eq("log_date", today),
          a.from("water_logs").select("amount_ml").eq("user_id", userId).eq("log_date", today),
          a.from("wearable_daily").select("value").eq("user_id", userId).eq("date", today).eq("metric", "steps").maybeSingle(),
          a.from("weight_logs").select("id").eq("user_id", userId).gte("measured_at", midnight).limit(1),
          a.from("nutrition_targets").select("water_ml").eq("user_id", userId).lte("effective_date", today).order("effective_date", { ascending: false }).limit(1).maybeSingle(),
          a.from("meal_plans").select("content").contains("member_ids", [userId]).eq("plan_date", today).eq("status", "ready").order("created_at", { ascending: false }).limit(1).maybeSingle(),
          a.from("exercise_sessions").select("id").eq("user_id", userId).eq("session_date", today).limit(1),
          a.from("workout_logs").select("id").eq("user_id", userId).eq("performed_on", today).limit(1),
        ]);
        plan = planRow.data?.content ?? null;
        ctx = {
          now,
          tz,
          wakeTime: String(p.wake_time).slice(0, 5),
          sleepTime: String(p.sleep_time).slice(0, 5),
          quietHours: s?.quiet_start && s?.quiet_end ? { start: String(s.quiet_start).slice(0, 5), end: String(s.quiet_end).slice(0, 5) } : null,
          loggedSlotsToday: [...new Set((logs.data ?? []).map((l) => l.meal_slot))],
          foodLogsToday: (logs.data ?? []).length,
          waterMlToday: (water.data ?? []).reduce((sum, w) => sum + w.amount_ml, 0),
          waterTargetMl: target.data?.water_ml ?? 2500,
          stepsToday: steps.data ? Number(steps.data.value) : null,
          stepsTarget: p.steps_target,
          weighedToday: (weighed.data ?? []).length > 0,
          workedOutToday: (exercised.data ?? []).length > 0 || (trained.data ?? []).length > 0,
          name: p.display_name,
        };
      }
      const meal = r.meal_slot ? plan?.meals?.find((m) => m.slot === r.meal_slot) : null;
      const held = officeFocus && OFFICE_HOLD.has(r.kind);
      let decision: { action: "send" | "skip"; reason: string | null; title?: string; body?: string; url?: string } = held ? { action: "skip" as const, reason: "Office Mode: held until after work" } : evaluateReminder(r as ReminderRow, {
        ...ctx,
        plannedMeal: meal ? { title: meal.title, summary: meal.dishes.map((d) => d.name).join(", ") } : null,
      });
      if (r.kind === "grocery" && decision.action === "send") {
        // The shopping reminder speaks from tomorrow's real list, and stays quiet when there's nothing to buy.
        const today = localDate(now, tz), tomorrow = addDays(today, 1);
        try {
          const k = await loadKitchen(a, userId, today, tomorrow);
          const g = eveningReminder(buildList({ from: tomorrow, to: tomorrow, today, ...k }));
          decision = g.send ? { action: "send", reason: null, title: g.title, body: g.body, url: g.url } : { action: "skip", reason: g.reason };
        } catch (e) {
          console.error("grocery reminder list failed", e instanceof Error ? e.message : e);
        }
      }
      if (r.kind === "briefing" && decision.action === "send") {
        // Built from today's saved plan and reminders, with the same rules as the Alexa update: no AI,
        // and nothing medical (medicine reminders are left out), since it can show on a lock screen.
        const today = localDate(now, tz);
        const { data: all } = await a.from("reminders").select("kind, title, schedule, medication_id").eq("user_id", userId).eq("enabled", true);
        const shared = (all ?? []).filter((x) => !BRIEFING_SKIP.has(x.kind) && reminderCanSpeak(x.kind, x.medication_id));
        const body = buildBriefing({ kind: "morning", plans: plan ? [{ who: null, plan: plan as unknown as DayPlan }] : [], reminders: remindersOn(shared, today, localWeekday(now, tz)) })
          .replace(/^Good morning! Here's today in Ojas\. /, "").replace(/ Have a good day!$/, "");
        decision = { action: "send", reason: null, title: `Good morning${p.display_name ? `, ${p.display_name.split(" ")[0]}` : ""}`, body, url: "/" };
      }
      if (decision.action === "send") {
        await notify(a, userId, r.kind, { title: decision.title ?? r.title, body: decision.body ?? "", url: decision.url ?? "/", tag: `reminder-${r.kind}` }, r.id, r.kind === "medication");
        sent++;
      } else {
        await a.from("notifications").insert({ user_id: userId, reminder_id: r.id, kind: r.kind, title: r.title, status: "skipped", skip_reason: decision.reason });
        skipped++;
      }
      await a.from("reminders").update({ next_fire_at: next, last_fired_at: now.toISOString() }).eq("id", r.id);
    }
  }
  return { initialised, sent, skipped };
}
