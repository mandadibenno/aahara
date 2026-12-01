// Today's calorie and nutrient targets with the full working (BMR methods,
// TDEE sources, deficit, safety floor). Deterministic, no AI.
import { HttpError, json, readJson, serve } from "../_shared/http.ts";
import { requireUser } from "../_shared/supabase.ts";
import { computeTargets, loadProfile } from "../_shared/health.ts";
import { localDate } from "../_shared/core/time.ts";

serve(async (req) => {
  const { user, admin: a } = await requireUser(req);
  const body = await readJson<{ date?: string }>(req);
  const profile = await loadProfile(a, user.id);
  const date = body.date ?? localDate(new Date(), profile.timezone);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, "date must be YYYY-MM-DD");
  return json(req, await computeTargets(a, user.id, date, true));
});
