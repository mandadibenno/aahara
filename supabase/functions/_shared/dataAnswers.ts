// Answers from saved data (meals, cooking steps, prep, groceries, reminders). No AI call: these work
// when Gemini is busy or down. The matching and wording live in core/dataAnswers.ts (unit-tested).
import { cookAnswer, groceryAnswer, matchDataQuestion, mealAnswer, prepAnswer, remindersAnswer } from "./core/dataAnswers.ts";
import type { DataIntent, Day, GroceryLine } from "./core/dataAnswers.ts";
import { remindersOn } from "./core/briefing.ts";
import { FOOD_INDEX } from "./core/foods-data.ts";
import type { FoodLike } from "./core/nutrition.ts";
import { buyText, groceryTotals } from "./core/planner.ts";
import type { DayPlan } from "./core/planner.ts";
import type { ReminderSchedule } from "./core/reminders.ts";
import { addDays, localDate, localTime, weekdayOf } from "./core/time.ts";
import { currentPlan } from "./plans.ts";
import type { Admin } from "./supabase.ts";

async function planPending(a: Admin, userId: string, date: string): Promise<boolean> {
  const { count } = await a.from("agent_tasks").select("id", { count: "exact", head: true }).eq("kind", "daily_plan").eq("target_date", date)
    .in("status", ["queued", "running"]).eq("user_id", userId);
  return (count ?? 0) > 0;
}

/** The grocery list for the next 7 days of plans: the saved list (with ticks) if there is one, else built from the plans. */
async function groceryLines(a: Admin, userId: string, today: string): Promise<{ items: GroceryLine[] | null; range: string }> {
  const from = addDays(today, 1), to = addDays(from, 6);
  const [{ data: saved }, { data: plans }] = await Promise.all([
    a.from("grocery_lists").select("items, start_date, end_date").contains("member_ids", [userId]).lte("start_date", from).gte("end_date", from)
      .order("updated_at", { ascending: false }).limit(1).maybeSingle(),
    a.from("meal_plans").select("plan_date, content, created_at").contains("member_ids", [userId]).gte("plan_date", from).lte("plan_date", to).eq("status", "ready")
      .order("created_at", { ascending: false }),
  ]);
  const savedItems = (saved?.items ?? []) as GroceryLine[];
  if (savedItems.length) return { items: savedItems, range: `${saved!.start_date} to ${saved!.end_date}` };
  // Newest plan per day only.
  const byDay = new Map<string, DayPlan>();
  for (const p of plans ?? []) if (!byDay.has(p.plan_date)) byDay.set(p.plan_date, p.content as DayPlan);
  if (!byDay.size) return { items: null, range: "" };
  const keys = [...new Set([...byDay.values()].flatMap((p) => p.meals.flatMap((m) => m.dishes.flatMap((d) => d.portions.flatMap((x) => x.ingredients.map((i) => i.food_key))))))];
  const foods = new Map<string, FoodLike>(FOOD_INDEX as Map<string, FoodLike>);
  const missing = keys.filter((k) => !foods.has(k));
  if (missing.length) for (const f of (await a.from("foods").select("*").in("key", missing)).data ?? []) foods.set(f.key, f as FoodLike);
  const items = groceryTotals([...byDay.values()], foods).flatMap(({ food_key, amount }) => {
    const f = foods.get(food_key);
    return f ? [{ name: f.name, buy: buyText(f, amount) }] : [];
  });
  const days = [...byDay.keys()].sort();
  return { items, range: days.length === 1 ? days[0] : `${days[0]} to ${days[days.length - 1]} (${days.length} days planned)` };
}

/** The person's own reminders on a day (their own phone/chat, so all kinds are listed). */
async function remindersFor(a: Admin, userId: string, date: string) {
  const { data } = await a.from("reminders").select("title, schedule").eq("user_id", userId).eq("enabled", true);
  return remindersOn((data ?? []) as { title: string; schedule: ReminderSchedule }[], date, weekdayOf(date));
}

export async function answerIntent(a: Admin, userId: string, intent: DataIntent, tz: string, now = new Date()): Promise<string> {
  const today = localDate(now, tz);
  const dateOf = (d: Day) => (d === "today" ? today : addDays(today, 1));
  switch (intent.kind) {
    case "grocery": {
      const { items, range } = await groceryLines(a, userId, today);
      return groceryAnswer(items, range);
    }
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
