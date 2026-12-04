import { describe, expect, it } from "vitest";
import { checkPer100, fromOpenFoodFacts, packagedFood, recipeFood, rulesWithOwnFoods } from "./ownFoods.ts";
import type { OwnFood } from "./ownFoods.ts";
import { FOODS } from "./foods-data.ts";
import { foodRulesFor } from "./foodRules.ts";
import { indexFoods } from "./nutrition.ts";
import type { FoodLike } from "./nutrition.ts";

const foods = indexFoods(FOODS as FoodLike[]);

describe("Open Food Facts", () => {
  const product = {
    product_name: "Masala oats", brands: "Saffola, Marico", quantity: "500 g",
    nutriments: { "energy-kcal_100g": 374, proteins_100g: 11.2, carbohydrates_100g: 60.5, fat_100g: 8.4, fiber_100g: 9.8, sugars_100g: 3.1, sodium_100g: 0.8 },
    ingredients_analysis_tags: ["en:vegetarian"], allergens_tags: ["en:gluten", "en:milk"], serving_quantity: "40",
  };

  it("reads per-100 g values, salt from sodium, diet and allergens", () => {
    const d = fromOpenFoodFacts("8901088000000", product)!;
    expect(d).toMatchObject({ name: "Masala oats", brand: "Saffola", unit: "g", protein_g: 11.2, fibre_g: 9.8, kcal_label: 374, salt_g: 2, serving_size: 40, diet: "veg", missing: [] });
    expect(d.allergens).toEqual(["gluten", "milk", "wheat"]);
  });

  it("leaves diet unknown when the source doesn't say, and refuses products without macros", () => {
    expect(fromOpenFoodFacts("12345678", { ...product, ingredients_analysis_tags: [] })!.diet).toBeNull();
    expect(fromOpenFoodFacts("12345678", { product_name: "Mystery", nutriments: { "energy-kcal_100g": 200 } })).toBeNull();
    expect(fromOpenFoodFacts("12345678", { ...product, nutriments: { ...product.nutriments, "energy-kcal_100g": undefined, energy_100g: 1565 } })!.kcal_label).toBe(374);
  });

  it("flags label values that can't be right", () => {
    expect(checkPer100({ protein_g: 11.2, carbs_g: 60.5, fat_g: 8.4, fibre_g: 9.8, kcal_label: 374 })).toEqual([]);
    expect(checkPer100({ protein_g: 40, carbs_g: 60, fat_g: 10, fibre_g: 5 })[0]).toMatch(/more than 100 g/);
    expect(checkPer100({ protein_g: 2, carbs_g: 10, fat_g: 1, fibre_g: 0, sugar_g: 15 })[0]).toMatch(/Sugar is higher/);
    expect(checkPer100({ protein_g: 11, carbs_g: 60, fat_g: 8, fibre_g: 10, kcal_label: 150 })[0]).toMatch(/label says 150 kcal/);
  });

  it("stores packaged foods with energy from the macros", () => {
    const row = packagedFood(fromOpenFoodFacts("8901088000000", product)!, "veg");
    expect(row).toMatchObject({ category: "snack", diet: "veg", barcode: "8901088000000" });
    expect(row.kcal).toBeCloseTo(4 * 11.2 + 4 * 60.5 + 9 * 8.4 + 2 * 9.8, 1);
  });
});

describe("recipes", () => {
  const recipe = { servings: 4, ingredients: [{ food_key: "toor_dal", amount: 200 }, { food_key: "tomato", amount: 150 }, { food_key: "ghee", amount: 20 }], cooked_weight_g: 1000 };

  it("works out nutrition per serving, the strictest diet and every allergen", () => {
    const r = recipeFood("Tomato pappu", recipe, foods);
    if (!r.ok) throw new Error(r.error);
    expect(r.food).toMatchObject({ unit: "pc", grams_per_piece: 250, category: "dish", diet: "veg", allergens: ["milk"] });
    expect(r.per_serving.protein_g).toBeCloseTo((21.7 * 2 + 0.9 * 1.5) / 4, 1);
    const egg = recipeFood("Egg curry", { servings: 2, ingredients: [{ food_key: "egg", amount: 4 }, { food_key: "onion", amount: 100 }] }, foods);
    expect(egg.ok && egg.food.diet).toBe("egg");
  });

  it("refuses unknown ingredients, nested recipes and silly servings", () => {
    expect(recipeFood("X", { ...recipe, ingredients: [{ food_key: "unicorn", amount: 1 }] }, foods)).toMatchObject({ ok: false });
    expect(recipeFood("X", { ...recipe, servings: 0 }, foods)).toMatchObject({ ok: false });
    const withOwn = new Map(foods);
    withOwn.set("u_pappu", { key: "u_pappu", name: "Pappu", unit: "pc", category: "dish", protein_g: 1, carbs_g: 1, fat_g: 1, fibre_g: 1 });
    expect(recipeFood("X", { servings: 2, ingredients: [{ food_key: "u_pappu", amount: 1 }] }, withOwn)).toMatchObject({ ok: false, error: /can't contain another recipe/ });
  });
});

describe("health food rules on your own foods", () => {
  const diabetes = foodRulesFor({ labs: [], conditions: ["Type 2 diabetes"], today: "2026-12-05" });
  const bp = foodRulesFor({ labs: [], conditions: ["Hypertension"], today: "2026-12-05" });
  const own: OwnFood[] = [
    { key: "u_kheer", name: "Kheer", unit: "pc", category: "dish", protein_g: 5, carbs_g: 30, fat_g: 6, fibre_g: 0, recipe: { servings: 4, ingredients: [{ food_key: "milk_toned", amount: 500 }, { food_key: "sugar", amount: 60 }] } },
    { key: "u_biscuit", name: "Cream biscuit", unit: "g", category: "snack", protein_g: 6, carbs_g: 70, fat_g: 20, fibre_g: 1, sugar_g: 35, salt_g: 0.6 },
    { key: "u_chips", name: "Salted chips", unit: "g", category: "snack", protein_g: 6, carbs_g: 52, fat_g: 35, fibre_g: 4, sugar_g: 1, salt_g: 2.1 },
    { key: "u_oats", name: "Plain oats", unit: "g", category: "snack", protein_g: 13, carbs_g: 60, fat_g: 7, fibre_g: 10, sugar_g: 1, salt_g: 0 },
  ];

  it("avoids recipes with restricted ingredients and sugary packaged foods for blood sugar", () => {
    const avoid = rulesWithOwnFoods(diabetes, own).flatMap((r) => r.avoid);
    expect(avoid).toEqual(expect.arrayContaining(["u_kheer", "u_biscuit"]));
    expect(avoid).not.toContain("u_chips");
    expect(avoid).not.toContain("u_oats");
  });

  it("avoids salty packaged foods for blood pressure, and leaves rules alone without own foods", () => {
    const avoid = rulesWithOwnFoods(bp, own).flatMap((r) => r.avoid);
    expect(avoid).toContain("u_chips");
    expect(avoid).not.toContain("u_biscuit");
    expect(rulesWithOwnFoods(bp, [])).toBe(bp);
  });
});
