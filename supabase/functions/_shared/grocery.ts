// Server side of the smart grocery list: loads plans, kitchen stock and list choices for a person's
// household and works the list out with core/grocery.ts (the same code the app runs).
// Used by the evening reminder, the assistant and Alexa.
import { buildList, formatQty, resolveFood, sectionFor, toBase } from "./core/grocery.ts";
import type { GroceryList, ItemRow, PantryEntry, PlannedDay, SpokenItem } from "./core/grocery.ts";
import type { FoodLike } from "./core/nutrition.ts";
import type { DayPlan, MealSlot } from "./core/planner.ts";
import { FOODS } from "./core/foods-data.ts";
import { addDays } from "./core/time.ts";
import { loadFoods } from "./health.ts";
import type { Admin } from "./supabase.ts";

export async function kitchenScope(a: Admin, userId: string): Promise<string> {
  const { data, error } = await a.rpc("kitchen_scope", { p_user: userId });
  if (error || !data) throw error ?? new Error("No kitchen scope.");
  return data as string;
}

/** The newest ready plan per day for this person, from `from` to `to`, plus the meals already confirmed as cooked. */
async function plannedDays(a: Admin, userId: string, scope: string, from: string, to: string): Promise<PlannedDay[]> {
  const [{ data: plans }, { data: used }] = await Promise.all([
    a.from("meal_plans").select("plan_date, content, created_at").contains("member_ids", [userId]).eq("status", "ready")
      .gte("plan_date", from).lte("plan_date", to).order("created_at", { ascending: false }),
    a.from("kitchen_events").select("plan_date, slot").eq("scope_id", scope).eq("kind", "usage").gte("plan_date", from).lte("plan_date", to),
  ]);
  const byDay = new Map<string, DayPlan>();
  for (const p of plans ?? []) if (!byDay.has(p.plan_date)) byDay.set(p.plan_date, p.content as DayPlan);
  return [...byDay.entries()].map(([date, plan]) => ({
    date, plan, usedSlots: (used ?? []).filter((u) => u.plan_date === date).map((u) => u.slot as MealSlot),
  }));
}

export interface KitchenData { scope: string; days: PlannedDay[]; pantry: PantryEntry[]; rows: ItemRow[]; foods: Map<string, FoodLike> }

export async function loadKitchen(a: Admin, userId: string, today: string, to: string): Promise<KitchenData> {
  const scope = await kitchenScope(a, userId);
  const [days, pantry, rows, foods] = await Promise.all([
    plannedDays(a, userId, scope, today, to),
    a.from("pantry_items").select("food_key, name, quantity, expires_on, price_per_unit").eq("scope_id", scope),
    a.from("grocery_items").select("*").eq("scope_id", scope),
    loadFoods(a, [userId]),
  ]);
  return {
    scope, days, foods: foods as Map<string, FoodLike>,
    pantry: (pantry.data ?? []).map((p) => ({ ...p, quantity: p.quantity == null ? null : Number(p.quantity), price_per_unit: p.price_per_unit == null ? null : Number(p.price_per_unit) })),
    rows: (rows.data ?? []).map((r) => ({ ...r, quantity: r.quantity == null ? null : Number(r.quantity), qty_override: r.qty_override == null ? null : Number(r.qty_override) })) as ItemRow[],
  };
}

export type ListRange = "today" | "tomorrow" | "week";
export function rangeDates(range: ListRange, today: string): { from: string; to: string } {
  if (range === "today") return { from: today, to: today };
  if (range === "tomorrow") return { from: addDays(today, 1), to: addDays(today, 1) };
  return { from: today, to: addDays(today, 6) };
}

export async function groceryList(a: Admin, userId: string, today: string, range: ListRange): Promise<GroceryList> {
  const { from, to } = rangeDates(range, today);
  const k = await loadKitchen(a, userId, today, to);
  return buildList({ from, to, today, ...k });
}

/** "Tomatoes 300 g, toor dal 250 g, …" for chat and voice. */
export function listSentence(l: GroceryList, max = 12): string {
  const open = l.lines.filter((x) => x.status !== "in_cart");
  const parts = open.slice(0, max).map((x) => `${x.name.split(/[,(]/)[0].trim().toLowerCase()}${x.buy_label ? ` ${x.buy_label}` : ""}`);
  return parts.join(", ") + (open.length > max ? `, and ${open.length - max} more in the app` : "");
}

const catalogue = (foods: Map<string, FoodLike>) => [...foods.values()].map((f) => ({ ...f, aliases: (FOODS.find((x) => x.key === f.key)?.aliases ?? []), kind: FOODS.find((x) => x.key === f.key)?.kind ?? "ingredient" }));

/** Adds things to the list ("add eggs"). Adding something already added increases it rather than repeating it. */
export async function addToList(a: Admin, userId: string, items: SpokenItem[], source: "assistant" | "alexa"): Promise<string[]> {
  const scope = await kitchenScope(a, userId);
  const foods = await loadFoods(a, [userId]) as Map<string, FoodLike>;
  const cat = catalogue(foods);
  const added: string[] = [];
  for (const it of items.slice(0, 10)) {
    const f = resolveFood(it.name, cat);
    const qty = it.qty != null ? toBase(it.qty, it.unit ?? "pc", f ?? null) : null;
    const name = f?.name ?? it.name.replace(/\b\w/g, (c) => c.toUpperCase());
    const q = a.from("grocery_items").select("id, quantity").eq("scope_id", scope).eq("origin", "manual");
    const { data: existing } = f ? await q.eq("food_key", f.key).maybeSingle() : await q.is("food_key", null).ilike("name", name).maybeSingle();
    if (existing) {
      await a.from("grocery_items").update({
        quantity: qty != null ? Number(existing.quantity ?? 0) + qty : existing.quantity, status: "open", hold_until: null,
      }).eq("id", existing.id);
    } else {
      await a.from("grocery_items").insert({
        scope_id: scope, origin: "manual", food_key: f?.key ?? null, name, section: sectionFor(f, it.name), quantity: qty,
        unit: f?.unit ?? (it.unit === "ml" || it.unit === "l" ? "ml" : it.unit === "pc" || !it.unit ? "pc" : "g"), source, created_by: userId,
      });
    }
    added.push(qty != null && f ? `${f.name.split(/[,(]/)[0].trim()} (${formatQty(qty, f)})` : name.split(/[,(]/)[0].trim());
  }
  return added;
}

/** "I already have rice at home": records it as available (with the amount, if said), so the list stops asking for it. */
export async function markAtHome(a: Admin, userId: string, items: SpokenItem[], source: "assistant" | "alexa"): Promise<{ done: string[]; unknown: string[] }> {
  const scope = await kitchenScope(a, userId);
  const foods = await loadFoods(a, [userId]) as Map<string, FoodLike>;
  const cat = catalogue(foods);
  const done: string[] = [], unknown: string[] = [];
  for (const it of items.slice(0, 10)) {
    const f = resolveFood(it.name, cat);
    if (!f) { unknown.push(it.name); continue; }
    const qty = it.qty != null ? toBase(it.qty, it.unit ?? "pc", f) : null;
    await a.from("pantry_items").upsert({
      scope_id: scope, food_key: f.key, name: f.name, unit: f.unit, quantity: qty, source, updated_by: userId,
    }, { onConflict: "scope_id,food_key" });
    done.push(f.name.split(/[,(]/)[0].trim());
  }
  return { done, unknown };
}

/** The ingredients of one meal today (all portions), for "what do I need for dinner?". */
export function mealIngredients(plan: DayPlan | null, slot: MealSlot, foods: Map<string, FoodLike>): string | null {
  const meal = plan?.meals.find((m) => m.slot === slot);
  if (!meal) return null;
  const acc = new Map<string, number>();
  for (const d of meal.dishes) for (const p of d.portions) for (const i of p.ingredients) acc.set(i.food_key, (acc.get(i.food_key) ?? 0) + i.amount);
  const parts = [...acc.entries()].map(([k, amt]) => {
    const f = foods.get(k);
    return f ? `${f.name.split(/[,(]/)[0].trim().toLowerCase()} ${formatQty(amt, f)}` : null;
  }).filter(Boolean);
  return `${meal.title}: ${parts.join(", ")}.`;
}
