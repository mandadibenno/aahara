// "Make a plan now": queues a plan task for the person (or their household) and starts it
// immediately. The app watches the task and the plan table. `days` plans several days in a row
// (one task after another, so the days vary); `slot` changes one meal of an existing plan.
import { HttpError, json, readJson, serve } from "../_shared/http.ts";
import { requireConsent, requireUser } from "../_shared/supabase.ts";
import { loadProfile } from "../_shared/health.ts";
import { localDate } from "../_shared/core/time.ts";
import type { MealSlot } from "../_shared/core/planner.ts";
import { queuePlan } from "../_shared/planQueue.ts";

serve(async (req) => {
  const { user, admin: a } = await requireUser(req);
  const body = await readJson<{ date?: string; scope?: "household" | "me"; notes?: string; available_ingredients?: string; days?: number; slot?: MealSlot }>(req);
  await requireConsent(a, user.id, ["ai_processing"]);
  const profile = await loadProfile(a, user.id);
  if (!profile.onboarded_at) throw new HttpError(409, "Finish setting up your profile first.", "not_onboarded");
  const today = localDate(new Date(), profile.timezone);
  const out = await queuePlan(a, user.id, { ...body, date: body.date ?? today, today });
  return json(req, out, 202);
});
