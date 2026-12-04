// Answers from saved data (meals, cooking steps, prep, groceries, reminders) and simple kitchen commands
// ("add eggs to my list", "I already have rice"). No AI call: these work when the AI is busy or down.
// The matching and wording live in core/dataAnswers.ts and core/grocery.ts (unit-tested).
import { cookAnswer, matchDataQuestion, mealAnswer, prepAnswer, remindersAnswer, shoppingAnswer } from "./core/dataAnswers.ts";
import type { DataIntent, Day } from "./core/dataAnswers.ts";
import { remindersOn } from "./core/briefing.ts";
import { FOODS } from "./core/foods-data.ts";
import { alternativeCandidates, formatQty, resolveFood, substituteAmount } from "./core/grocery.ts";
import type { FoodLike } from "./core/nutrition.ts";
import type { ReminderSchedule } from "./core/reminders.ts";
import { localDate, localTime, weekdayOf, addDays } from "./core/time.ts";
import { addToList, groceryList, markAtHome, mealIngredients } from "./grocery.ts";
import { foodRulesForPeople, loadFoods } from "./health.ts";
import { restricts } from "./core/foodRules.ts";
import { currentPlan } from "./plans.ts";
import type { Admin } from "./supabase.ts";

async function planPending(a: Admin, userId: string, date: string): Promise<boolean> {
  const { count } = await a.from("agent_tasks").select("id", { count: "exact", head: true }).eq("kind", "daily_plan").eq("target_date", date)
    .in("status", ["queued", "running"]).eq("user_id", userId);
  return (count ?? 0) > 0;
}

/** The person's own reminders on a day (their own phone/chat, so all kinds are listed). */
async function remindersFor(a: Admin, userId: string, date: string) {
  const { data } = await a.from("reminders").select("title, schedule").eq("user_id", userId).eq("enabled", true);
  return remindersOn((data ?? []) as { title: string; schedule: ReminderSchedule }[], date, weekdayOf(date));
}

const short = (name: string) => name.split(/[,(]/)[0].trim();

/** Safe stand-ins for an ingredient: they must suit every household member's diet, allergies and health food rules. */
async function swapAnswer(a: Admin, userId: string, food: string, today: string): Promise<string> {
  const [foods, { data: hm }] = await Promise.all([
    loadFoods(a, [userId]),
    a.from("household_members").select("household_id").eq("user_id", userId).maybeSingle(),
  ]);
  const ids = hm
    ? ((await a.from("household_members").select("user_id").eq("household_id", hm.household_id)).data ?? []).map((m) => m.user_id)
    : [userId];
  const { data: people } = await a.from("profiles").select("diet_type, allergies").in("id", ids);
  const cat = [...foods.values()].map((f) => {
    const ref = FOODS.find((x) => x.key === f.key);
    return { ...f, aliases: ref?.aliases ?? [], kind: ref?.kind ?? "ingredient" };
  });
  const from = resolveFood(food, cat);
  if (!from) return `I couldn't find "${food}" in the food list. Open Grocery and tap the ingredient to see alternatives.`;
  // Health rules filter silently: this answer may be spoken aloud, so it never says why.
  const rules = [...(await foodRulesForPeople(a, ids, today)).values()].flat();
  const alts = alternativeCandidates(from, cat, {
    diets: (people ?? []).map((p) => p.diet_type), allergies: (people ?? []).flatMap((p) => (p.allergies ?? []) as string[]), limit: 14,
  }).filter((f) => !restricts(f.key, rules)).slice(0, 4);
  if (!alts.length) return `I couldn't find a stand-in for ${short(from.name)} that suits everyone at your table.`;
  const per = from.unit === "pc" ? 1 : 100;
  return `Instead of ${formatQty(per, from)} ${short(from.name).toLowerCase()}, these suit everyone at your table:\n${
    alts.map((f) => `- ${short(f.name)}: about ${formatQty(substituteAmount(from, f, per), f)}`).join("\n")
  }\nTo swap it in your meal plan and grocery list, open Grocery, tap ${short(from.name)} and choose Alternatives.`;
}

export async function answerIntent(a: Admin, userId: string, intent: DataIntent, tz: string, now = new Date(), source: "assistant" | "alexa" = "assistant"): Promise<string> {
  const today = localDate(now, tz);
  const dateOf = (d: Day) => (d === "today" ? today : addDays(today, 1));
  switch (intent.kind) {
    case "grocery":
      return shoppingAnswer(await groceryList(a, userId, today, intent.when), intent.when);
    case "grocery_add": {
      const added = await addToList(a, userId, intent.items, source);
      return added.length ? `Added to your grocery list: ${added.join(", ")}.` : "I couldn't tell what to add. Try: add eggs to my grocery list.";
    }
    case "pantry_have": {
      const { done, unknown } = await markAtHome(a, userId, intent.items, source);
      const parts: string[] = [];
      if (done.length) parts.push(`Got it. ${done.join(", ")} ${done.length === 1 ? "is" : "are"} marked as at home, so your shopping list won't ask for ${done.length === 1 ? "it" : "them"}.`);
      if (unknown.length) parts.push(`I couldn't find ${unknown.join(", ")} in the food list. You can add ${unknown.length === 1 ? "it" : "them"} in Kitchen.`);
      return parts.join(" ") || "I couldn't tell what you have. Try: I already have rice at home.";
    }
    case "ingredients": {
      const [row, foods] = await Promise.all([currentPlan(a, userId, dateOf(intent.day)), loadFoods(a, [userId])]);
      return mealIngredients(row?.content ?? null, intent.slot, foods as Map<string, FoodLike>) ?? `There's no ${intent.slot.replace("_", " ")} in ${intent.day}'s plan.`;
    }
    case "swap":
      return swapAnswer(a, userId, intent.food, today);
    case "reminders":
      return remindersAnswer(await remindersFor(a, userId, dateOf(intent.day)), intent.day, intent.day === "today" ? localTime(now, tz) : null);
    default: {
      const date = dateOf(intent.day);
      const row = await currentPlan(a, userId, date);
      const pending = !row && (await planPending(a, userId, date));
      const plan = row?.content ?? null;
      if (intent.kind === "meal") return mealAnswer(plan, intent.day, intent.slot, pending);
      if (intent.kind === "cook") return cookAnswer(plan, intent.day, intent.slot, pending);
      return prepAnswer(plan, intent.day, pending);
    }
  }
}

/** Answer from saved data, or null when the question needs the AI. */
export async function answerFromData(a: Admin, userId: string, question: string, tz: string): Promise<{ text: string; intent: DataIntent } | null> {
  const intent = matchDataQuestion(question);
  if (!intent) return null;
  return { text: await answerIntent(a, userId, intent, tz), intent };
}

/** A short "here's what I know" when the AI can't answer: today's meals and the next reminder. */
export async function offlineSnapshot(a: Admin, userId: string, tz: string): Promise<string> {
  const now = new Date();
  const today = localDate(now, tz);
  const [row, rem] = await Promise.all([currentPlan(a, userId, today), remindersFor(a, userId, today)]);
  const t = localTime(now, tz).slice(0, 5);
  const nextMeal = row?.content.meals.slice().sort((x, y) => x.time.localeCompare(y.time)).find((m) => m.time >= t);
  const nextRem = rem.find((r) => r.time >= t);
  const lines: string[] = [];
  if (nextMeal) lines.push(`Next meal: ${nextMeal.title} at ${nextMeal.time}.`);
  if (nextRem) lines.push(`Next reminder: ${nextRem.title} at ${nextRem.time}.`);
  return lines.join(" ");
}
