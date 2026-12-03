// Questions Ojas answers straight from saved data: meals, cooking steps, prep, groceries and
// reminders. No AI, so these keep working when Gemini is busy or down, and answer in well under a second.
// Anything that asks for advice or judgement ("is it healthy", "what should I eat instead") is left to the AI.
import type { DayPlan, MealSlot } from "./planner.ts";
import { prepTasks } from "./briefing.ts";
import { minutesOfDay } from "./time.ts";

export type Day = "today" | "tomorrow";
export type DataIntent =
  | { kind: "meal"; day: Day; slot: MealSlot | null }
  | { kind: "cook"; day: Day; slot: MealSlot | null }
  | { kind: "prep"; day: Day }
  | { kind: "grocery" }
  | { kind: "reminders"; day: Day };

const SLOTS: [RegExp, MealSlot][] = [
  [/\bbreakfast\b/, "breakfast"], [/\blunch\b/, "lunch"], [/\bdinner|supper\b/, "dinner"],
  [/\b(evening snack|snack)\b/, "evening"], [/\bmorning tea|early tea\b/, "early"], [/\bbed ?time\b/, "bedtime"],
];
const SLOT_WORD: Record<MealSlot, string> = {
  early: "early tea", breakfast: "breakfast", mid_morning: "mid-morning snack", lunch: "lunch", evening: "evening snack", dinner: "dinner", bedtime: "bedtime",
};
// Asking for advice, judgement or a change: that needs the AI, not a lookup.
const ADVICE = /\b(why|healthy|healthier|good for|bad for|instead|replace|swap|change|substitute|suggest|recommend|calorie|calories|kcal|protein|carb|carbs|sugar|diabet\w*|allerg\w*|can i|is it|okay to|ok to|better|compare|versus|vs|alternative|skip|lose weight|gain)\b/;

/** Is this a question about saved meals, prep, groceries or reminders? Null = leave it to the AI. */
export function matchDataQuestion(question: string): DataIntent | null {
  const s = ` ${question.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim()} `;
  if (s.length > 160) return null; // long messages are conversations, not lookups
  const day: Day = /\btomorrow\b/.test(s) ? "tomorrow" : "today";
  const slot = SLOTS.find(([re]) => re.test(s))?.[1] ?? null;
  const asks = /\b(what|what's|whats|which|when|tell|show|list|read|give|any|do i|do we|have i|have we)\b|^ (today's|tomorrow's|my|our) /.test(s) || /\?\s*$/.test(s);

  // "What should I soak tonight?" is a lookup even though it says "should".
  if (/\b(soak|soaking|prep ahead|prepare ahead|get ready|night before|before bed|marinate|ferment|batter)\b/.test(s) && !/\bwhy\b/.test(s)) {
    return { kind: "prep", day: /\b(tonight|before bed|night before)\b/.test(s) ? "tomorrow" : day };
  }
  if (ADVICE.test(s)) return null;
  if (/\b(grocer(y|ies)|shopping list|shopping|to buy|need to buy|should (i|we) buy|what to buy)\b/.test(s)) return { kind: "grocery" };
  if (/\b(remind me|set (a|an) reminder|add (a|an) reminder|create (a|an) reminder)\b/.test(s)) return null; // an action, not a question
  if (/\breminders?\b/.test(s)) return { kind: "reminders", day };
  if (/\b(how (do|to|should|can) (i|we) (cook|make|prepare)|recipe|cooking steps|steps|method|how is it made)\b/.test(s)) return { kind: "cook", day, slot };
  if (asks && (slot || /\b(menu|meal plan|plan|meals|eat|eating|food|cooking)\b/.test(s))) return { kind: "meal", day, slot };
  return null;
}

function clock(t: string): string {
  const m = minutesOfDay(t);
  const h = Math.floor(m / 60), mm = m % 60;
  return `${h % 12 === 0 ? 12 : h % 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}
const dayWord = (d: Day) => (d === "today" ? "today" : "tomorrow");
const noPlan = (d: Day, pending: boolean) =>
  pending ? `${d === "today" ? "Today's" : "Tomorrow's"} plan is being made right now. Ask again in a minute or two.`
    : d === "today" ? "There's no meal plan for today yet. You can make one in Plan." : "Tomorrow's plan isn't ready yet. It's made automatically in the evening, or you can make it now in Plan.";

/** The meal (or whole day) from a saved plan. */
export function mealAnswer(plan: DayPlan | null, day: Day, slot: MealSlot | null, pending = false): string {
  if (!plan?.meals.length) return noPlan(day, pending);
  if (slot) {
    const meals = plan.meals.filter((m) => m.slot === slot);
    if (!meals.length) return `There's no ${SLOT_WORD[slot]} in ${dayWord(day)}'s plan.`;
    return meals.map((m) => `${day === "today" ? "Today's" : "Tomorrow's"} ${SLOT_WORD[slot]} (${clock(m.time)}): ${m.title}.${m.dishes.length > 1 ? ` Dishes: ${m.dishes.map((d) => d.name).join(", ")}.` : ""}`).join("\n")
      + "\nEach person's portion is on the Plan page.";
  }
  const lines = plan.meals.slice().sort((a, b) => a.time.localeCompare(b.time)).map((m) => `- ${clock(m.time)} ${SLOT_WORD[m.slot]}: ${m.title}`);
  return `${day === "today" ? "Today's" : "Tomorrow's"} plan:\n${lines.join("\n")}`;
}

/** Cooking steps for a meal (the named one, or every main meal). */
export function cookAnswer(plan: DayPlan | null, day: Day, slot: MealSlot | null, pending = false): string {
  if (!plan?.meals.length) return noPlan(day, pending);
  const meals = plan.meals.filter((m) => (slot ? m.slot === slot : ["breakfast", "lunch", "dinner"].includes(m.slot)));
  if (!meals.length) return `There's no ${slot ? SLOT_WORD[slot] : "main meal"} in ${dayWord(day)}'s plan.`;
  const parts: string[] = [];
  for (const m of meals) for (const d of m.dishes) {
    if (d.steps?.length) parts.push(`${d.name} (${SLOT_WORD[m.slot]}):\n${d.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`);
  }
  if (!parts.length) return `${meals.map((m) => m.title).join(", ")}: this plan has no cooking steps saved (simple items like tea, fruit and nuts don't need any).`;
  return parts.join("\n\n");
}

/** What to soak or get ready: the evening before (for tomorrow) or this morning (for today). */
export function prepAnswer(plan: DayPlan | null, day: Day, pending = false): string {
  if (!plan?.meals.length) return noPlan(day, pending);
  const tasks = prepTasks(plan, day === "tomorrow" ? "night_before" : "morning");
  if (!tasks.length) return day === "tomorrow" ? "Nothing needs soaking or preparing tonight for tomorrow's meals." : "Nothing needs preparing ahead for today's meals.";
  return `${day === "tomorrow" ? "Tonight, for tomorrow" : "This morning"}:\n${tasks.map((t) => `- ${t}`).join("\n")}`;
}

export interface GroceryLine { name: string; buy: string; checked?: boolean }
export function groceryAnswer(items: GroceryLine[] | null, range: string): string {
  if (!items) return "There are no meal plans for the coming days yet, so there's no grocery list. Make plans in Plan, then open Grocery.";
  const left = items.filter((i) => !i.checked);
  if (!left.length) return `Everything on the grocery list for ${range} is ticked off.`;
  const shown = left.slice(0, 25).map((i) => `- ${i.name}: ${i.buy}`);
  return `Grocery list for ${range} (${left.length} item${left.length === 1 ? "" : "s"} left):\n${shown.join("\n")}${left.length > 25 ? `\n…and ${left.length - 25} more in Grocery.` : ""}`;
}

export function remindersAnswer(list: { title: string; time: string }[], day: Day, nowLocal: string | null): string {
  if (!list.length) return `No reminders ${dayWord(day)}.`;
  const upcoming = nowLocal ? list.filter((r) => r.time >= nowLocal.slice(0, 5)) : list;
  const show = day === "today" && upcoming.length ? upcoming : list;
  const head = day === "today" ? (upcoming.length ? `Reminders still to come today (${upcoming.length}):` : "All of today's reminders have passed. Today's list was:") : `Reminders tomorrow (${list.length}):`;
  return `${head}\n${show.map((r) => `- ${clock(r.time)} ${r.title}`).join("\n")}`;
}
