// Photo / voice / text food recognition, and nutrition-label reading. Returns a draft for review;
// the app saves the log (or the packaged food) only after the person confirms or corrects it.
import { json, readJson, serve } from "../_shared/http.ts";
import { requireConsent, requireUser } from "../_shared/supabase.ts";
import { estimateFood, readLabel } from "../_shared/food.ts";

serve(async (req) => {
  const { user, admin: a } = await requireUser(req);
  const body = await readJson<{ text?: string; photo_path?: string; meal_slot?: string; label_photo_path?: string }>(req);
  await requireConsent(a, user.id, ["ai_processing"]);
  if (body.label_photo_path) return json(req, await readLabel(a, user.id, body.label_photo_path));
  const result = await estimateFood(a, user.id, { text: body.text, photoPath: body.photo_path, mealSlot: body.meal_slot });
  return json(req, result);
});
