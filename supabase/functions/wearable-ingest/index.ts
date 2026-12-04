// Receives Health Connect data from the Android companion app.
// Auth: a per-device token (only its SHA-256 hash is stored).
// Storage, source priority and de-duplication are shared with direct connections (_shared/ingest.ts):
// daily aggregates are already de-duplicated by Health Connect's own source priority; sessions,
// weigh-ins and home readings written by two apps (e.g. Samsung Health and Fitbit) are matched by time.
import { HttpError, json, readJson, serve, sha256Hex } from "../_shared/http.ts";
import { adminClient, hasConsent } from "../_shared/supabase.ts";
import { droppedNote, validateIngest } from "../_shared/core/wearables.ts";
import { addDays, isValidTimeZone, localDate } from "../_shared/core/time.ts";
import { recordRun, storeIngest } from "../_shared/ingest.ts";

serve(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "POST only.");
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (token.length < 30) throw new HttpError(401, "Missing device token.");
  const a = adminClient();
  const { data: device } = await a.from("device_links").select("id, user_id, revoked_at").eq("token_hash", await sha256Hex(token)).maybeSingle();
  if (!device || device.revoked_at) throw new HttpError(401, "This phone is no longer linked. Pair it again from the app.");
  const userId: string = device.user_id;
  if (!(await hasConsent(a, userId, "wearable_sync"))) throw new HttpError(403, "Wearable sync is turned off in the app's privacy settings.", "consent_wearable_sync");

  const started = new Date().toISOString();
  const parsed = validateIngest(await readJson(req, 5_000_000), "health_connect");
  if (!parsed.ok) {
    await recordRun(a, { user_id: userId, source: "health_connect", trigger: "device", status: "error", started_at: started, error: parsed.errors.join(" ") });
    throw new HttpError(400, parsed.errors.join(" "));
  }
  const d = parsed.data;
  const tz = isValidTimeZone(d.timezone) ? d.timezone : "Asia/Kolkata";
  const windowStart = addDays(localDate(new Date(), tz), -30);

  let result;
  try {
    result = await storeIngest(a, userId, d, { source: "health_connect", tz, deviceId: device.id });
  } catch (e) {
    await recordRun(a, { user_id: userId, source: "health_connect", trigger: "device", status: "error", started_at: started, error: "Could not save this sync." });
    throw e;
  }
  const now = new Date().toISOString();
  await Promise.all([
    a.from("device_links").update({ last_seen_at: now, app_version: d.app_version ?? null }).eq("id", device.id),
    a.from("wearable_sync_status").upsert({
      user_id: userId,
      device_id: device.id,
      last_sync_at: now,
      granted: d.availability.granted,
      denied: d.availability.denied,
      records_last_sync: result.stored,
      duplicates_skipped: result.duplicates,
      last_error: parsed.dropped.length ? droppedNote(parsed.dropped.length) : null,
      updated_at: now,
    }, { onConflict: "user_id" }),
    recordRun(a, {
      user_id: userId, source: "health_connect", trigger: "device", status: parsed.dropped.length ? "partial" : "ok", started_at: started,
      window_start: new Date(`${windowStart}T00:00:00Z`).toISOString(), window_end: now, result, dropped: parsed.dropped.length,
      error: parsed.dropped.length ? droppedNote(parsed.dropped.length) : null,
    }),
  ]);
  return json(req, {
    stored: result.stored, duplicates_skipped: result.duplicates, lower_priority: result.lower_priority,
    dropped: parsed.dropped.length, window_start: windowStart,
  });
});
