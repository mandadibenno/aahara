// Nutrition arithmetic. Food values are per 100 g / 100 ml, or per piece
// when unit === "pc". Carbohydrate is digestible carbohydrate (fibre
// excluded), as in the Indian Food Composition Tables (IFCT 2017).
// Energy uses Atwater factors plus 2 kcal/g for fibre (FAO convention).

export type FoodUnit = "g" | "ml" | "pc";

export type FoodCategory =
  | "grain" | "millet" | "pulse" | "vegetable" | "leafy" | "fruit" | "dairy"
  | "egg" | "meat" | "fish" | "soy" | "nut_seed" | "fat" | "sugar"
  | "beverage" | "dish" | "snack" | "condiment";

export type DietTag = "vegan" | "veg" | "egg" | "nonveg";

export interface Macros {
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
}

export interface Nutrients extends Macros {
  kcal: number;
}

export interface FoodLike extends Macros {
  key: string;
  name: string;
  unit: FoodUnit;
  category: FoodCategory;
  grams_per_piece?: number | null;
  cooked_factor?: number | null;
  diet?: DietTag;
  allergens?: string[];
}

export interface IngredientAmount {
  food_key: string;
  amount: number; // grams, ml or pieces depending on the food's unit
}

export const kcalOf = (m: Macros): number =>
  4 * m.protein_g + 4 * m.carbs_g + 9 * m.fat_g + 2 * m.fibre_g;

export const zeroNutrients = (): Nutrients => ({ kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0 });

export function nutrientsFor(food: Macros & { unit: FoodUnit }, amount: number): Nutrients {
  const k = food.unit === "pc" ? amount : amount / 100;
  const m: Macros = {
    protein_g: food.protein_g * k,
    carbs_g: food.carbs_g * k,
    fat_g: food.fat_g * k,
    fibre_g: food.fibre_g * k,
  };
  return { ...m, kcal: kcalOf(m) };
}

export function addNutrients(a: Nutrients, b: Nutrients): Nutrients {
  return {
    kcal: a.kcal + b.kcal,
    protein_g: a.protein_g + b.protein_g,
    carbs_g: a.carbs_g + b.carbs_g,
    fat_g: a.fat_g + b.fat_g,
    fibre_g: a.fibre_g + b.fibre_g,
  };
}

export function sumNutrients(list: Nutrients[]): Nutrients {
  return list.reduce(addNutrients, zeroNutrients());
}

export function scaleNutrients(n: Nutrients, k: number): Nutrients {
  return {
    kcal: n.kcal * k,
    protein_g: n.protein_g * k,
    carbs_g: n.carbs_g * k,
    fat_g: n.fat_g * k,
    fibre_g: n.fibre_g * k,
  };
}

export function roundNutrients(n: Nutrients, digits = 1): Nutrients {
  const f = 10 ** digits;
  const r = (x: number) => Math.round(x * f) / f;
  return { kcal: Math.round(n.kcal), protein_g: r(n.protein_g), carbs_g: r(n.carbs_g), fat_g: r(n.fat_g), fibre_g: r(n.fibre_g) };
}

export function indexFoods<T extends { key: string }>(foods: T[]): Map<string, T> {
  return new Map(foods.map((f) => [f.key, f]));
}

export function sumIngredients(
  items: IngredientAmount[],
  foods: Map<string, FoodLike>,
): { nutrients: Nutrients; missing: string[] } {
  let total = zeroNutrients();
  const missing: string[] = [];
  for (const it of items) {
    const food = foods.get(it.food_key);
    if (!food) {
      missing.push(it.food_key);
      continue;
    }
    total = addNutrients(total, nutrientsFor(food, it.amount));
  }
  return { nutrients: total, missing };
}

const TSP_G = 5;
function tspText(g: number): string {
  const q = Math.round((g / TSP_G) * 4) / 4;
  const whole = Math.floor(q);
  const frac = q - whole;
  const fr = frac === 0.25 ? "¼" : frac === 0.5 ? "½" : frac === 0.75 ? "¾" : "";
  return `${(whole ? String(whole) : "") + fr || "¼"} tsp`;
}

/** Human-readable amount, e.g. "45 g raw (≈135 g cooked)", "2 eggs", "5 g (1 tsp)". */
export function formatAmount(food: FoodLike, amount: number): string {
  if (food.unit === "pc") {
    const n = Math.round(amount * 10) / 10;
    return `${n} × ${food.name.toLowerCase()}`;
  }
  const num = Number.isInteger(amount) ? String(amount) : String(Math.round(amount * 10) / 10);
  let s = `${num} ${food.unit}`;
  if (food.cooked_factor) s += ` raw (≈${Math.round(amount * food.cooked_factor)} g cooked)`;
  if (food.category === "fat" || food.category === "sugar") s += ` (${tspText(amount)})`;
  return s;
}

/** Share of energy from protein / carbs / fat, in percent. */
export function energySplit(n: Nutrients): { protein: number; carbs: number; fat: number } {
  const k = n.kcal || 1;
  return {
    protein: Math.round((n.protein_g * 4 * 100) / k),
    carbs: Math.round((n.carbs_g * 4 * 100) / k),
    fat: Math.round((n.fat_g * 9 * 100) / k),
  };
}
