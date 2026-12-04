// Stores a validated IngestPayload for one person, whichever source it came from: the Android
// companion (Health Connect) or a direct connection (WHOOP, Oura). One place for the rules:
// - daily values: a fixed source priority per metric (core/connectors.ts), same source = update;
// - sleep and exercise sessions: an overlapping session from a different app is a duplicate;
// - weigh-ins and home readings: the same value within 10 minutes from another app is a duplicate;
// - re-sent records with the same id update in place.
// Every sync is written to sync_runs so people can see what came in.
import type { Admin } from "./supabase.ts";
import { dedupeMeasurements, dedupeSessions, dedupeVitals, sleepStageMinutes } from "./core/wearables.ts";
import type { IngestPayload, SourceId } from "./core/wearables.ts";
import { preferIncoming } from "./core/connectors.ts";
import { localDate } from "./core/time.ts";

export interface StoreResult {
  records_in: number;
  stored: number;
  duplicates: number;
  lower_priority: number;
}

export function recordCount(d: IngestPayload): number {
  return d.daily.length + d.sleep.length + d.exercise.length + d.weights.length + d.body_fat.length + d.vitals.length;
}

export async function storeIngest(a: Admin, userId: string, d: IngestPayload, o: { source: SourceId; tz: string; deviceId?: string | null }): Promise<StoreResult> {
  const now = new Date().toISOString();
  const { source, tz } = o;
  let duplicates = 0;
  let lowerPriority = 0;
  const check = (r: { error: unknown }) => { if (r.error) throw r.error; };

  // Daily values: last value per (date, metric) in this batch, then source priority against what's stored.
  const daily = new Map<string, (typeof d.daily)[number]>();
  for (const x of d.daily) daily.set(`${x.date}:${x.metric}`, x);
  let dailyStored = 0;
  if (daily.size) {
    const dates = [...new Set([...daily.values()].map((x) => x.date))];
    const { data: existing, error } = await a.from("wearable_daily").select("date, metric, source").eq("user_id", userId).in("date", dates);
    if (error) throw error;
    const have = new Map((existing ?? []).map((e) => [`${e.date}:${e.metric}`, e.source as SourceId]));
    const keep = [...daily.values()].filter((x) => preferIncoming(x.metric, have.get(`${x.date}:${x.metric}`), source));
    lowerPriority += daily.size - keep.length;
    if (keep.length) {
      check(await a.from("wearable_daily").upsert(
        keep.map((x) => ({ user_id: userId, date: x.date, metric: x.metric, value: x.value, source_apps: x.source_apps ?? [], source, device_id: o.deviceId ?? null, synced_at: now })),
        { onConflict: "user_id,date,metric" },
      ));
    }
    dailyStored = keep.length;
  }

  async function sessions<T extends { external_id: string; start: string; end: string; source_app?: string }>(table: "sleep_sessions" | "exercise_sessions", items: T[]): Promise<T[]> {
    if (!items.length) return [];
    const min = items.reduce((m, s) => (s.start < m ? s.start : m), items[0].start);
    const max = items.reduce((m, s) => (s.end > m ? s.end : m), items[0].end);
    const { data: existing, error } = await a.from(table).select("external_id, start_at, end_at, source_app").eq("user_id", userId)
      .gte("end_at", new Date(Date.parse(min) - 86_400_000).toISOString()).lte("start_at", new Date(Date.parse(max) + 86_400_000).toISOString());
    if (error) throw error;
    const { keep, duplicates: dup } = dedupeSessions(
      (existing ?? []).map((e) => ({ external_id: e.external_id, start: e.start_at, end: e.end_at, source_app: e.source_app })),
      items,
    );
    duplicates += dup.length;
    return keep;
  }

  const sleepKeep = await sessions("sleep_sessions", d.sleep);
  if (sleepKeep.length) {
    check(await a.from("sleep_sessions").upsert(sleepKeep.map((s) => ({
      user_id: userId,
      external_id: s.external_id,
      start_at: s.start,
      end_at: s.end,
      sleep_date: localDate(new Date(s.end), tz),
      asleep_minutes: Math.max(0, Math.min(1080, sleepStageMinutes(s))),
      stages: s.stages ?? {},
      source_app: s.source_app ?? null,
    })), { onConflict: "user_id,external_id" }));
  }

  const exKeep = await sessions("exercise_sessions", d.exercise);
  if (exKeep.length) {
    check(await a.from("exercise_sessions").upsert(exKeep.map((e) => ({
      user_id: userId,
      external_id: e.external_id,
      exercise_type: e.type,
      title: e.title ?? null,
      start_at: e.start,
      end_at: e.end,
      session_date: localDate(new Date(e.start), tz),
      duration_min: Math.min(1440, Math.round((Date.parse(e.end) - Date.parse(e.start)) / 60_000)),
      kcal: e.kcal ?? null,
      distance_m: e.distance_m ?? null,
      avg_hr: e.avg_hr ?? null,
      provenance: "wearable",
      source_app: e.source_app ?? null,
    })), { onConflict: "user_id,external_id" }));
  }

  let weightsStored = 0;
  if (d.weights.length) {
    const since = new Date(Date.parse(d.weights.reduce((m, w) => (w.measured_at < m ? w.measured_at : m), d.weights[0].measured_at)) - 86_400_000).toISOString();
    const { data: existing, error } = await a.from("weight_logs").select("external_id, measured_at, weight_kg").eq("user_id", userId).gte("measured_at", since);
    if (error) throw error;
    const keep = dedupeMeasurements(
      (existing ?? []).map((w) => ({ external_id: w.external_id ?? `manual-${w.measured_at}`, measured_at: w.measured_at, value: Number(w.weight_kg) })),
      d.weights,
    );
    duplicates += d.weights.length - keep.length;
    weightsStored = keep.length;
    if (keep.length) {
      check(await a.from("weight_logs").upsert(
        keep.map((w) => ({ user_id: userId, measured_at: w.measured_at, weight_kg: w.value, provenance: "wearable", source_app: w.source_app ?? null, external_id: w.external_id })),
        { onConflict: "user_id,external_id" },
      ));
    }
  }

  // Body fat: latest reading per local day.
  const fat = new Map<string, number>();
  for (const b of [...d.body_fat].sort((x, y) => x.measured_at.localeCompare(y.measured_at))) fat.set(localDate(new Date(b.measured_at), tz), b.value);
  if (fat.size) {
    check(await a.from("wearable_daily").upsert(
      [...fat.entries()].map(([date, value]) => ({ user_id: userId, date, metric: "body_fat_pct", value, source, device_id: o.deviceId ?? null, synced_at: now })),
      { onConflict: "user_id,date,metric" },
    ));
  }

  // Home readings (blood pressure, glucose, temperature) from devices, next to the ones you type in.
  let vitalsStored = 0;
  if (d.vitals.length) {
    const times = d.vitals.map((v) => Date.parse(v.measured_at));
    const { data: existing, error } = await a.from("vitals").select("external_id, source, kind, measured_at, value, value2").eq("user_id", userId)
      .in("kind", [...new Set(d.vitals.map((v) => v.kind))])
      .gte("measured_at", new Date(Math.min(...times) - 3600_000).toISOString()).lte("measured_at", new Date(Math.max(...times) + 3600_000).toISOString());
    if (error) throw error;
    // Rows already stored from this source keep their id, so a re-sync is an update, not a duplicate.
    const keep = dedupeVitals(
      (existing ?? []).map((e) => ({ external_id: e.source === source ? e.external_id : `other:${e.external_id ?? e.measured_at}`, kind: e.kind, measured_at: e.measured_at, value: Number(e.value), value2: e.value2 == null ? null : Number(e.value2) })),
      d.vitals,
    );
    duplicates += d.vitals.length - keep.length;
    vitalsStored = keep.length;
    if (keep.length) {
      check(await a.from("vitals").upsert(keep.map((v) => ({
        user_id: userId, kind: v.kind, measured_at: v.measured_at, value: v.value, value2: v.value2 ?? null, context: v.context ?? null,
        provenance: "wearable", source, external_id: v.external_id,
      })), { onConflict: "user_id,source,external_id" }));
    }
  }

  return {
    records_in: recordCount(d),
    stored: dailyStored + sleepKeep.length + exKeep.length + weightsStored + fat.size + vitalsStored,
    duplicates,
    lower_priority: lowerPriority,
  };
}

export async function recordRun(a: Admin, row: {
  user_id: string; source: SourceId; trigger: "device" | "connect" | "manual" | "scheduled"; status: "ok" | "partial" | "error";
  started_at: string; window_start?: string | null; window_end?: string | null; result?: Partial<StoreResult>; dropped?: number; error?: string | null;
}): Promise<void> {
  const { error } = await a.from("sync_runs").insert({
    user_id: row.user_id, source: row.source, trigger: row.trigger, status: row.status,
    started_at: row.started_at, finished_at: new Date().toISOString(),
    window_start: row.window_start ?? null, window_end: row.window_end ?? null,
    records_in: row.result?.records_in ?? 0, stored: row.result?.stored ?? 0, duplicates: row.result?.duplicates ?? 0,
    lower_priority: row.result?.lower_priority ?? 0, dropped: row.dropped ?? 0,
    error: row.error ? row.error.slice(0, 300) : null,
  });
  if (error) console.error("sync run not recorded", error);
}
