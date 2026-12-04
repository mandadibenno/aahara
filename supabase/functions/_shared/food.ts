// Food recognition from a photo, voice transcript or typed text. Returns a
// DRAFT the person reviews and corrects; nothing is logged automatically.
import { z } from "zod";
import type Anthropic from "@anthropic-ai/sdk";
import { checkBudget, structured } from "./ai.ts";
import { FOOD_CATALOG, loadFoods, loadProfile } from "./health.ts";
import { addNutrients, nutrientsFor, roundNutrients, zeroNutrients } from "./core/nutrition.ts";
import type { Nutrients } from "./core/nutrition.ts";
import { checkPer100 } from "./core/ownFoods.ts";
import type { PackagedDraft } from "./core/ownFoods.ts";
import { HttpError } from "./http.ts";
import type { Admin } from "./supabase.ts";

const EstimateSchema = z.object({
  items: z.array(z.object({
    name: z.string(),
    food_key: z.string().nullable().describe("Catalogue key, or null if nothing fits"),
    amount: z.number().describe("Grams, millilitres or pieces, matching unit"),
    unit: z.enum(["g", "ml", "pc"]),
    household_measure: z.string().nullable().describe("e.g. '1 katori', '2 phulkas'"),
    confidence: z.number().describe("0 to 1"),
    estimate_per_unit: z.object({ protein_g: z.number(), carbs_g: z.number(), fat_g: z.number(), fibre_g: z.number() }).nullable()
      .describe("Only when food_key is null: values per 100 g / 100 ml, or per piece when unit is pc"),
  })),
  overall_confidence: z.number(),
  clarifying_question: z.string().nullable(),
});

const FOOD_SYSTEM = `You recognise food and estimate portions for Ojas, a nutrition app for Indian households (mostly Telangana / South Indian home food).

- Identify each distinct food in the photo or description. Thalis and mixed plates: list each component separately.
- Estimate amounts with Indian household measures in mind: 1 katori ≈ 150 ml (dal, sambar, curry ≈ 150 g); 1 cup cooked rice ≈ 150 g; phulka ≈ 35 g; idli ≈ 45 g; medium dosa ≈ 60 g batter weight; 1 tsp oil ≈ 5 g; a steel tumbler ≈ 200 ml. Use visible plate size and utensils as scale.
- For prepared food use the cooked-dish keys (rice_cooked, dal_cooked, sambar, chicken_curry, upma, poha_cooked, curd_rice, chicken_biryani ...). For a raw-ingredient description ("100 g raw chicken") use the raw keys.
- Units must match the catalogue: "per 100 g" foods in g, "per 100 ml" in ml, "per piece" in pieces (pc).
- If nothing in the catalogue fits, set food_key to null and give your best per-unit estimate.
- confidence: be honest. Mixed curries and hidden oil are uncertain (0.4-0.6); a clear single item is 0.8+.
- clarifying_question: one short question only if an answer would change the estimate a lot (e.g. "Was the dosa made with ghee?"); otherwise null.

Food catalogue (key | name | nutrition | category | diet | allergens):
${FOOD_CATALOG}`;

export interface EstimatedItem {
  name: string;
  food_key: string | null;
  amount: number;
  unit: "g" | "ml" | "pc";
  household_measure: string | null;
  confidence: number;
  source: "food_table" | "ai_estimate";
  nutrients: Nutrients;
}

const MIME: Record<string, "image/jpeg" | "image/png" | "image/webp"> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

async function photoBlock(a: Admin, userId: string, path: string): Promise<Anthropic.Beta.BetaContentBlockParam> {
  if (!path.startsWith(`${userId}/`)) throw new HttpError(403, "That photo does not belong to you.");
  const media = MIME[path.split(".").pop()?.toLowerCase() ?? ""];
  if (!media) throw new HttpError(400, "Photos must be JPEG, PNG or WebP.");
  const { data: file, error } = await a.storage.from("food-photos").download(path);
  if (error || !file) throw new HttpError(404, "Photo not found.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { type: "image", source: { type: "base64", media_type: media, data: btoa(s) } };
}

const LabelSchema = z.object({
  readable: z.boolean().describe("false if there is no nutrition table or it can't be read"),
  name: z.string().nullable().describe("Product name if visible"),
  brand: z.string().nullable(),
  basis: z.enum(["per_100g", "per_100ml", "per_serving"]).describe("Which column you read. Prefer the per 100 g / 100 ml column when there is one."),
  serving_size: z.number().nullable().describe("Grams or ml in one serving, if printed"),
  energy_kcal: z.number().nullable().describe("Energy in kcal (convert kJ by dividing by 4.184)"),
  protein_g: z.number().nullable(),
  carbohydrate_g: z.number().nullable().describe("Carbohydrate exactly as printed"),
  carbs_include_fibre: z.boolean().nullable().describe("true if fibre is listed as a sub-item of carbohydrate (US-style total carbohydrate)"),
  fibre_g: z.number().nullable(),
  sugars_g: z.number().nullable().describe("Total sugars (or added sugars if that is all that is printed)"),
  fat_g: z.number().nullable(),
  sodium_mg: z.number().nullable(),
  salt_g: z.number().nullable(),
  veg_mark: z.enum(["green", "brown", "none"]).describe("Indian veg (green dot) / non-veg (brown dot) symbol"),
  allergens: z.array(z.enum(["milk", "egg", "fish", "shellfish", "peanut", "tree_nut", "wheat", "gluten", "soy", "sesame", "mustard"])).describe("Allergens declared on the pack"),
  unclear: z.array(z.string()).describe("Values you could not read with confidence"),
});

const LABEL_SYSTEM = `You read nutrition information tables on food packs for Ojas, a nutrition app in India. Report only what is printed; never guess a missing number (use null). Read the per 100 g or per 100 ml column when present, otherwise the per-serving column and its serving size. Convert kJ to kcal. List anything blurred, cut off or ambiguous in "unclear".`;

/** Reads a nutrition label photo into per-100 g (or ml) values for the person to check. */
export async function readLabel(a: Admin, userId: string, photoPath: string): Promise<{ draft: PackagedDraft; warnings: string[]; unclear: string[] }> {
  await checkBudget(a, userId);
  const { data } = await structured({
    admin: a,
    task: "food_label",
    timeoutMs: 20_000,
    cacheHours: 24 * 30, // the same label photo reads the same
    billTo: [userId],
    system: LABEL_SYSTEM,
    content: [await photoBlock(a, userId, photoPath), { type: "text", text: "Read this nutrition label." }],
    schema: LabelSchema,
    effort: "low",
    maxTokens: 3000,
  });
  if (!data.readable || data.protein_g == null || data.carbohydrate_g == null || data.fat_g == null) {
    throw new HttpError(422, "Couldn't read the nutrition table. Take a straight, sharp photo of the table in good light.", "label_unreadable");
  }
  let k = 1;
  if (data.basis === "per_serving") {
    if (!data.serving_size || data.serving_size <= 0) throw new HttpError(422, "The label shows values per serving but no serving size. Enter the values yourself.", "label_unreadable");
    k = 100 / data.serving_size;
  }
  const r = (v: number | null) => (v == null ? null : Math.round(v * k * 10) / 10);
  const fibre = r(data.fibre_g);
  const carbs = Math.max(0, r(data.carbohydrate_g)! - (data.carbs_include_fibre && fibre ? fibre : 0));
  const salt = data.salt_g != null ? r(data.salt_g) : data.sodium_mg != null ? Math.round((data.sodium_mg / 1000) * 2.5 * k * 100) / 100 : null;
  const allergens = [...new Set(data.allergens)];
  const draft: PackagedDraft = {
    barcode: null,
    name: (data.name ?? "").trim().slice(0, 100) || "Packaged food",
    brand: data.brand?.trim().slice(0, 80) || null,
    unit: data.basis === "per_100ml" ? "ml" : "g",
    protein_g: r(data.protein_g)!, carbs_g: Math.round(carbs * 10) / 10, fat_g: r(data.fat_g)!, fibre_g: fibre ?? 0,
    kcal_label: r(data.energy_kcal),
    sugar_g: r(data.sugars_g),
    salt_g: salt,
    serving_size: data.serving_size,
    diet: data.veg_mark === "green" ? (allergens.includes("egg") ? "egg" : "veg") : data.veg_mark === "brown" ? "nonveg" : null,
    allergens: allergens.sort(),
    missing: [fibre == null && "fibre", data.sugars_g == null && "sugar", salt == null && "salt"].filter(Boolean) as string[],
  };
  return { draft, warnings: checkPer100(draft), unclear: data.unclear.slice(0, 6) };
}

export async function estimateFood(a: Admin, userId: string, input: { text?: string | null; photoPath?: string | null; mealSlot?: string | null }) {
  if (!input.text?.trim() && !input.photoPath) throw new HttpError(400, "Add a photo or describe what you ate.");
  await checkBudget(a, userId);
  const profile = await loadProfile(a, userId);
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (input.photoPath) content.push(await photoBlock(a, userId, input.photoPath));
  content.push({
    type: "text",
    text: [
      input.mealSlot ? `Meal: ${input.mealSlot}.` : "",
      input.text?.trim() ? `Description (may be a voice transcript, possibly mixing Telugu, Hindi and English): ${input.text.trim().slice(0, 1000)}` : "Estimate the food in the photo.",
      profile.diet_type ? `The person's diet: ${profile.diet_type}.` : "",
    ].filter(Boolean).join("\n"),
  });

  const { data } = await structured({
    admin: a,
    task: input.photoPath ? "food_photo" : "food_text",
    timeoutMs: 20_000, // someone is waiting; then the next provider or a clear message
    cacheHours: input.photoPath ? undefined : 24 * 7, // the same description gives the same estimate
    billTo: [userId],
    system: FOOD_SYSTEM,
    content,
    schema: EstimateSchema,
    effort: "low",
    maxTokens: 6000,
  });

  const foods = await loadFoods(a, [userId]);
  let totals = zeroNutrients();
  const items: EstimatedItem[] = [];
  for (const it of data.items) {
    if (!(it.amount > 0)) continue;
    const food = it.food_key ? foods.get(it.food_key) : undefined;
    let n: Nutrients;
    let amount = it.amount;
    let unit = it.unit;
    let source: EstimatedItem["source"] = "food_table";
    if (food) {
      // Convert between grams and pieces when the AI used the other unit.
      if (food.unit === "pc" && unit !== "pc" && food.grams_per_piece) {
        amount = Math.max(1, Math.round((amount / food.grams_per_piece) * 2) / 2);
        unit = "pc";
      } else if (food.unit !== "pc" && unit === "pc" && food.grams_per_piece) {
        amount = Math.round(amount * food.grams_per_piece);
        unit = food.unit;
      } else {
        unit = food.unit;
      }
      n = nutrientsFor(food, amount);
    } else if (it.estimate_per_unit) {
      n = nutrientsFor({ ...it.estimate_per_unit, unit }, amount);
      source = "ai_estimate";
    } else {
      continue;
    }
    const rounded = roundNutrients(n);
    totals = addNutrients(totals, rounded);
    items.push({
      name: food?.name ?? it.name,
      food_key: food ? food.key : null,
      amount,
      unit,
      household_measure: it.household_measure,
      confidence: Math.max(0, Math.min(1, it.confidence)),
      source,
      nutrients: rounded,
    });
  }
  return {
    items,
    totals: roundNutrients(totals),
    overall_confidence: Math.max(0, Math.min(1, data.overall_confidence)),
    clarifying_question: data.clarifying_question,
  };
}
