// Direct connections to wearable services (WHOOP, Oura) and the Apple Health mapping.
//
// Everything here is pure: the provider registry, the OAuth URL, token timing, the incremental sync
// window, source priority, and the mappers that turn each service's own records into the same
// IngestPayload the Android companion sends. Network calls live in _shared/connectors.ts.
//
// Field names follow the providers' published API references (WHOOP developer API v2, Oura API v2
// OpenAPI spec). Values are never estimated: a missing or unscored record is skipped.
import type { IngestDaily, IngestExercise, IngestMeasurement, IngestPayload, IngestSleep, IngestVital, SourceId } from "./wearables.ts";
import { DAILY_METRICS, METRIC_BY_KEY, metricAllowed } from "./wearables.ts";

export type ProviderId = "whoop" | "oura";
export const PROVIDER_IDS: ProviderId[] = ["whoop", "oura"];

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  authUrl: string;
  tokenUrl: string;
  apiBase: string;
  scopes: string[];
  /** Env var prefix for the client id and secret, e.g. WHOOP_CLIENT_ID. */
  env: string;
  /** What this connection brings in, for the connect screen. */
  provides: string[];
  /** WHOOP needs scope=offline on refresh to get a new refresh token back. */
  refreshScope?: string;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  whoop: {
    id: "whoop",
    name: "WHOOP",
    authUrl: "https://api.prod.whoop.com/oauth/oauth2/auth",
    tokenUrl: "https://api.prod.whoop.com/oauth/oauth2/token",
    apiBase: "https://api.prod.whoop.com/developer/v2",
    scopes: ["read:recovery", "read:cycles", "read:workout", "read:sleep", "read:profile", "offline"],
    env: "WHOOP",
    provides: ["Recovery, resting heart rate and HRV", "Sleep with stages", "Workouts and day strain"],
    refreshScope: "offline",
  },
  oura: {
    id: "oura",
    name: "Oura",
    authUrl: "https://cloud.ouraring.com/oauth/authorize",
    tokenUrl: "https://api.ouraring.com/oauth/token",
    apiBase: "https://api.ouraring.com/v2/usercollection",
    scopes: ["personal", "daily", "workout", "spo2"],
    env: "OURA",
    provides: ["Sleep with stages, resting heart rate and HRV", "Readiness and sleep scores", "Steps, calories, workouts and blood oxygen"],
  },
};

export function isProvider(x: unknown): x is ProviderId {
  return typeof x === "string" && (PROVIDER_IDS as string[]).includes(x);
}

/** The provider's consent page. PKCE (S256) is used for both providers. */
export function authorizeUrl(p: ProviderInfo, o: { clientId: string; redirectUri: string; state: string; codeChallenge: string }): string {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: o.clientId,
    redirect_uri: o.redirectUri,
    scope: p.scopes.join(" "),
    state: o.state,
    code_challenge: o.codeChallenge,
    code_challenge_method: "S256",
  });
  return `${p.authUrl}?${q.toString()}`;
}

/** Access-token expiry from expires_in seconds; providers that omit it are treated as one hour. */
export function tokenExpiresAt(nowMs: number, expiresIn: unknown): string {
  const s = typeof expiresIn === "number" && Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600;
  return new Date(nowMs + s * 1000).toISOString();
}

/** Refresh five minutes before expiry. */
export function needsRefresh(expiresAt: string | null, nowMs: number, marginMs = 5 * 60_000): boolean {
  if (!expiresAt) return true;
  return Date.parse(expiresAt) - marginMs <= nowMs;
}

export interface SyncCursor {
  /** End of the last successful sync window. */
  synced_to?: string;
}

/**
 * Incremental window: the first sync reaches back 30 days; later ones start 2 days before the last
 * successful end, because services re-score sleep and recovery after the fact. Never more than
 * 30 days, never in the future.
 */
export function syncWindow(cursor: SyncCursor | null | undefined, now: Date, o: { initialDays?: number; overlapDays?: number } = {}): { start: string; end: string } {
  const initial = o.initialDays ?? 30;
  const overlap = o.overlapDays ?? 2;
  const end = now.getTime();
  const floor = end - initial * 86_400_000;
  const last = cursor?.synced_to ? Date.parse(cursor.synced_to) : NaN;
  const start = Number.isFinite(last) && last <= end ? Math.max(floor, last - overlap * 86_400_000) : floor;
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

/**
 * Which source wins when two write the same daily metric. Health Connect first for movement
 * (it already merges phone and watch); directly connected rings and straps first for heart and
 * sleep, which they measure overnight with their own algorithms. Lower index wins.
 */
const MOVEMENT = new Set(["steps", "distance_m", "active_kcal", "total_kcal", "floors", "exercise_minutes", "bmr_kcal"]);
export function sourceRank(metric: string, source: SourceId): number {
  const order: SourceId[] = MOVEMENT.has(metric) ? ["health_connect", "healthkit", "oura", "whoop"] : ["whoop", "oura", "healthkit", "health_connect"];
  const i = order.indexOf(source);
  return i < 0 ? order.length : i;
}

/** Whether an incoming value should replace what's stored for the same day and metric. */
export function preferIncoming(metric: string, existing: SourceId | null | undefined, incoming: SourceId): boolean {
  if (!existing || existing === incoming) return true;
  return sourceRank(metric, incoming) < sourceRank(metric, existing);
}

/** Plain-language summary of the priority rule, shown on the connections screen. */
export const PRIORITY_NOTE =
  "When two sources record the same thing for a day, Health Connect is used for steps and calories, and a directly connected WHOOP or Oura for sleep, resting heart rate and HRV.";

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** "+05:30" / "-04:00" / "Z" → minutes. Invalid → null. */
export function offsetMinutes(offset: string | null | undefined): number | null {
  if (!offset) return null;
  if (offset === "Z") return 0;
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(offset);
  if (!m) return null;
  const v = Number(m[2]) * 60 + Number(m[3]);
  return v > 14 * 60 ? null : (m[1] === "-" ? -v : v);
}

/** Local calendar date of an instant at a fixed UTC offset. */
export function dateAtOffset(iso: string, offset: string | null | undefined): string | null {
  const ms = Date.parse(iso);
  const off = offsetMinutes(offset);
  if (!Number.isFinite(ms) || off == null) return null;
  return new Date(ms + off * 60_000).toISOString().slice(0, 10);
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const KJ_PER_KCAL = 4.184;

function emptyPayload(timezone: string): IngestPayload {
  return { timezone, daily: [], sleep: [], exercise: [], weights: [], body_fat: [], vitals: [], availability: { granted: [], denied: [] } };
}

/** Adds a daily value only when it's present and inside the metric's plausible range for this source. */
function pushDaily(out: IngestDaily[], source: SourceId, date: string | null, metric: string, value: number | null, app: string) {
  const m = METRIC_BY_KEY.get(metric);
  if (!date || value == null || !m || !metricAllowed(m, source) || value < m.min || value > m.max) return;
  out.push({ date, metric, value: r1(value), source_apps: [app] });
}

function sportName(s: unknown): string {
  const t = typeof s === "string" ? s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") : "";
  return t ? t.slice(0, 64) : "workout";
}

// ---------------------------------------------------------------------------
// WHOOP (developer API v2)
// ---------------------------------------------------------------------------

interface WhoopScored<S> { score_state?: string; score?: S | null }
export interface WhoopSleep extends WhoopScored<{
  stage_summary?: {
    total_in_bed_time_milli?: number; total_awake_time_milli?: number; total_light_sleep_time_milli?: number;
    total_slow_wave_sleep_time_milli?: number; total_rem_sleep_time_milli?: number;
  };
  respiratory_rate?: number;
}> { id: string; cycle_id?: number; start: string; end: string; timezone_offset?: string; nap?: boolean }
export interface WhoopRecovery extends WhoopScored<{
  user_calibrating?: boolean; recovery_score?: number; resting_heart_rate?: number; hrv_rmssd_milli?: number; spo2_percentage?: number;
}> { cycle_id: number; sleep_id?: string }
export interface WhoopWorkout extends WhoopScored<{
  strain?: number; average_heart_rate?: number; max_heart_rate?: number; kilojoule?: number; distance_meter?: number;
}> { id: string; start: string; end: string; timezone_offset?: string; sport_name?: string }
export interface WhoopCycle extends WhoopScored<{ strain?: number; kilojoule?: number; average_heart_rate?: number; max_heart_rate?: number }> {
  id: number; start: string; end?: string | null; timezone_offset?: string;
}

export function mapWhoop(d: { sleep: WhoopSleep[]; recovery: WhoopRecovery[]; workout: WhoopWorkout[]; cycle: WhoopCycle[] }): IngestPayload {
  const out = emptyPayload("UTC");
  const app = "WHOOP";
  const scored = <T extends { score_state?: string; score?: unknown }>(x: T) => x.score_state === "SCORED" && !!x.score;

  // Sleep sessions, dated by the local wake-up day. Main sleeps (not naps) give the night's totals.
  const sleepById = new Map<string, { date: string }>();
  const wakeDateByCycle = new Map<number, string>();
  const nightly = new Map<string, number>();
  for (const s of d.sleep ?? []) {
    if (!scored(s) || !s.id || !s.start || !s.end) continue;
    const st = s.score!.stage_summary ?? {};
    const min = (x: unknown) => (num(x) == null ? undefined : Math.round(num(x)! / 60_000));
    const stages = { awake: min(st.total_awake_time_milli), light: min(st.total_light_sleep_time_milli), deep: min(st.total_slow_wave_sleep_time_milli), rem: min(st.total_rem_sleep_time_milli) };
    out.sleep.push({ external_id: `whoop-sleep-${s.id}`, start: s.start, end: s.end, stages: Object.fromEntries(Object.entries(stages).filter(([, v]) => v != null)), source_app: app });
    const date = dateAtOffset(s.end, s.timezone_offset);
    if (!date) continue;
    sleepById.set(s.id, { date });
    if (s.nap) continue;
    if (s.cycle_id != null) wakeDateByCycle.set(s.cycle_id, date);
    const asleep = (stages.light ?? 0) + (stages.deep ?? 0) + (stages.rem ?? 0);
    nightly.set(date, (nightly.get(date) ?? 0) + asleep);
    pushDaily(out.daily, "whoop", date, "respiratory_rate", num(s.score!.respiratory_rate), app);
  }
  for (const [date, minutes] of nightly) if (minutes > 0) pushDaily(out.daily, "whoop", date, "sleep_minutes", minutes, app);

  // Recovery belongs to the morning you woke up; unlinked recoveries wait for a later sync.
  for (const r of d.recovery ?? []) {
    if (!scored(r)) continue;
    const date = (r.sleep_id && sleepById.get(r.sleep_id)?.date) || wakeDateByCycle.get(r.cycle_id) || null;
    const s = r.score!;
    pushDaily(out.daily, "whoop", date, "recovery_score", num(s.recovery_score), app);
    pushDaily(out.daily, "whoop", date, "resting_hr", num(s.resting_heart_rate), app);
    pushDaily(out.daily, "whoop", date, "hrv_rmssd_ms", num(s.hrv_rmssd_milli), app);
    pushDaily(out.daily, "whoop", date, "spo2_avg", num(s.spo2_percentage), app);
  }

  // A cycle runs from falling asleep to falling asleep; its day is the day you woke into.
  // Only finished cycles give day totals, so a half-day isn't stored as a whole one.
  for (const c of d.cycle ?? []) {
    if (!scored(c) || !c.end) continue;
    const date = wakeDateByCycle.get(c.id) ?? dateAtOffset(new Date(Date.parse(c.start) + 12 * 3600_000).toISOString(), c.timezone_offset);
    const s = c.score!;
    pushDaily(out.daily, "whoop", date, "day_strain", num(s.strain), app);
    const kj = num(s.kilojoule);
    pushDaily(out.daily, "whoop", date, "total_kcal", kj == null ? null : kj / KJ_PER_KCAL, app);
    pushDaily(out.daily, "whoop", date, "hr_avg", num(s.average_heart_rate), app);
    pushDaily(out.daily, "whoop", date, "hr_max", num(s.max_heart_rate), app);
  }

  for (const w of d.workout ?? []) {
    if (!scored(w) || !w.id || !w.start || !w.end || Date.parse(w.end) < Date.parse(w.start)) continue;
    const s = w.score!;
    const kj = num(s.kilojoule);
    out.exercise.push({
      external_id: `whoop-workout-${w.id}`,
      type: sportName(w.sport_name),
      title: w.sport_name ? String(w.sport_name).slice(0, 80) : null,
      start: w.start,
      end: w.end,
      kcal: kj == null ? null : Math.round(kj / KJ_PER_KCAL),
      distance_m: num(s.distance_meter) == null ? null : Math.round(num(s.distance_meter)!),
      avg_hr: num(s.average_heart_rate),
      source_app: app,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Oura (API v2)
// ---------------------------------------------------------------------------

export interface OuraDailyActivity { day: string; steps?: number; active_calories?: number; total_calories?: number }
export interface OuraSleep {
  id: string; day: string; type?: string | null; bedtime_start: string; bedtime_end: string;
  total_sleep_duration?: number | null; awake_time?: number | null; light_sleep_duration?: number | null;
  deep_sleep_duration?: number | null; rem_sleep_duration?: number | null;
  lowest_heart_rate?: number | null; average_hrv?: number | null; average_breath?: number | null;
}
export interface OuraDailyScore { day: string; score?: number | null }
export interface OuraDailySpo2 { day: string; spo2_percentage?: { average?: number | null } | null }
export interface OuraWorkout {
  id: string; activity?: string; calories?: number | null; distance?: number | null; start_datetime: string; end_datetime: string; label?: string | null;
}

export function mapOura(d: {
  daily_activity: OuraDailyActivity[]; sleep: OuraSleep[]; daily_readiness: OuraDailyScore[]; daily_sleep: OuraDailyScore[];
  daily_spo2: OuraDailySpo2[]; workout: OuraWorkout[];
}): IngestPayload {
  const out = emptyPayload("UTC");
  const app = "Oura";
  const DAY = /^\d{4}-\d{2}-\d{2}$/;

  for (const a of d.daily_activity ?? []) {
    if (!DAY.test(a.day)) continue;
    pushDaily(out.daily, "oura", a.day, "steps", num(a.steps), app);
    pushDaily(out.daily, "oura", a.day, "active_kcal", num(a.active_calories), app);
    pushDaily(out.daily, "oura", a.day, "total_kcal", num(a.total_calories), app);
  }

  // Sleep periods: "deleted" and "rest" are not sleep. The night's main period ("long_sleep",
  // longest first) gives resting heart rate (Oura's lowest heart rate), HRV and breathing rate.
  const totals = new Map<string, number>();
  const main = new Map<string, OuraSleep>();
  for (const s of d.sleep ?? []) {
    const type = s.type ?? "sleep";
    if (!s.id || !DAY.test(s.day) || type === "deleted" || type === "rest" || !s.bedtime_start || !s.bedtime_end) continue;
    const m = (x: number | null | undefined) => (num(x) == null ? undefined : Math.round(num(x)! / 60));
    const stages = { awake: m(s.awake_time), light: m(s.light_sleep_duration), deep: m(s.deep_sleep_duration), rem: m(s.rem_sleep_duration) };
    out.sleep.push({ external_id: `oura-sleep-${s.id}`, start: s.bedtime_start, end: s.bedtime_end, stages: Object.fromEntries(Object.entries(stages).filter(([, v]) => v != null)), source_app: app });
    if (type === "late_nap") continue;
    const total = num(s.total_sleep_duration);
    if (total != null) totals.set(s.day, (totals.get(s.day) ?? 0) + total / 60);
    if (type === "long_sleep" && (!main.has(s.day) || (num(main.get(s.day)!.total_sleep_duration) ?? 0) < (total ?? 0))) main.set(s.day, s);
  }
  for (const [day, minutes] of totals) if (minutes > 0) pushDaily(out.daily, "oura", day, "sleep_minutes", Math.round(minutes), app);
  for (const [day, s] of main) {
    pushDaily(out.daily, "oura", day, "resting_hr", num(s.lowest_heart_rate), app);
    pushDaily(out.daily, "oura", day, "hrv_rmssd_ms", num(s.average_hrv), app);
    pushDaily(out.daily, "oura", day, "respiratory_rate", num(s.average_breath), app);
  }

  for (const r of d.daily_readiness ?? []) if (DAY.test(r.day)) pushDaily(out.daily, "oura", r.day, "readiness_score", num(r.score), app);
  for (const r of d.daily_sleep ?? []) if (DAY.test(r.day)) pushDaily(out.daily, "oura", r.day, "sleep_score", num(r.score), app);
  // Oura reports 0 when it couldn't measure; the range check drops it.
  for (const r of d.daily_spo2 ?? []) if (DAY.test(r.day)) pushDaily(out.daily, "oura", r.day, "spo2_avg", num(r.spo2_percentage?.average), app);

  for (const w of d.workout ?? []) {
    if (!w.id || !w.start_datetime || !w.end_datetime || Date.parse(w.end_datetime) < Date.parse(w.start_datetime)) continue;
    out.exercise.push({
      external_id: `oura-workout-${w.id}`,
      type: sportName(w.activity),
      title: (w.label || w.activity || null)?.toString().slice(0, 80) ?? null,
      start: w.start_datetime,
      end: w.end_datetime,
      kcal: num(w.calories) == null ? null : Math.round(num(w.calories)!),
      distance_m: num(w.distance) == null ? null : Math.round(num(w.distance)!),
      avg_hr: null,
      source_app: app,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Apple Health (HealthKit) — mapping only. There is no iPhone app yet to read HealthKit, which
// needs a native iOS build and a paid Apple Developer membership; this is the server-side half,
// so the same storage, priority and de-duplication apply when one exists.
// ---------------------------------------------------------------------------

export interface HKSample {
  uuid: string;
  type: string; // HKQuantityTypeIdentifier… / HKCategoryTypeIdentifier… / HKCorrelationTypeIdentifier…
  start: string;
  end: string;
  value?: number;
  unit?: string;
  /** Blood pressure correlation: systolic and diastolic in mmHg. */
  systolic?: number;
  diastolic?: number;
  /** HKMetadataKeyBloodGlucoseMealTime: 1 = before a meal, 2 = after a meal. */
  mealTime?: 1 | 2;
  source?: string;
}

type DailyRule = { metric: string; unit: string; agg: "sum" | "avg"; scale?: number };
/** HealthKit quantity types with the exact unit expected; anything else is dropped rather than converted by guesswork. */
export const HEALTHKIT_DAILY: Record<string, DailyRule> = {
  HKQuantityTypeIdentifierStepCount: { metric: "steps", unit: "count", agg: "sum" },
  HKQuantityTypeIdentifierDistanceWalkingRunning: { metric: "distance_m", unit: "m", agg: "sum" },
  HKQuantityTypeIdentifierActiveEnergyBurned: { metric: "active_kcal", unit: "kcal", agg: "sum" },
  HKQuantityTypeIdentifierBasalEnergyBurned: { metric: "bmr_kcal", unit: "kcal", agg: "sum" },
  HKQuantityTypeIdentifierFlightsClimbed: { metric: "floors", unit: "count", agg: "sum" },
  HKQuantityTypeIdentifierRestingHeartRate: { metric: "resting_hr", unit: "count/min", agg: "avg" },
  HKQuantityTypeIdentifierOxygenSaturation: { metric: "spo2_avg", unit: "%", agg: "avg", scale: 100 },
  HKQuantityTypeIdentifierRespiratoryRate: { metric: "respiratory_rate", unit: "count/min", agg: "avg" },
  HKQuantityTypeIdentifierVO2Max: { metric: "vo2max", unit: "ml/kg*min", agg: "avg" },
};
// Apple records HRV as SDNN, not RMSSD; the two aren't interchangeable, so it isn't mapped.

const SLEEP_STAGE: Record<number, keyof NonNullable<IngestSleep["stages"]> | null> = { 0: null, 1: "unknown", 2: "awake", 3: "light", 4: "deep", 5: "rem" };

/** Maps HealthKit samples to an IngestPayload, with local dates in the given IANA time zone. */
export function mapHealthKit(samples: HKSample[], timezone: string, localDate: (d: Date, tz: string) => string): IngestPayload {
  const out = emptyPayload(timezone);
  const acc = new Map<string, { rule: DailyRule; sum: number; n: number; apps: Set<string> }>();
  const sleepStages: { start: number; end: number; stage: number; source: string }[] = [];

  for (const s of samples ?? []) {
    if (!s?.uuid || !Number.isFinite(Date.parse(s.start)) || !Number.isFinite(Date.parse(s.end))) continue;
    const app = (s.source ?? "Apple Health").slice(0, 80);
    const rule = HEALTHKIT_DAILY[s.type];
    if (rule) {
      if (s.unit !== rule.unit || num(s.value) == null) continue;
      const date = localDate(new Date(s.start), timezone);
      const key = `${date}|${rule.metric}`;
      const a = acc.get(key) ?? { rule, sum: 0, n: 0, apps: new Set<string>() };
      a.sum += s.value! * (rule.scale ?? 1);
      a.n += 1;
      a.apps.add(app);
      acc.set(key, a);
      continue;
    }
    switch (s.type) {
      case "HKQuantityTypeIdentifierBodyMass":
        if (s.unit === "kg" && num(s.value) != null) out.weights.push({ external_id: `hk-${s.uuid}`, measured_at: s.start, value: r1(s.value!), source_app: app });
        break;
      case "HKQuantityTypeIdentifierBodyFatPercentage":
        if (s.unit === "%" && num(s.value) != null) out.body_fat.push({ external_id: `hk-${s.uuid}`, measured_at: s.start, value: r1(s.value! * 100), source_app: app });
        break;
      case "HKCorrelationTypeIdentifierBloodPressure":
        if (num(s.systolic) != null && num(s.diastolic) != null) {
          out.vitals.push({ external_id: `hk-${s.uuid}`, kind: "bp", measured_at: s.start, value: Math.round(s.systolic!), value2: Math.round(s.diastolic!), source_app: app });
        }
        break;
      case "HKQuantityTypeIdentifierBloodGlucose":
        if (s.unit === "mg/dL" && num(s.value) != null) {
          out.vitals.push({ external_id: `hk-${s.uuid}`, kind: "glucose", measured_at: s.start, value: Math.round(s.value!), context: s.mealTime === 1 ? "before_meal" : s.mealTime === 2 ? "after_meal" : null, source_app: app });
        }
        break;
      case "HKQuantityTypeIdentifierBodyTemperature":
        if (s.unit === "degC" && num(s.value) != null) out.vitals.push({ external_id: `hk-${s.uuid}`, kind: "temperature", measured_at: s.start, value: r1(s.value!), source_app: app });
        break;
      case "HKCategoryTypeIdentifierSleepAnalysis":
        if (num(s.value) != null && s.value! in SLEEP_STAGE) sleepStages.push({ start: Date.parse(s.start), end: Date.parse(s.end), stage: s.value!, source: app });
        break;
    }
  }

  for (const [key, a] of acc) {
    const [date, metric] = key.split("|");
    pushDaily(out.daily, "healthkit", date, metric, a.rule.agg === "sum" ? a.sum : a.sum / a.n, [...a.apps][0]);
  }

  // Sleep: stage samples from one source, with gaps under an hour, form one session.
  const bySource = new Map<string, typeof sleepStages>();
  for (const st of sleepStages) bySource.set(st.source, [...(bySource.get(st.source) ?? []), st]);
  const nights = new Map<string, number>();
  for (const [source, list] of bySource) {
    list.sort((x, y) => x.start - y.start);
    let cur: typeof list = [];
    const flush = () => {
      if (!cur.length) return;
      const stages: Record<string, number> = {};
      for (const st of cur) {
        const k = SLEEP_STAGE[st.stage];
        if (k) stages[k] = (stages[k] ?? 0) + Math.round((st.end - st.start) / 60_000);
      }
      const start = new Date(cur[0].start).toISOString();
      const end = new Date(Math.max(...cur.map((c) => c.end))).toISOString();
      const asleep = (stages.light ?? 0) + (stages.deep ?? 0) + (stages.rem ?? 0) + (stages.unknown ?? 0);
      if (asleep > 0) {
        out.sleep.push({ external_id: `hk-sleep-${source}-${start}`.slice(0, 200), start, end, stages, source_app: source });
        const date = localDate(new Date(end), timezone);
        nights.set(date, Math.max(nights.get(date) ?? 0, asleep));
      }
      cur = [];
    };
    for (const st of list) {
      const lastEnd = cur.length ? Math.max(...cur.map((c) => c.end)) : null;
      if (lastEnd != null && st.start - lastEnd > 3600_000) flush();
      cur.push(st);
    }
    flush();
  }
  for (const [date, minutes] of nights) pushDaily(out.daily, "healthkit", date, "sleep_minutes", minutes, "Apple Health");
  return out;
}

/** Every daily metric a source can send, for documentation and the connect screen. */
export function metricsFor(source: SourceId): string[] {
  return DAILY_METRICS.filter((m) => metricAllowed(m, source)).map((m) => m.label);
}

export type { IngestExercise, IngestMeasurement, IngestVital };
