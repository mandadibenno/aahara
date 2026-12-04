// Context-aware reminders. Scheduling is deterministic (no AI cost); the
// context decides whether a due reminder is worth sending right now.

import { addDays, inTimeRange, localDate, localParts, localTime, wakingFraction, zonedToUtc } from "./time.ts";

export type ReminderKind =
  | "meal" | "water" | "walk" | "medication" | "sleep" | "weigh_in"
  | "checkup" | "grocery" | "meal_prep" | "food_log" | "custom" | "briefing" | "workout";

export interface ReminderSchedule {
  times: string[]; // local "HH:MM"
  days?: number[]; // 0 = Sunday; empty/undefined = every day
  date?: string | null; // one-off reminders (e.g. a check-up)
}

export interface ReminderRow {
  id: string;
  kind: ReminderKind;
  title: string;
  body?: string | null;
  schedule: ReminderSchedule;
  meal_slot?: string | null;
  enabled: boolean;
}

/** Next time (UTC) the schedule fires strictly after `after`, or null if it never will. */
export function nextFireAt(schedule: ReminderSchedule, tz: string, after: Date): Date | null {
  const times = [...new Set(schedule.times)].filter((t) => /^\d{2}:\d{2}$/.test(t)).sort();
  if (!times.length) return null;
  if (schedule.date) {
    for (const t of times) {
      const at = zonedToUtc(schedule.date, t, tz);
      if (at > after) return at;
    }
    return null;
  }
  const today = localDate(after, tz);
  for (let i = 0; i < 9; i++) {
    const day = addDays(today, i);
    const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
    if (schedule.days?.length && !schedule.days.includes(wd)) continue;
    for (const t of times) {
      const at = zonedToUtc(day, t, tz);
      if (at > after) return at;
    }
  }
  return null;
}

export interface ReminderContext {
  now: Date;
  tz: string;
  wakeTime: string;
  sleepTime: string;
  quietHours?: { start: string; end: string } | null;
  loggedSlotsToday: string[];
  foodLogsToday: number;
  waterMlToday: number;
  waterTargetMl: number;
  stepsToday: number | null;
  stepsTarget: number;
  weighedToday: boolean;
  /** A workout or exercise session is already logged today. */
  workedOutToday?: boolean;
  plannedMeal?: { title: string; summary: string } | null;
  name?: string | null;
}

export interface ReminderDecision {
  action: "send" | "skip";
  reason: string | null;
  title: string;
  body: string;
  url: string;
}

const fmt = (n: number) => n.toLocaleString("en-IN");

export function evaluateReminder(r: ReminderRow, ctx: ReminderContext): ReminderDecision {
  const t = localTime(ctx.now, ctx.tz);
  const send = (body: string, url = "/"): ReminderDecision => ({ action: "send", reason: null, title: r.title, body, url });
  const skip = (reason: string): ReminderDecision => ({ action: "skip", reason, title: r.title, body: "", url: "/" });

  if (!r.enabled) return skip("disabled");
  // Medication reminders always go out: they follow a prescription, not our heuristics.
  if (r.kind === "medication") return send(r.body || "Time for your prescribed medicine.", "/reminders");
  if (ctx.quietHours && inTimeRange(t, ctx.quietHours.start, ctx.quietHours.end)) return skip("quiet hours");

  const frac = wakingFraction(t, ctx.wakeTime, ctx.sleepTime);

  switch (r.kind) {
    case "meal": {
      if (r.meal_slot && ctx.loggedSlotsToday.includes(r.meal_slot)) return skip("already logged");
      const plan = ctx.plannedMeal ? `Planned: ${ctx.plannedMeal.title}. ${ctx.plannedMeal.summary}` : "Log it with a photo when you eat.";
      return send(r.body || plan, "/today");
    }
    case "water": {
      const expected = ctx.waterTargetMl * frac;
      if (ctx.waterMlToday >= expected - 250) return skip("on pace");
      const behind = Math.round((expected - ctx.waterMlToday) / 50) * 50;
      return send(`You're at ${fmt(ctx.waterMlToday)} of ${fmt(ctx.waterTargetMl)} ml. About ${fmt(behind)} ml would put you back on pace.`, "/today");
    }
    case "walk": {
      if (ctx.stepsToday == null) return send(r.body || "A 10-15 minute walk now keeps your day on track.", "/activity");
      const expected = ctx.stepsTarget * frac;
      if (ctx.stepsToday >= expected) return skip("on pace");
      const gap = Math.max(500, Math.round((expected - ctx.stepsToday) / 100) * 100);
      return send(`${fmt(ctx.stepsToday)} steps so far. A ${Math.min(30, Math.max(10, Math.round(gap / 100)))}-minute walk (~${fmt(gap)} steps) gets you back on pace.`, "/activity");
    }
    case "weigh_in":
      if (ctx.weighedToday) return skip("already weighed");
      return send(r.body || "Weigh yourself before breakfast, after the toilet, in light clothes.", "/progress");
    case "workout":
      if (ctx.workedOutToday) return skip("already worked out");
      return send(r.body || "Time for today's workout. Your plan is ready in Ojas.", "/move/workouts");
    case "food_log":
      if (ctx.foodLogsToday >= 3) return skip("enough logged");
      return send(r.body || "A quick photo of today's meals keeps tomorrow's plan accurate.", "/log");
    default:
      return send(r.body || r.title);
  }
}

/** Local day-of-week for a timestamp (exported for scheduling tests). */
export function localWeekday(date: Date, tz: string): number {
  return localParts(date, tz).weekday;
}
