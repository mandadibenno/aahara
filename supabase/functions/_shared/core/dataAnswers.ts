// Questions Ojas answers straight from saved data: meals, cooking steps, prep, groceries and
// reminders. No AI, so these keep working when Gemini is busy or down, and answer in well under a second.
// Anything that asks for advice or judgement ("is it healthy", "what should I eat instead") is left to the AI.
import type { DayPlan, MealSlot } from "./planner.ts";
import { prepTasks } from "./briefing.ts";
import { minutesOfDay } from "./time.ts";
import { parseGroceryCommand } from "./grocery.ts";
import type { GroceryList, SpokenItem } from "./grocery.ts";

export type Day = "today" | "tomorrow";
export type DataIntent =
  | { kind: "meal"; day: Day; slot: MealSlot | null }
  | { kind: "cook"; day: Day; slot: MealSlot | null }
  | { kind: "prep"; day: Day }
  | { kind: "grocery"; when: "today" | "tomorrow" | "week" }
  | { kind: "ingredients"; day: Day; slot: MealSlot }
  | { kind: "grocery_add"; items: SpokenItem[] }
  | { kind: "pantry_have"; items: SpokenItem[] }
  | { kind: "swap"; food: string }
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

  // Kitchen commands ("add eggs to my list", "I already have rice at home") are carried out straight away.
  const command = parseGroceryCommand(question);
  if (command) return command.kind === "add" ? { kind: "grocery_add", items: command.items } : { kind: "pantry_have", items: command.items };
  // "Replace paneer with another protein": safe stand-ins from the food table. Whole meals are left to the AI.
  const swap = s.match(/\b(?:replace|swap|substitute|alternatives? (?:to|for)) (?:the |my |our )?([a-z ]{3,30}?)(?: (?:with|for|by)\b.*)?\s*\??\s*$/);
  if (swap && !/\b(meal|lunch|dinner|breakfast|snack|plan|menu|day|it|this|that|something)\b/.test(swap[1])) return { kind: "swap", food: swap[1].trim() };
  // "What ingredients do I need for dinner?" / "for tomorrow's meals?"
  if (asks && /\b(ingredients?|need (for|to (make|cook)))\b/.test(s)) {
    if (slot) return { kind: "ingredients", day: /\btonight\b/.test(s) ? "today" : day, slot };
    if (/\b(tomorrow|today|tonight|meals?)\b/.test(s)) return { kind: "grocery", when: day === "tomorrow" || !/\b(today|tonight)\b/.test(s) ? "tomorrow" : "today" };
  }

  // "What should I soak tonight?" is a lookup even though it says "should".
  if (/\b(soak|soaking|prep ahead|prepare ahead|get ready|night before|before bed|marinate|ferment|batter)\b/.test(s) && !/\bwhy\b/.test(s)) {
    return { kind: "prep", day: /\b(tonight|before bed|night before)\b/.test(s) ? "tomorrow" : day };
  }
  if (ADVICE.test(s)) return null;
  if (/\b(grocer(y|ies)|shopping list|shopping|to buy|need to buy|should (i|we) buy|what to buy)\b/.test(s)) {
    // "What do I need to buy today?" is today's shop, which is for tomorrow's meals.
    const when = /\b(this week|week|weekly)\b/.test(s) ? "week" : /\b(today's meals|for today|tonight's)\b/.test(s) ? "today" : "tomorrow";
    return { kind: "grocery", when };
  }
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

const WHEN_WORD = { today: "today's meals", tomorrow: "tomorrow's meals", week: "the next 7 days" } as const;

/** The shopping list in words: what to buy, and what the kitchen already covers. */
export function shoppingAnswer(l: GroceryList, when: keyof typeof WHEN_WORD): string {
  const open = l.lines.filter((x) => x.status !== "in_cart" && x.status !== "unavailable");
  if (!l.days_planned.length && !l.lines.length) {
    return when === "tomorrow" ? "Tomorrow's meal plan isn't ready yet, so there's nothing to shop for. It's made automatically in the evening, or you can make it now in Plan." : `There's no meal plan for ${WHEN_WORD[when]} yet, so there's no grocery list.`;
  }
  const home = l.at_home.length ? `\nAlready at home: ${l.at_home.slice(0, 12).map((x) => x.name.split(/[,(]/)[0].trim()).join(", ")}${l.at_home.length > 12 ? ", and more" : ""}.` : "";
  if (!open.length) return `You have everything for ${WHEN_WORD[when]}.${l.in_cart ? ` ${l.in_cart} item${l.in_cart === 1 ? " is" : "s are"} in your cart.` : ""}${home}`;
  const rows = open.slice(0, 25).map((x) => `- ${x.name.split(/[,(]/)[0].trim()}${x.buy_label ? `: ${x.estimated ? "about " : ""}${x.buy_label}` : ""}`);
  return `For ${WHEN_WORD[when]} you need to buy ${open.length} item${open.length === 1 ? "" : "s"}:\n${rows.join("\n")}${open.length > 25 ? `\n…and ${open.length - 25} more in Grocery.` : ""}${home}`;
}

export function remindersAnswer(list: { title: string; time: string }[], day: Day, nowLocal: string | null): string {
  if (!list.length) return `No reminders ${dayWord(day)}.`;
  const upcoming = nowLocal ? list.filter((r) => r.time >= nowLocal.slice(0, 5)) : list;
  const show = day === "today" && upcoming.length ? upcoming : list;
  const head = day === "today" ? (upcoming.length ? `Reminders still to come today (${upcoming.length}):` : "All of today's reminders have passed. Today's list was:") : `Reminders tomorrow (${list.length}):`;
  return `${head}\n${show.map((r) => `- ${clock(r.time)} ${r.title}`).join("\n")}`;
}
