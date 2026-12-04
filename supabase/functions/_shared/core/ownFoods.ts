// A person's own foods: packaged products (barcode or nutrition label) and home recipes.
// They are stored as ordinary foods (key "u_..."), so search, logging and plans treat them alike.
// Health food rules work on reference food keys, so this module also extends each rule to own
// foods: a recipe made with an avoided ingredient, or a packaged food high in sugar or salt.

import { kcalOf, nutrientsFor, sumNutrients } from "./nutrition.ts";
import type { DietTag, FoodLike, FoodUnit, Macros } from "./nutrition.ts";
import { SALTY, SWEETS } from "./foodRules.ts";
import type { FoodRule } from "./foodRules.ts";

export interface OwnFoodExtras {
  barcode?: string | null;
  brand?: string | null;
  sugar_g?: number | null; // per 100 g / 100 ml, or per piece
  salt_g?: number | null;
  recipe?: Recipe | null;
}
export type OwnFood = FoodLike & OwnFoodExtras;

export interface Recipe {
  servings: number;
  ingredients: { food_key: string; amount: number }[];
  cooked_weight_g?: number | null;
  steps?: string[];
}

/** Values per 100 g or 100 ml, as printed on a label or listed by Open Food Facts. */
export interface PackagedDraft extends Macros {
  barcode: string | null;
  name: string;
  brand: string | null;
  unit: Exclude<FoodUnit, "pc">;
  kcal_label: number | null; // energy as printed, for the consistency check
  sugar_g: number | null;
  salt_g: number | null;
  serving_size: number | null; // grams or ml in one serving, if known
  diet: DietTag | null; // null: unknown, the person must choose
  allergens: string[];
  missing: string[]; // nutrients that weren't available
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : null;
};

export const isBarcode = (s: string) => /^[0-9]{8,14}$/.test(s);

const OFF_ALLERGENS: Record<string, string> = {
  "en:milk": "milk", "en:eggs": "egg", "en:fish": "fish", "en:crustaceans": "shellfish", "en:molluscs": "shellfish",
  "en:peanuts": "peanut", "en:nuts": "tree_nut", "en:gluten": "gluten", "en:soybeans": "soy", "en:sesame-seeds": "sesame", "en:mustard": "mustard",
};

/** Turns an Open Food Facts product (API v2 "product" object) into a draft. Null when there's no usable nutrition. */
export function fromOpenFoodFacts(code: string, p: Record<string, unknown> | null | undefined): PackagedDraft | null {
  if (!p) return null;
  const n = (p.nutriments ?? {}) as Record<string, unknown>;
  // Only per-100 g/ml values are used; per-serving-only data would be misread.
  const protein = num(n.proteins_100g), carbs = num(n.carbohydrates_100g), fat = num(n.fat_100g);
  if (protein == null || carbs == null || fat == null) return null;
  const fibre = num(n.fiber_100g);
  const kcal = num(n["energy-kcal_100g"]) ?? (num(n.energy_100g) != null ? Math.round(num(n.energy_100g)! / 4.184) : null);
  const salt = num(n.salt_100g) ?? (num(n.sodium_100g) != null ? Math.round(num(n.sodium_100g)! * 2.5 * 100) / 100 : null);
  const tags = (p.ingredients_analysis_tags as string[] | undefined) ?? [];
  const allergens = [...new Set(((p.allergens_tags as string[] | undefined) ?? []).map((t) => OFF_ALLERGENS[t]).filter(Boolean))];
  if (allergens.includes("gluten")) allergens.push("wheat");
  let diet: DietTag | null = null;
  if (tags.includes("en:non-vegetarian") || allergens.includes("fish") || allergens.includes("shellfish")) diet = "nonveg";
  else if (tags.includes("en:vegan")) diet = "vegan";
  else if (tags.includes("en:vegetarian")) diet = allergens.includes("egg") ? "egg" : "veg";
  const unitText = String(p.product_quantity_unit ?? p.quantity ?? "").toLowerCase();
  const name = String(p.product_name_en || p.product_name || "").trim();
  return {
    barcode: isBarcode(code) ? code : null,
    name: name.slice(0, 100) || "Packaged food",
    brand: String(p.brands ?? "").split(",")[0].trim().slice(0, 80) || null,
    unit: /\bml\b|\bl\b|litre|liter/.test(unitText) ? "ml" : "g",
    protein_g: protein, carbs_g: carbs, fat_g: fat, fibre_g: fibre ?? 0,
    kcal_label: kcal,
    sugar_g: num(n.sugars_100g),
    salt_g: salt,
    serving_size: num(p.serving_quantity),
    diet,
    allergens: [...new Set(allergens)].sort(),
    missing: [fibre == null && "fibre", num(n.sugars_100g) == null && "sugar", salt == null && "salt"].filter(Boolean) as string[],
  };
}

/** Problems with label values that suggest a misread or a typo. Empty when they look right. */
export function checkPer100(d: Macros & { kcal_label?: number | null; sugar_g?: number | null; salt_g?: number | null }): string[] {
  const out: string[] = [];
  const grams = d.protein_g + d.carbs_g + d.fat_g + d.fibre_g;
  if (grams > 101) out.push("Protein, carbs, fat and fibre add up to more than 100 g per 100 g.");
  if (d.sugar_g != null && d.sugar_g > d.carbs_g + d.fibre_g + 0.5) out.push("Sugar is higher than the carbohydrate.");
  if (d.salt_g != null && d.salt_g > 30) out.push("Salt looks too high. Check whether the label shows sodium in mg.");
  if (d.kcal_label != null && d.kcal_label > 0) {
    const calc = kcalOf(d);
    // Labels may include fibre in carbs, or use different factors: allow 20% (or 15 kcal for light foods).
    if (Math.abs(calc - d.kcal_label) > Math.max(15, d.kcal_label * 0.2)) {
      out.push(`The label says ${Math.round(d.kcal_label)} kcal but these values give ${Math.round(calc)} kcal. Check the numbers, or whether carbs include fibre.`);
    }
  }
  return out;
}

/** A packaged draft as a food row (without key and owner). */
export function packagedFood(d: PackagedDraft, diet: DietTag) {
  return {
    name: d.name, brand: d.brand, barcode: d.barcode, unit: d.unit, category: d.unit === "ml" ? "beverage" : "snack",
    protein_g: d.protein_g, carbs_g: d.carbs_g, fat_g: d.fat_g, fibre_g: d.fibre_g, kcal: Math.round(kcalOf(d) * 10) / 10,
    sugar_g: d.sugar_g, salt_g: d.salt_g, diet, allergens: d.allergens, kind: "ingredient" as const,
    grams_per_piece: null, source: d.barcode ? "Open Food Facts / label" : "Nutrition label",
  };
}

const DIET_RANK: Record<DietTag, number> = { vegan: 0, veg: 1, egg: 2, nonveg: 3 };
const DIETS: DietTag[] = ["vegan", "veg", "egg", "nonveg"];

export interface RecipeResult {
  ok: true;
  food: {
    name: string; unit: "pc"; category: "dish"; kind: "dish"; grams_per_piece: number | null;
    protein_g: number; carbs_g: number; fat_g: number; fibre_g: number; kcal: number;
    diet: DietTag; allergens: string[]; recipe: Recipe; source: string;
  };
  per_serving: { kcal: number; protein_g: number; carbs_g: number; fat_g: number; fibre_g: number };
}

/**
 * A recipe as a food measured in servings: nutrition per serving from the ingredients, the
 * strictest diet and every allergen of its ingredients. Unknown ingredients make it fail.
 */
export function recipeFood(name: string, recipe: Recipe, foods: Map<string, FoodLike>): RecipeResult | { ok: false; error: string } {
  const servings = Math.round(recipe.servings * 2) / 2;
  if (!name.trim()) return { ok: false, error: "Give the recipe a name." };
  if (!(servings >= 1 && servings <= 50)) return { ok: false, error: "Servings must be between 1 and 50." };
  const ing = recipe.ingredients.filter((i) => i.amount > 0);
  if (!ing.length) return { ok: false, error: "Add at least one ingredient." };
  const unknown = ing.filter((i) => !foods.has(i.food_key));
  if (unknown.length) return { ok: false, error: `Unknown ingredient: ${unknown[0].food_key}.` };
  if (ing.some((i) => foods.get(i.food_key)!.key.startsWith("u_") && foods.get(i.food_key)!.category === "dish")) {
    return { ok: false, error: "A recipe can't contain another recipe. Add its ingredients instead." };
  }
  const total = sumNutrients(ing.map((i) => nutrientsFor(foods.get(i.food_key)!, i.amount)));
  const r1 = (x: number) => Math.round((x / servings) * 10) / 10;
  const per = { kcal: Math.round(total.kcal / servings), protein_g: r1(total.protein_g), carbs_g: r1(total.carbs_g), fat_g: r1(total.fat_g), fibre_g: r1(total.fibre_g) };
  const diet = DIETS[Math.max(...ing.map((i) => DIET_RANK[foods.get(i.food_key)!.diet ?? "nonveg"]))];
  const allergens = [...new Set(ing.flatMap((i) => foods.get(i.food_key)!.allergens ?? []))].sort();
  const cooked = recipe.cooked_weight_g && recipe.cooked_weight_g > 0 ? recipe.cooked_weight_g : null;
  return {
    ok: true,
    per_serving: per,
    food: {
      name: name.trim().slice(0, 100), unit: "pc", category: "dish", kind: "dish",
      grams_per_piece: cooked ? Math.round(cooked / servings) : null,
      ...per, diet, allergens,
      recipe: { servings, ingredients: ing.map((i) => ({ food_key: i.food_key, amount: Math.round(i.amount * 10) / 10 })), cooked_weight_g: cooked, steps: (recipe.steps ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 12) },
      source: "Your recipe",
    },
  };
}

/** Sugar and salt per 100 g, from a food measured per 100 g or per piece of known weight. */
function per100(f: OwnFood, v: number | null | undefined): number | null {
  if (v == null) return null;
  if (f.unit !== "pc") return v;
  return f.grams_per_piece ? (v / f.grams_per_piece) * 100 : null;
}

// Thresholds follow the UK FSA "high" front-of-pack bands (per 100 g; drinks per 100 ml).
const HIGH_SUGAR = { solid: 22.5, drink: 11.25 };
const HIGH_SALT = { solid: 1.5, drink: 0.75 };

/**
 * Extends each rule to the person's own foods: a recipe is avoided when any ingredient is avoided
 * or limited; a packaged food is avoided when it is high in sugar (rules that avoid sweets) or
 * high in salt (rules that avoid salty snacks). Returns new rule objects; inputs are untouched.
 */
export function rulesWithOwnFoods(rules: FoodRule[], foods: Iterable<OwnFood>): FoodRule[] {
  const own = [...foods].filter((f) => f.key.startsWith("u_"));
  if (!own.length || !rules.length) return rules;
  return rules.map((r) => {
    const restricted = (k: string) => r.avoid.includes(k) || r.limits.some((l) => l.keys.includes(k));
    const sweets = SWEETS.some((k) => r.avoid.includes(k));
    const salty = SALTY.some((k) => r.avoid.includes(k));
    const extra: string[] = [];
    for (const f of own) {
      if (f.recipe?.ingredients?.some((i) => restricted(i.food_key))) { extra.push(f.key); continue; }
      const drink = f.unit === "ml";
      const sugar = per100(f, f.sugar_g), salt = per100(f, f.salt_g);
      if (sweets && sugar != null && sugar > (drink ? HIGH_SUGAR.drink : HIGH_SUGAR.solid)) extra.push(f.key);
      else if (salty && salt != null && salt > (drink ? HIGH_SALT.drink : HIGH_SALT.solid)) extra.push(f.key);
    }
    return extra.length ? { ...r, avoid: [...r.avoid, ...extra] } : r;
  });
}
