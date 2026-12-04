// Your own foods (packaged products and recipes): loading and saving. They live in the foods
// table with a "u_" key, so search, logging and plans use them like any other food.
import { useQuery } from "@tanstack/react-query";
import { kcalOf } from "@core/nutrition.ts";
import type { DietTag, FoodLike } from "@core/nutrition.ts";
import { packagedFood } from "@core/ownFoods.ts";
import type { OwnFood, PackagedDraft, Recipe, RecipeResult } from "@core/ownFoods.ts";
import { supabase } from "./supabase.ts";
import { useUserId } from "./hooks.ts";

export type OwnFoodRow = OwnFood & { id: string; owner_id: string; aliases: string[]; source: string; kind: string; kcal: number };

/** A new key for one of your foods: "u_" and 12 random letters or digits. */
export function newFoodKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `u_${[...bytes].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("")}`;
}

const toNumber = (f: Record<string, unknown>): OwnFoodRow => ({
  ...(f as unknown as OwnFoodRow),
  protein_g: Number(f.protein_g), carbs_g: Number(f.carbs_g), fat_g: Number(f.fat_g), fibre_g: Number(f.fibre_g), kcal: Number(f.kcal),
  sugar_g: f.sugar_g == null ? null : Number(f.sugar_g), salt_g: f.salt_g == null ? null : Number(f.salt_g),
  grams_per_piece: f.grams_per_piece == null ? null : Number(f.grams_per_piece),
});

/** Your foods and your household's (row-level security decides which). */
export function useOwnFoods() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["custom_foods", uid],
    enabled: !!uid,
    queryFn: async () => {
      const { data, error } = await supabase.from("foods").select("*").not("owner_id", "is", null).order("name");
      if (error) throw new Error(error.message);
      return (data ?? []).map(toNumber);
    },
  });
}

/** Saves a checked packaged food as your own and returns it. */
export async function savePackaged(uid: string, draft: PackagedDraft, diet: DietTag): Promise<OwnFoodRow> {
  const row = { ...packagedFood(draft, diet), key: newFoodKey(), owner_id: uid, aliases: draft.brand ? [draft.brand] : [] };
  const { data, error } = await supabase.from("foods").insert(row).select("*").single();
  if (error) throw new Error(error.code === "23505" ? "You've already saved a food with this barcode." : "Couldn't save the food. Try again.");
  return toNumber(data);
}

/** Creates or updates a recipe. */
export async function saveRecipe(uid: string, result: RecipeResult, existing?: { id: string } | null): Promise<OwnFoodRow> {
  const values = { ...result.food, recipe: result.food.recipe as Recipe };
  const q = existing
    ? supabase.from("foods").update(values).eq("id", existing.id).select("*").single()
    : supabase.from("foods").insert({ ...values, key: newFoodKey(), owner_id: uid }).select("*").single();
  const { data, error } = await q;
  if (error) throw new Error("Couldn't save the recipe. Try again.");
  return toNumber(data);
}

/** Energy per 100 g / ml worked out from the macros, as stored. */
export const draftKcal = (d: Pick<FoodLike, "protein_g" | "carbs_g" | "fat_g" | "fibre_g">) => Math.round(kcalOf(d));
