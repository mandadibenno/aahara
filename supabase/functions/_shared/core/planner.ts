// Meal-plan structure, nutrition totals and portion balancing.
//
// The AI chooses dishes and rough quantities; this module computes every
// number from the food table and then scales portions so each person's day
// lands on their own calorie and protein targets. A shared dish has one
// portion per person, so couples can cook once and serve two sizes.

import { addNutrients, nutrientsFor, zeroNutrients } from "./nutrition.ts";
import type { FoodLike, IngredientAmount, Nutrients } from "./nutrition.ts";

export const MEAL_SLOTS = ["early", "breakfast", "mid_morning", "lunch", "evening", "dinner", "bedtime"] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

export const SLOT_LABELS: Record<MealSlot, string> = {
  early: "Wake-up",
  breakfast: "Breakfast",
  mid_morning: "Mid-morning",
  lunch: "Lunch",
  evening: "Evening snack",
  dinner: "Dinner",
  bedtime: "Bedtime",
};

export interface PlanPortion {
  member_id: string;
  ingredients: IngredientAmount[];
  serving_hint?: string | null;
}

export interface PlanDish {
  name: string;
  notes?: string | null;
  /** Short cooking steps for the whole dish (plans made before 2026-12-03 have none). */
  steps?: string[];
  portions: PlanPortion[];
}

/** Work to do ahead: soak, ferment, thaw, marinate, chop. "night_before" is done the evening before the plan date. */
export interface PrepTask {
  when: "night_before" | "morning";
  task: string;
  for_slot?: MealSlot | null;
}

export interface PlanMeal {
  slot: MealSlot;
  time: string; // local HH:MM
  title: string;
  dishes: PlanDish[];
  swap?: string | null;
}

export interface DayPlan {
  rationale: string;
  meals: PlanMeal[];
  prep_ahead?: PrepTask[];
}

export interface MemberTarget {
  member_id: string;
  kcal: number;
  protein_g: number;
  fibre_g: number;
  kcal_floor: number;
}

export function portionNutrients(p: PlanPortion, foods: Map<string, FoodLike>): Nutrients {
  let n = zeroNutrients();
  for (const ing of p.ingredients) {
    const f = foods.get(ing.food_key);
    if (f) n = addNutrients(n, nutrientsFor(f, ing.amount));
  }
  return n;
}

export function memberMealTotals(meal: PlanMeal, memberId: string, foods: Map<string, FoodLike>): Nutrients {
  let n = zeroNutrients();
  for (const d of meal.dishes) {
    for (const p of d.portions) if (p.member_id === memberId) n = addNutrients(n, portionNutrients(p, foods));
  }
  return n;
}

export function memberDayTotals(plan: DayPlan, memberId: string, foods: Map<string, FoodLike>): Nutrients {
  return plan.meals.reduce((acc, m) => addNutrients(acc, memberMealTotals(m, memberId, foods)), zeroNutrients());
}

export function planFoodKeys(plan: DayPlan): string[] {
  const keys: string[] = [];
  for (const m of plan.meals) for (const d of m.dishes) for (const p of d.portions) for (const i of p.ingredients) keys.push(i.food_key);
  return [...new Set(keys)];
}

export interface PlanIssue {
  level: "error" | "warning";
  message: string;
}

/** Structural checks before a plan is stored. */
export function validatePlan(plan: DayPlan, foods: Map<string, FoodLike>, memberIds: string[]): PlanIssue[] {
  const issues: PlanIssue[] = [];
  if (!plan.meals.length) issues.push({ level: "error", message: "The plan has no meals." });
  const unknown = planFoodKeys(plan).filter((k) => !foods.has(k));
  if (unknown.length) issues.push({ level: "error", message: `Unknown food keys: ${unknown.join(", ")}` });
  for (const id of memberIds) {
    const has = plan.meals.some((m) => m.dishes.some((d) => d.portions.some((p) => p.member_id === id && p.ingredients.length)));
    if (!has) issues.push({ level: "error", message: `No portions for member ${id}.` });
  }
  for (const m of plan.meals) {
    for (const d of m.dishes) {
      for (const p of d.portions) {
        if (!memberIds.includes(p.member_id)) issues.push({ level: "error", message: `Portion for unknown member ${p.member_id} in ${d.name}.` });
        for (const i of p.ingredients) {
          if (!(i.amount > 0)) issues.push({ level: "error", message: `Non-positive amount for ${i.food_key} in ${d.name}.` });
          const f = foods.get(i.food_key);
          if (f && f.unit !== "pc" && i.amount > 600) issues.push({ level: "warning", message: `${i.amount} ${f.unit} of ${f.name} looks too large.` });
        }
      }
    }
  }
  return issues;
}

const STAPLE = new Set(["grain", "millet"]);
const PROTEIN_DENSE = new Set(["pulse", "egg", "meat", "fish", "soy", "dairy"]);

export function roundAmount(f: FoodLike, amount: number): number {
  if (f.unit === "pc") return Math.max(1, Math.round(amount));
  if (f.category === "fat" || f.category === "sugar") return Math.max(1, Math.round(amount));
  if (f.unit === "ml") return Math.max(25, Math.round(amount / 25) * 25);
  if (amount < 20) return Math.max(1, Math.round(amount));
  return Math.max(5, Math.round(amount / 5) * 5);
}

type Pick = (f: FoodLike) => boolean;

function scaleMember(plan: DayPlan, memberId: string, foods: Map<string, FoodLike>, pick: Pick, factor: number): void {
  for (const m of plan.meals) {
    for (const d of m.dishes) {
      for (const p of d.portions) {
        if (p.member_id !== memberId) continue;
        for (const i of p.ingredients) {
          const f = foods.get(i.food_key);
          if (f && pick(f)) i.amount = i.amount * factor;
        }
      }
    }
  }
}

function sumWhere(plan: DayPlan, memberId: string, foods: Map<string, FoodLike>, pick: Pick, field: keyof Nutrients): number {
  let s = 0;
  for (const m of plan.meals) for (const d of m.dishes) for (const p of d.portions) {
    if (p.member_id !== memberId) continue;
    for (const i of p.ingredients) {
      const f = foods.get(i.food_key);
      if (f && pick(f)) s += nutrientsFor(f, i.amount)[field];
    }
  }
  return s;
}

function roundMember(plan: DayPlan, memberId: string, foods: Map<string, FoodLike>): void {
  for (const m of plan.meals) for (const d of m.dishes) for (const p of d.portions) {
    if (p.member_id !== memberId) continue;
    for (const i of p.ingredients) {
      const f = foods.get(i.food_key);
      if (f) i.amount = roundAmount(f, i.amount);
    }
  }
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export interface BalanceReport {
  before: Nutrients;
  after: Nutrients;
  changes: string[];
}

/**
 * Scales each member's portions toward their targets:
 * 1. protein-dense foods up (≤ 1.4×) when protein is short,
 * 2. rice / roti / millet up or down (0.6-1.5×) to close the calorie gap,
 * 3. cooking fat down (≤ 40%) if still over,
 * 4. never below the member's calorie floor.
 * Amounts are then rounded to practical kitchen quantities.
 */
/** The most pieces of one food anyone eats at a sitting. A bigger "piece" amount is really grams or ml. */
export const MAX_PIECES = 12;

/**
 * The AI sometimes writes grams or ml for a piece food (tea 150 = "150 ml", read as 150 cups). Converts
 * such amounts back to pieces using the food's piece weight; returns a note for each fix.
 */
export function fixPieceAmounts(plan: DayPlan, foods: Map<string, FoodLike>): string[] {
  const notes: string[] = [];
  for (const m of plan.meals) for (const d of m.dishes) for (const p of d.portions) for (const i of p.ingredients) {
    const f = foods.get(i.food_key);
    if (!f || f.unit !== "pc" || i.amount <= MAX_PIECES) continue;
    const pieces = f.grams_per_piece ? Math.max(1, Math.round(i.amount / f.grams_per_piece)) : 1;
    notes.push(`${f.name}: ${i.amount} read as ${pieces} piece${pieces === 1 ? "" : "s"}.`);
    i.amount = Math.min(pieces, MAX_PIECES);
  }
  return notes;
}

/** After balancing, a day more than this far over target is scaled down as a whole. */
const OVER_LIMIT = 1.15;

export function balancePlan(
  input: DayPlan,
  foods: Map<string, FoodLike>,
  targets: MemberTarget[],
): { plan: DayPlan; report: Record<string, BalanceReport> } {
  const plan: DayPlan = structuredClone(input);
  const report: Record<string, BalanceReport> = {};
  const isStaple: Pick = (f) => STAPLE.has(f.category);
  const isProtein: Pick = (f) => PROTEIN_DENSE.has(f.category) && f.protein_g * 4 >= 0.2 * (4 * f.protein_g + 4 * f.carbs_g + 9 * f.fat_g);
  const isFat: Pick = (f) => f.category === "fat";

  for (const t of targets) {
    const before = memberDayTotals(plan, t.member_id, foods);
    const changes: string[] = [];
    for (let round = 0; round < 3; round++) {
      let tot = memberDayTotals(plan, t.member_id, foods);
      if (tot.protein_g < t.protein_g * 0.95) {
        const pFrom = sumWhere(plan, t.member_id, foods, isProtein, "protein_g");
        if (pFrom > 0) {
          const k = clamp(1 + (t.protein_g - tot.protein_g) / pFrom, 1, 1.4);
          scaleMember(plan, t.member_id, foods, isProtein, k);
          if (round === 0) changes.push(`protein foods ×${k.toFixed(2)}`);
        }
      }
      tot = memberDayTotals(plan, t.member_id, foods);
      const diff = t.kcal - tot.kcal;
      if (Math.abs(diff) > t.kcal * 0.03) {
        const staples = sumWhere(plan, t.member_id, foods, isStaple, "kcal");
        if (staples > 0) {
          const k = clamp(1 + diff / staples, 0.6, 1.5);
          scaleMember(plan, t.member_id, foods, isStaple, k);
          if (round === 0) changes.push(`rice/roti/millet ×${k.toFixed(2)}`);
        }
        tot = memberDayTotals(plan, t.member_id, foods);
        const over = tot.kcal - t.kcal;
        if (over > t.kcal * 0.03) {
          const fatK = sumWhere(plan, t.member_id, foods, isFat, "kcal");
          if (fatK > 0) {
            const k = clamp(1 - over / fatK, 0.6, 1);
            scaleMember(plan, t.member_id, foods, isFat, k);
            if (round === 0) changes.push(`cooking oil ×${k.toFixed(2)}`);
          }
        }
      }
      roundMember(plan, t.member_id, foods);
    }
    let after = memberDayTotals(plan, t.member_id, foods);
    // Last resort: staples and oil couldn't bring the day down (e.g. a huge snack), so shrink everything.
    if (after.kcal > t.kcal * OVER_LIMIT) {
      const k = t.kcal / after.kcal;
      scaleMember(plan, t.member_id, foods, () => true, k);
      roundMember(plan, t.member_id, foods);
      changes.push(`all portions ×${k.toFixed(2)}`);
      after = memberDayTotals(plan, t.member_id, foods);
    }
    if (after.kcal < t.kcal_floor) {
      const staples = sumWhere(plan, t.member_id, foods, isStaple, "kcal");
      if (staples > 0) {
        scaleMember(plan, t.member_id, foods, isStaple, 1 + (t.kcal_floor - after.kcal) / staples + 0.02);
        roundMember(plan, t.member_id, foods);
        changes.push("raised to calorie floor");
      }
      after = memberDayTotals(plan, t.member_id, foods);
    }
    report[t.member_id] = { before, after, changes };
  }
  return { plan, report };
}

/** Combined shopping quantities for a set of plans (both people). */
export function groceryTotals(plans: DayPlan[], foods: Map<string, FoodLike>): { food_key: string; amount: number; unit: string }[] {
  const acc = new Map<string, number>();
  for (const plan of plans) for (const m of plan.meals) for (const d of m.dishes) for (const p of d.portions)
    for (const i of p.ingredients) acc.set(i.food_key, (acc.get(i.food_key) ?? 0) + i.amount);
  return [...acc.entries()]
    .map(([food_key, amount]) => ({ food_key, amount: Math.round(amount), unit: foods.get(food_key)?.unit ?? "g" }))
    .sort((a, b) => b.amount - a.amount);
}

/** How much to buy, rounded to shop sizes (+10% for fresh produce). Shared by the app and the server. */
export function buyText(f: FoodLike, amount: number): string {
  const fresh = f.category === "vegetable" || f.category === "leafy" || f.category === "fruit";
  const q = amount * (fresh ? 1.1 : 1);
  if (f.unit === "pc") return `${Math.ceil(q)} ${f.key === "egg" ? "eggs" : "pcs"}`;
  if (f.unit === "ml") return `${Math.ceil(q / 250) * 0.25} L`;
  if (f.category === "fat") return `${Math.ceil(q / 0.92 / 50) * 50} ml`;
  if (q >= 1000) return `${Math.ceil(q / 250) * 0.25} kg`;
  return `${Math.max(50, Math.ceil(q / 50) * 50)} g`;
}
