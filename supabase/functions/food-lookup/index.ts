// Looks up a packaged food by barcode: first among the person's own foods, then on Open Food
// Facts (open data, ODbL). Returns a draft for the person to check; nothing is saved here.
// Only the barcode is sent to Open Food Facts, never anything about the person.
import { HttpError, json, readJson, serve } from "../_shared/http.ts";
import { requireUser } from "../_shared/supabase.ts";
import { checkPer100, fromOpenFoodFacts, isBarcode } from "../_shared/core/ownFoods.ts";

const FIELDS = "product_name,product_name_en,brands,quantity,product_quantity_unit,serving_quantity,nutriments,ingredients_analysis_tags,allergens_tags";

serve(async (req) => {
  const { user, admin: a } = await requireUser(req);
  const { barcode } = await readJson<{ barcode?: string }>(req);
  const code = String(barcode ?? "").replace(/\D/g, "");
  if (!isBarcode(code)) throw new HttpError(400, "A barcode has 8 to 14 digits.");

  const { data: own } = await a.from("foods").select("key, name, brand, unit").eq("owner_id", user.id).eq("barcode", code).maybeSingle();
  if (own) return json(req, { status: "saved", food: own });

  let res: Response;
  try {
    res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${FIELDS}`, {
      headers: { "User-Agent": "Ojas/1.0 (nutrition app)" },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new HttpError(503, "Couldn't reach Open Food Facts. Try again, or scan the nutrition label instead.");
  }
  if (res.status === 404) return json(req, { status: "not_found" });
  if (!res.ok) throw new HttpError(503, "Open Food Facts didn't answer. Try again, or scan the nutrition label instead.");
  const body = await res.json() as { status?: number; product?: Record<string, unknown> };
  if (body.status !== 1 || !body.product) return json(req, { status: "not_found" });
  const draft = fromOpenFoodFacts(code, body.product);
  if (!draft) return json(req, { status: "no_nutrition", name: String(body.product.product_name ?? "") || null });
  return json(req, { status: "found", draft, warnings: checkPer100({ ...draft }) });
});
