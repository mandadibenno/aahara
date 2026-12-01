// Turning a planned meal into a food log in one tap, and reading portions.
import { FOOD_INDEX } from "@core/foods-data.ts";
import { formatAmount, nutrientsFor, roundNutrients, addNutrients, zeroNutrients } from "@core/nutrition.ts";
import type { FoodLike, Nutrients } from "@core/nutrition.ts";
import type { PlanMeal, PlanPortion } from "@core/planner.ts";
import { supabase } from "./supabase.ts";
import type { LoggedItem } from "./types.ts";

let customCache: Map<string, FoodLike> | null = null;

/** Reference foods plus any custom foods used in a plan. */
export async function foodsFor(keys: string[]): Promise<Map<string, FoodLike>> {
  const map = new Map<string, FoodLike>(FOOD_INDEX);
  const missing = keys.filter((k) => !map.has(k) && !customCache?.has(k));
  if (missing.length) {
    const { data } = await supabase.from("foods").select("*").in("key", missing);
    customCache ??= new Map();
    for (const f of data ?? []) {
      customCache.set(f.key, { ...f, protein_g: Number(f.protein_g), carbs_g: Number(f.carbs_g), fat_g: Number(f.fat_g), fibre_g: Number(f.fibre_g) });
    }
  }
  for (const [k, v] of customCache ?? []) map.set(k, v);
  return map;
}

export function portionFor(meal: PlanMeal, memberId: string): { dish: string; portion: PlanPortion }[] {
  return meal.dishes.flatMap((d) => d.portions.filter((p) => p.member_id === memberId).map((portion) => ({ dish: d.name, portion })));
}

export function portionItems(p: PlanPortion, foods: Map<string, FoodLike>): LoggedItem[] {
  return p.ingredients.map((i) => {
    const f = foods.get(i.food_key);
    return {
      name: f?.name ?? i.food_key,
      food_key: i.food_key,
      amount: i.amount,
      unit: f?.unit ?? "g",
      source: "plan" as const,
      nutrients: f ? roundNutrients(nutrientsFor(f, i.amount)) : zeroNutrients(),
    };
  });
}

export function describeIngredients(p: PlanPortion, foods: Map<string, FoodLike>): string {
  return p.ingredients.map((i) => {
    const f = foods.get(i.food_key);
    return f ? `${f.unit === "pc" ? "" : `${f.name.split(",")[0].split("(")[0].trim().toLowerCase()} `}${formatAmount(f, i.amount)}` : i.food_key;
  }).join(" · ");
}

export function mealNutrients(meal: PlanMeal, memberId: string, foods: Map<string, FoodLike>): Nutrients {
  let n = zeroNutrients();
  for (const { portion } of portionFor(meal, memberId)) for (const i of portion.ingredients) {
    const f = foods.get(i.food_key);
    if (f) n = addNutrients(n, nutrientsFor(f, i.amount));
  }
  return roundNutrients(n);
}

export async function logPlannedMeal(userId: string, date: string, planId: string, meal: PlanMeal): Promise<void> {
  const parts = portionFor(meal, userId);
  const foods = await foodsFor(parts.flatMap((x) => x.portion.ingredients.map((i) => i.food_key)));
  const items = parts.flatMap((x) => portionItems(x.portion, foods));
  const total = items.reduce((acc, i) => addNutrients(acc, i.nutrients), zeroNutrients());
  const { error } = await supabase.from("food_logs").insert({
    user_id: userId,
    log_date: date,
    meal_slot: meal.slot,
    input_method: "plan",
    description: parts.map((x) => x.dish).join(", "),
    items,
    kcal: Math.round(total.kcal),
    protein_g: Math.round(total.protein_g * 10) / 10,
    carbs_g: Math.round(total.carbs_g * 10) / 10,
    fat_g: Math.round(total.fat_g * 10) / 10,
    fibre_g: Math.round(total.fibre_g * 10) / 10,
    provenance: "self_reported",
    plan_id: planId,
  });
  if (error) throw new Error(error.message);
}
