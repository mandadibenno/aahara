// Daily spoken updates for the shared Echo: what we're eating, what to prepare ahead, and shared
// reminders. Deterministic (no AI, no cost) and built only from saved plans and reminders.
// Everything passes speakerSafe(): nothing personal or medical is ever spoken.
import { speakerSafe } from "./automation.ts";
import type { DayPlan, MealSlot, PrepTask } from "./planner.ts";
import { minutesOfDay } from "./time.ts";
import type { ReminderSchedule } from "./reminders.ts";

export type BriefingKind = "morning" | "evening";

/** Longest spoken update (characters). Alexa reads this in well under a minute. */
export const BRIEFING_MAX = 700;

const SLOT_WORD: Record<MealSlot, string> = {
  early: "early tea", breakfast: "breakfast", mid_morning: "mid-morning", lunch: "lunch", evening: "evening snack", dinner: "dinner", bedtime: "bedtime",
};
/** The meals worth saying out loud (small snacks are left to the app). */
const SPOKEN_SLOTS: MealSlot[] = ["breakfast", "lunch", "dinner"];

// Ingredients that need work the night before, when the AI didn't list prep for a plan.
const SOAK_OVERNIGHT: Record<string, string> = {
  moong_whole: "whole green gram", kabuli_chana: "white chickpeas", kala_chana: "black chana", rajma: "rajma",
  lobia: "alasandalu", horse_gram: "horse gram", chole_curry: "chickpeas or rajma",
};
const BATTER = new Set(["idli", "dosa", "masala_dosa", "uttapam", "medu_vada", "idli_rice", "urad_dal"]);

export interface PlanForBriefing {
  /** First name when the household has separate plans; null for a shared plan. */
  who: string | null;
  plan: DayPlan;
}

export interface SharedReminder { title: string; time: string }

function ingredientKeys(plan: DayPlan, slot: MealSlot): string[] {
  return plan.meals.filter((m) => m.slot === slot).flatMap((m) => m.dishes.flatMap((d) => d.portions.flatMap((p) => p.ingredients.map((i) => i.food_key))));
}
function dishNames(plan: DayPlan, slot: MealSlot): string {
  return plan.meals.filter((m) => m.slot === slot).flatMap((m) => m.dishes.map((d) => d.name.toLowerCase())).join(" ");
}

/** Prep for a plan: the plan's own list when it has one, otherwise soaking and batter derived from ingredients. */
export function prepTasks(plan: DayPlan, when: PrepTask["when"]): string[] {
  if (plan.prep_ahead?.length) {
    return plan.prep_ahead.filter((p) => p.when === when).map((p) => p.task.trim().replace(/\.$/, "")).filter(Boolean);
  }
  if (when !== "night_before") return [];
  const out: string[] = [];
  for (const m of plan.meals) {
    const keys = new Set(ingredientKeys(plan, m.slot));
    const meal = SLOT_WORD[m.slot];
    const soak = [...new Set([...keys].filter((k) => SOAK_OVERNIGHT[k]).map((k) => SOAK_OVERNIGHT[k]))];
    if (soak.length) out.push(`soak the ${soak.join(" and ")} for ${meal}`);
    const names = dishNames(plan, m.slot);
    if ([...keys].some((k) => BATTER.has(k)) || /\b(idli|dosa|uttapam|vada|pesarattu)\b/.test(names)) {
      if (keys.has("moong_whole") || /pesarattu/.test(names)) continue; // pesarattu batter is ground fresh from the soaked gram
      out.push(`check the idli or dosa batter is ready for ${meal}`);
    }
  }
  return [...new Set(out)];
}

/** Reminder kinds read out by default, and kinds that are personal and never read out. */
const SPEAK_BY_DEFAULT = new Set(["grocery", "meal_prep"]);
const NEVER_SPOKEN = new Set(["medication", "weigh_in", "sleep", "checkup"]);
/** Can this kind ever be read out on the shared Echo? */
export const reminderCanSpeak = (kind: string, medicationId?: string | null) => !NEVER_SPOKEN.has(kind) && !medicationId;
/** Is this reminder read out in the morning update? (`announce` null = the default for its kind.) */
export function reminderSpoken(r: { kind: string; announce?: boolean | null; medication_id?: string | null }): boolean {
  return reminderCanSpeak(r.kind, r.medication_id) && (r.announce ?? SPEAK_BY_DEFAULT.has(r.kind));
}

/** Does a reminder fire on this weekday? Medication and other personal kinds are filtered out by the caller. */
export function remindersOn(rows: { title: string; schedule: ReminderSchedule }[], date: string, weekday: number): SharedReminder[] {
  const out: SharedReminder[] = [];
  for (const r of rows) {
    const s = r.schedule;
    if (s.date && s.date !== date) continue;
    if (!s.date && s.days?.length && !s.days.includes(weekday)) continue;
    for (const t of s.times ?? []) if (/^\d{2}:\d{2}$/.test(t)) out.push({ title: r.title, time: t });
  }
  return out.sort((a, b) => a.time.localeCompare(b.time));
}

function spokenTime(t: string): string {
  const m = minutesOfDay(t);
  const h = Math.floor(m / 60), mm = m % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${mm ? `:${String(mm).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}

function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Keeps only phrases that are safe for a shared speaker. */
function safe(items: string[]): string[] {
  return items.map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => s && speakerSafe(s).ok);
}

function mealsSentence(p: PlanForBriefing): string | null {
  const parts = safe(SPOKEN_SLOTS.flatMap((slot) => p.plan.meals.filter((m) => m.slot === slot).map((m) => `${SLOT_WORD[slot]} is ${m.title}`)));
  if (!parts.length) return null;
  return `${p.who ? `For ${p.who}, ` : ""}${list(parts)}.`.replace(/^./, (c) => c.toUpperCase());
}

export interface BriefingInput {
  kind: BriefingKind;
  plans: PlanForBriefing[];
  reminders: SharedReminder[];
  /** True when tomorrow's plan is still being made (evening only). */
  planPending?: boolean;
}

/** The words Alexa says. Always speaker-safe and at most BRIEFING_MAX characters. */
export function buildBriefing(x: BriefingInput): string {
  const s: string[] = [];
  if (x.kind === "morning") {
    s.push("Good morning! Here's today in Ojas.");
    if (!x.plans.length) s.push("There's no meal plan for today yet. You can make one in the app.");
    for (const p of x.plans) { const m = mealsSentence(p); if (m) s.push(m); }
    const prep = safe([...new Set(x.plans.flatMap((p) => prepTasks(p.plan, "morning")))]);
    if (prep.length) s.push(`Before you start: ${list(prep)}.`);
    const rem = safe(x.reminders.map((r) => `${r.title.replace(/\.$/, "")} at ${spokenTime(r.time)}`));
    if (rem.length) s.push(`Reminders: ${list(rem.slice(0, 4))}.`);
    s.push("Have a good day!");
  } else {
    s.push("Good evening! Here's tomorrow in Ojas.");
    if (!x.plans.length) {
      s.push(x.planPending ? "Tomorrow's meal plan is still being made. You'll find it in the app shortly." : "There's no meal plan for tomorrow yet. You can make one in the app.");
    }
    for (const p of x.plans) { const m = mealsSentence(p); if (m) s.push(m); }
    const tonight = safe([...new Set(x.plans.flatMap((p) => prepTasks(p.plan, "night_before")))]);
    s.push(tonight.length ? `Before bed: ${list(tonight)}.` : x.plans.length ? "Nothing needs soaking tonight." : "");
    s.push("Good night!");
  }
  const text = s.filter(Boolean).join(" ");
  if (text.length <= BRIEFING_MAX) return text;
  // Too long for a comfortable listen: keep whole sentences and point to the app.
  const more = " More in the Ojas app.";
  const cut = text.lastIndexOf(". ", BRIEFING_MAX - more.length);
  return (cut > 0 ? text.slice(0, cut + 1) : text.slice(0, BRIEFING_MAX - more.length)) + more;
}

/**
 * Is a daily update due? True from its time for `windowMin` minutes, so a late or missed scheduler
 * tick still delivers it, but a hub that was off all morning doesn't speak stale news hours later.
 */
export function briefingDue(localNow: string, at: string, windowMin = 15): boolean {
  const now = minutesOfDay(localNow), start = minutesOfDay(at);
  const diff = (now - start + 1440) % 1440;
  return diff < windowMin;
}

/** One key per hub, kind and local date: the database refuses a second copy, so it plays once. */
export function briefingKey(kind: BriefingKind, localDate: string): string {
  return `brief:${kind}:${localDate}`;
}
