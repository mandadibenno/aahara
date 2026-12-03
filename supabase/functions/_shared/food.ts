// Food recognition from a photo, voice transcript or typed text. Returns a
// DRAFT the person reviews and corrects; nothing is logged automatically.
import { z } from "zod";
import type Anthropic from "@anthropic-ai/sdk";
import { checkBudget, structured } from "./ai.ts";
import { FOOD_CATALOG, loadFoods, loadProfile } from "./health.ts";
import { addNutrients, nutrientsFor, roundNutrients, zeroNutrients } from "./core/nutrition.ts";
import type { Nutrients } from "./core/nutrition.ts";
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

export async function estimateFood(a: Admin, userId: string, input: { text?: string | null; photoPath?: string | null; mealSlot?: string | null }) {
  if (!input.text?.trim() && !input.photoPath) throw new HttpError(400, "Add a photo or describe what you ate.");
  await checkBudget(a, userId);
  const profile = await loadProfile(a, userId);
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (input.photoPath) {
    if (!input.photoPath.startsWith(`${userId}/`)) throw new HttpError(403, "That photo does not belong to you.");
    const ext = input.photoPath.split(".").pop()?.toLowerCase() ?? "";
    const media = MIME[ext];
    if (!media) throw new HttpError(400, "Photos must be JPEG, PNG or WebP.");
    const { data: file, error } = await a.storage.from("food-photos").download(input.photoPath);
    if (error || !file) throw new HttpError(404, "Photo not found.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    content.push({ type: "image", source: { type: "base64", media_type: media, data: btoa(s) } });
  }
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
    timeoutMs: 20_000, // someone is waiting; then the backup (if set) or a clear message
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
