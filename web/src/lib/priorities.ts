// "What matters now": at most three things for the Today screen, chosen by rules from real data.
// Deterministic on purpose: no AI decides what is urgent, and nothing is shown without data behind it.
import type { DayPart } from "./wellness.ts";

export interface PriorityInput {
  part: DayPart;
  now: string; // "HH:MM" local
  wake?: string | null; // "HH:MM"
  sleep?: string | null;
  flaggedReport?: { id: string; label: string; urgent: boolean } | null;
  planToday: boolean;
  planTomorrow: boolean;
  nextMeal?: { slot: string; title: string; time: string } | null;
  waterMl: number;
  waterGoalMl: number;
  reminderSoon?: { title: string; at: string } | null; // at: "HH:MM", within the next hour
  daysSinceWeighIn: number | null; // null = never
  syncHoursAgo: number | null; // null = not connected
  /** The health profile (focus, conditions, medicines, lifestyle) was never filled in. */
  profileIncomplete?: boolean;
  /** The person asked for help with sleep, or says they sleep badly. */
  sleepFocus?: boolean;
  /** A condition whose key result is missing or older than six months, e.g. HbA1c for diabetes. */
  labMissing?: { label: string; monthsAgo: number | null } | null;
  /** Today's planned workout that hasn't been logged yet. */
  workout?: { title: string; minutes: number } | null;
}

export interface Priority { key: string; title: string; detail: string; to: string; tone: "bad" | "warn" | "accent" | "calm"; score: number }

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + (m || 0); };
const litres = (ml: number) => `${(ml / 1000).toFixed(1)} L`;

/** How much water you'd expect to have had by now, spread evenly over your waking hours. */
export function waterExpected(now: string, goal: number, wake = "07:00", sleep = "22:30"): number {
  const start = toMin(wake), end = toMin(sleep) > start ? toMin(sleep) : toMin(sleep) + 1440, t = toMin(now);
  const f = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return Math.round(goal * f);
}

export function priorities(x: PriorityInput, limit = 3): Priority[] {
  const out: Priority[] = [];
  if (x.flaggedReport) {
    out.push({ key: "report", title: x.flaggedReport.urgent ? "A result needs prompt attention" : "A result to discuss with a doctor", detail: x.flaggedReport.label, to: `/health/records/${x.flaggedReport.id}`, tone: x.flaggedReport.urgent ? "bad" : "warn", score: x.flaggedReport.urgent ? 100 : 70 });
  }
  if (x.reminderSoon) out.push({ key: "reminder", title: x.reminderSoon.title, detail: `At ${x.reminderSoon.at}`, to: "/me/reminders", tone: "accent", score: 80 });
  if (!x.planToday && (x.part === "morning" || x.part === "midday")) {
    out.push({ key: "plan", title: "Plan today's meals", detail: "Takes about a minute, built from your foods and targets", to: "/food", tone: "accent", score: 75 });
  } else if (x.nextMeal) {
    const due = toMin(x.nextMeal.time) - toMin(x.now);
    if (due <= 120) {
      out.push({ key: "meal", title: `${x.nextMeal.title}`, detail: due < -15 ? `Planned for ${x.nextMeal.time}. Log it when you've eaten` : `Planned for ${x.nextMeal.time}`, to: `/food/log?slot=${x.nextMeal.slot}`, tone: "calm", score: due < 30 ? 72 : 60 });
    }
  }
  const expected = waterExpected(x.now, x.waterGoalMl, x.wake ?? undefined, x.sleep ?? undefined);
  const behind = expected - x.waterMl;
  if (x.part !== "night" && behind >= 500) {
    out.push({ key: "water", title: "Have a glass of water", detail: `${litres(x.waterMl)} so far, about ${litres(expected)} expected by now`, to: "#water", tone: "calm", score: 50 + Math.min(20, behind / 100) });
  }
  if (x.part === "morning" && (x.daysSinceWeighIn == null || x.daysSinceWeighIn >= 7)) {
    out.push({ key: "weigh", title: "Weigh in this morning", detail: x.daysSinceWeighIn == null ? "Your first weigh-in sets your trend" : `Last weigh-in ${x.daysSinceWeighIn} days ago`, to: "/health/weight", tone: "calm", score: 45 });
  }
  if ((x.part === "evening" || x.part === "night") && !x.planTomorrow) {
    out.push({ key: "tomorrow", title: "Plan tomorrow's meals", detail: "So you know what to soak or prep tonight", to: "/food", tone: "accent", score: 55 });
  }
  if (x.syncHoursAgo != null && x.syncHoursAgo >= 48) {
    out.push({ key: "sync", title: "Phone sync has paused", detail: `Last synced ${Math.floor(x.syncHoursAgo / 24)} days ago. Open Ojas Sync on your phone`, to: "/me/settings#devices", tone: "warn", score: 40 });
  }
  if (x.sleepFocus && x.sleep && (x.part === "evening" || x.part === "night")) {
    const until = (toMin(x.sleep) - toMin(x.now) + 1440) % 1440;
    if (until <= 60) {
      out.push({ key: "winddown", title: `Bedtime at ${x.sleep}`, detail: until <= 5 ? "Time to switch off for the night" : `In ${until} minutes. A calm half hour helps you fall asleep`, to: "/move/mind", tone: "calm", score: 66 });
    }
  }
  if (x.workout && x.part !== "night") {
    out.push({ key: "workout", title: x.workout.title, detail: `Today's workout, about ${x.workout.minutes} min. Check how ready you are first`, to: "/move/workouts", tone: "accent", score: x.part === "evening" ? 54 : 42 });
  }
  if (x.labMissing && x.part !== "night") {
    out.push({ key: "lab", title: `Add your latest ${x.labMissing.label} result`, detail: x.labMissing.monthsAgo == null ? "No result in Ojas yet. Your plans and food rules use it" : `The last one in Ojas is ${x.labMissing.monthsAgo} months old`, to: "/health/records", tone: "calm", score: 38 });
  }
  if (x.profileIncomplete && x.part !== "night") {
    out.push({ key: "profile", title: "Finish your health profile", detail: "Two minutes: focus, conditions, medicines and lifestyle, so plans fit you", to: "/me/health-profile", tone: "accent", score: 35 });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
