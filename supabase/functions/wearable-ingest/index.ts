// Receives Health Connect data from the Android companion app.
// Auth: a per-device token (only its SHA-256 hash is stored).
// De-duplication: daily aggregates are already de-duplicated by Health
// Connect's own source priority; sessions and weigh-ins written by two apps
// (e.g. Samsung Health and Fitbit) are matched by time overlap.
import { HttpError, json, readJson, serve, sha256Hex } from "../_shared/http.ts";
import { adminClient, hasConsent } from "../_shared/supabase.ts";
import { dedupeMeasurements, dedupeSessions, sleepStageMinutes, validateIngest } from "../_shared/core/wearables.ts";
import { addDays, isValidTimeZone, localDate } from "../_shared/core/time.ts";

serve(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "POST only.");
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (token.length < 30) throw new HttpError(401, "Missing device token.");
  const a = adminClient();
  const { data: device } = await a.from("device_links").select("id, user_id, revoked_at").eq("token_hash", await sha256Hex(token)).maybeSingle();
  if (!device || device.revoked_at) throw new HttpError(401, "This phone is no longer linked. Pair it again from the app.");
  const userId: string = device.user_id;
  if (!(await hasConsent(a, userId, "wearable_sync"))) throw new HttpError(403, "Wearable sync is turned off in the app's privacy settings.", "consent_wearable_sync");

  const parsed = validateIngest(await readJson(req, 5_000_000));
  if (!parsed.ok) throw new HttpError(400, parsed.errors.join(" "));
  const d = parsed.data;
  const tz = isValidTimeZone(d.timezone) ? d.timezone : "Asia/Kolkata";
  const now = new Date().toISOString();
  let duplicates = 0;

  // Daily aggregates: last write wins per (date, metric).
  const daily = new Map<string, (typeof d.daily)[number]>();
  for (const x of d.daily) daily.set(`${x.date}:${x.metric}`, x);
  if (daily.size) {
    const { error } = await a.from("wearable_daily").upsert(
      [...daily.values()].map((x) => ({ user_id: userId, date: x.date, metric: x.metric, value: x.value, source_apps: x.source_apps ?? [], device_id: device.id, synced_at: now })),
      { onConflict: "user_id,date,metric" },
    );
    if (error) throw error;
  }

  async function sessions(table: "sleep_sessions" | "exercise_sessions", items: { external_id: string; start: string; end: string; source_app?: string }[]) {
    if (!items.length) return [] as typeof items;
    const min = items.reduce((m, s) => (s.start < m ? s.start : m), items[0].start);
    const max = items.reduce((m, s) => (s.end > m ? s.end : m), items[0].end);
    const { data: existing } = await a.from(table).select("external_id, start_at, end_at, source_app").eq("user_id", userId)
      .gte("end_at", new Date(Date.parse(min) - 86_400_000).toISOString()).lte("start_at", new Date(Date.parse(max) + 86_400_000).toISOString());
    const { keep, duplicates: dup } = dedupeSessions(
      (existing ?? []).map((e) => ({ external_id: e.external_id, start: e.start_at, end: e.end_at, source_app: e.source_app })),
      items,
    );
    duplicates += dup.length;
    return keep;
  }

  const sleepKeep = await sessions("sleep_sessions", d.sleep);
  if (sleepKeep.length) {
    const rows = d.sleep.filter((s) => sleepKeep.includes(s)).map((s) => ({
      user_id: userId,
      external_id: s.external_id,
      start_at: s.start,
      end_at: s.end,
      sleep_date: localDate(new Date(s.end), tz),
      asleep_minutes: Math.max(0, Math.min(1080, sleepStageMinutes(s))),
      stages: s.stages ?? {},
      source_app: s.source_app ?? null,
    }));
    const { error } = await a.from("sleep_sessions").upsert(rows, { onConflict: "user_id,external_id" });
    if (error) throw error;
  }

  const exKeep = await sessions("exercise_sessions", d.exercise);
  if (exKeep.length) {
    const rows = d.exercise.filter((e) => exKeep.includes(e)).map((e) => ({
      user_id: userId,
      external_id: e.external_id,
      exercise_type: e.type,
      title: e.title ?? null,
      start_at: e.start,
      end_at: e.end,
      session_date: localDate(new Date(e.start), tz),
      duration_min: Math.round((Date.parse(e.end) - Date.parse(e.start)) / 60_000),
      kcal: e.kcal ?? null,
      distance_m: e.distance_m ?? null,
      avg_hr: e.avg_hr ?? null,
      provenance: "wearable",
      source_app: e.source_app ?? null,
    }));
    const { error } = await a.from("exercise_sessions").upsert(rows, { onConflict: "user_id,external_id" });
    if (error) throw error;
  }

  let weightsStored = 0;
  if (d.weights.length) {
    const since = new Date(Date.parse(d.weights.reduce((m, w) => (w.measured_at < m ? w.measured_at : m), d.weights[0].measured_at)) - 86_400_000).toISOString();
    const { data: existing } = await a.from("weight_logs").select("external_id, measured_at, weight_kg").eq("user_id", userId).gte("measured_at", since);
    const keep = dedupeMeasurements(
      (existing ?? []).map((w) => ({ external_id: w.external_id ?? `manual-${w.measured_at}`, measured_at: w.measured_at, value: Number(w.weight_kg) })),
      d.weights,
    );
    duplicates += d.weights.length - keep.length;
    weightsStored = keep.length;
    if (keep.length) {
      const { error } = await a.from("weight_logs").upsert(
        keep.map((w) => ({ user_id: userId, measured_at: w.measured_at, weight_kg: w.value, provenance: "wearable", source_app: w.source_app ?? null, external_id: w.external_id })),
        { onConflict: "user_id,external_id" },
      );
      if (error) throw error;
    }
  }

  // Body fat: latest reading per local day.
  const fat = new Map<string, number>();
  for (const b of [...d.body_fat].sort((x, y) => x.measured_at.localeCompare(y.measured_at))) fat.set(localDate(new Date(b.measured_at), tz), b.value);
  if (fat.size) {
    await a.from("wearable_daily").upsert(
      [...fat.entries()].map(([date, value]) => ({ user_id: userId, date, metric: "body_fat_pct", value, device_id: device.id, synced_at: now })),
      { onConflict: "user_id,date,metric" },
    );
  }

  const stored = daily.size + sleepKeep.length + exKeep.length + weightsStored + fat.size;
  await Promise.all([
    a.from("device_links").update({ last_seen_at: now, app_version: d.app_version ?? null }).eq("id", device.id),
    a.from("wearable_sync_status").upsert({
      user_id: userId,
      device_id: device.id,
      last_sync_at: now,
      granted: d.availability.granted,
      denied: d.availability.denied,
      records_last_sync: stored,
      duplicates_skipped: duplicates,
      last_error: parsed.dropped.length ? `${parsed.dropped.length} values were out of range and ignored` : null,
      updated_at: now,
    }, { onConflict: "user_id" }),
  ]);
  return json(req, { stored, duplicates_skipped: duplicates, dropped: parsed.dropped.length, window_start: addDays(localDate(new Date(), tz), -30) });
});
