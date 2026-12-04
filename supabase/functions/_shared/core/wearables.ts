// Wearable metrics: what each source can provide, validation of incoming data
// (the Android companion, and direct connections such as WHOOP and Oura), and
// duplicate detection when several apps write overlapping records.

/** Where a reading came from. Health Connect is the Android phone; the rest are direct connections. */
export type SourceId = "health_connect" | "whoop" | "oura" | "healthkit";
export const SOURCE_LABEL: Record<SourceId, string> = { health_connect: "Health Connect", whoop: "WHOOP", oura: "Oura", healthkit: "Apple Health" };

export interface MetricInfo {
  key: string;
  label: string;
  unit: string;
  healthConnect: string | null; // record type, null = not available through Health Connect
  /** Direct connections that provide this metric. */
  providers?: SourceId[];
  min: number;
  max: number;
  note?: string;
}

export const DAILY_METRICS: MetricInfo[] = [
  { key: "steps", label: "Steps", unit: "steps", healthConnect: "StepsRecord", providers: ["oura", "healthkit"], min: 0, max: 100_000 },
  { key: "distance_m", label: "Distance", unit: "m", healthConnect: "DistanceRecord", providers: ["healthkit"], min: 0, max: 150_000 },
  { key: "active_kcal", label: "Active calories", unit: "kcal", healthConnect: "ActiveCaloriesBurnedRecord", providers: ["oura", "healthkit"], min: 0, max: 8_000, note: "Wearable estimate" },
  { key: "total_kcal", label: "Total calories burned", unit: "kcal", healthConnect: "TotalCaloriesBurnedRecord", providers: ["oura", "whoop"], min: 0, max: 12_000, note: "Wearable estimate" },
  { key: "resting_hr", label: "Resting heart rate", unit: "bpm", healthConnect: "RestingHeartRateRecord", providers: ["whoop", "oura", "healthkit"], min: 25, max: 150 },
  { key: "hr_avg", label: "Average heart rate", unit: "bpm", healthConnect: "HeartRateRecord", providers: ["whoop"], min: 25, max: 220 },
  { key: "hr_min", label: "Lowest heart rate", unit: "bpm", healthConnect: "HeartRateRecord", min: 25, max: 220 },
  { key: "hr_max", label: "Highest heart rate", unit: "bpm", healthConnect: "HeartRateRecord", providers: ["whoop"], min: 25, max: 230 },
  { key: "hrv_rmssd_ms", label: "Heart rate variability (RMSSD)", unit: "ms", healthConnect: "HeartRateVariabilityRmssdRecord", providers: ["whoop", "oura"], min: 1, max: 300 },
  { key: "spo2_avg", label: "Blood oxygen", unit: "%", healthConnect: "OxygenSaturationRecord", providers: ["whoop", "oura", "healthkit"], min: 70, max: 100 },
  { key: "respiratory_rate", label: "Respiratory rate", unit: "breaths/min", healthConnect: "RespiratoryRateRecord", providers: ["whoop", "oura", "healthkit"], min: 4, max: 60 },
  { key: "sleep_minutes", label: "Sleep", unit: "min", healthConnect: "SleepSessionRecord", providers: ["whoop", "oura", "healthkit"], min: 0, max: 1_080 },
  { key: "exercise_minutes", label: "Exercise", unit: "min", healthConnect: "ExerciseSessionRecord", min: 0, max: 1_440 },
  { key: "floors", label: "Floors climbed", unit: "floors", healthConnect: "FloorsClimbedRecord", providers: ["healthkit"], min: 0, max: 500 },
  { key: "bmr_kcal", label: "Basal metabolic rate", unit: "kcal", healthConnect: "BasalMetabolicRateRecord", providers: ["healthkit"], min: 800, max: 4_000, note: "Device estimate" },
  { key: "vo2max", label: "VO₂ max", unit: "ml/kg/min", healthConnect: "Vo2MaxRecord", providers: ["healthkit"], min: 10, max: 90, note: "Only if your device writes it" },
  { key: "recovery_score", label: "WHOOP recovery", unit: "%", healthConnect: null, providers: ["whoop"], min: 0, max: 100, note: "WHOOP's own score" },
  { key: "day_strain", label: "WHOOP day strain", unit: "0-21", healthConnect: null, providers: ["whoop"], min: 0, max: 21, note: "WHOOP's own score" },
  { key: "readiness_score", label: "Oura readiness", unit: "score", healthConnect: null, providers: ["oura"], min: 0, max: 100, note: "Oura's own score" },
  { key: "sleep_score", label: "Oura sleep score", unit: "score", healthConnect: null, providers: ["oura"], min: 0, max: 100, note: "Oura's own score" },
  {
    key: "stress",
    label: "Stress",
    unit: "score",
    healthConnect: null,
    min: 0,
    max: 100,
    note: "Samsung's stress score and Fitbit's stress management score are not shared to Health Connect, so they can't be read.",
  },
];

export const METRIC_BY_KEY = new Map(DAILY_METRICS.map((m) => [m.key, m]));

/** Whether a source may send this metric. */
export function metricAllowed(m: MetricInfo, source: SourceId): boolean {
  return source === "health_connect" ? m.healthConnect != null : (m.providers ?? []).includes(source);
}

export interface IngestDaily {
  date: string;
  metric: string;
  value: number;
  source_apps?: string[];
}

export interface IngestSleep {
  external_id: string;
  start: string;
  end: string;
  stages?: Partial<Record<"awake" | "light" | "deep" | "rem" | "unknown", number>>;
  source_app?: string;
}

export interface IngestExercise {
  external_id: string;
  type: string;
  start: string;
  end: string;
  title?: string | null;
  kcal?: number | null;
  distance_m?: number | null;
  avg_hr?: number | null;
  source_app?: string;
}

export interface IngestMeasurement {
  external_id: string;
  measured_at: string;
  value: number;
  source_app?: string;
}

/** A single home reading from a device: blood pressure (mmHg), glucose (mg/dL) or body temperature (°C). */
export interface IngestVital {
  external_id: string;
  kind: "bp" | "glucose" | "temperature";
  measured_at: string;
  value: number;
  value2?: number | null;
  context?: "fasting" | "before_meal" | "after_meal" | "random" | null;
  source_app?: string;
}

export interface IngestPayload {
  timezone: string;
  daily: IngestDaily[];
  sleep: IngestSleep[];
  exercise: IngestExercise[];
  weights: IngestMeasurement[];
  body_fat: IngestMeasurement[];
  vitals: IngestVital[];
  availability: { granted: string[]; denied: string[] };
  app_version?: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isIso = (s: unknown) => typeof s === "string" && !Number.isNaN(Date.parse(s));
const str = (s: unknown, max = 200) => typeof s === "string" && s.length > 0 && s.length <= max;

/** Same plausible ranges as the vitals table. */
export function vitalPlausible(v: Pick<IngestVital, "kind" | "value" | "value2">): boolean {
  const n = (x: unknown) => typeof x === "number" && Number.isFinite(x);
  if (!n(v.value)) return false;
  if (v.kind === "bp") return n(v.value2) && v.value >= 60 && v.value <= 280 && v.value2! >= 30 && v.value2! <= 180 && v.value > v.value2!;
  if (v.value2 != null) return false;
  if (v.kind === "glucose") return v.value >= 20 && v.value <= 700;
  if (v.kind === "temperature") return v.value >= 34 && v.value <= 43;
  return false;
}

export function validateIngest(raw: unknown, source: SourceId = "health_connect"): { ok: true; data: IngestPayload; dropped: string[] } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const dropped: string[] = [];
  if (!raw || typeof raw !== "object") return { ok: false, errors: ["Body must be a JSON object."] };
  const r = raw as Record<string, unknown>;
  if (!str(r.timezone, 64)) errors.push("timezone is required.");
  const arr = (k: string) => (Array.isArray(r[k]) ? (r[k] as unknown[]) : []);
  if (arr("daily").length > 2000 || arr("sleep").length > 500 || arr("exercise").length > 500 || arr("vitals").length > 2000) {
    errors.push("Too many records in one sync; send at most 2000 daily values, 2000 readings and 500 sessions.");
  }
  if (errors.length) return { ok: false, errors };

  const daily: IngestDaily[] = [];
  for (const d of arr("daily") as IngestDaily[]) {
    const m = METRIC_BY_KEY.get(d?.metric);
    if (!m || !metricAllowed(m, source) || !DATE.test(String(d?.date)) || typeof d.value !== "number" || !Number.isFinite(d.value)) {
      dropped.push(`daily:${d?.metric}:${d?.date}`);
      continue;
    }
    if (d.value < m.min || d.value > m.max) {
      dropped.push(`out-of-range:${d.metric}:${d.value}`);
      continue;
    }
    daily.push({ date: d.date, metric: d.metric, value: d.value, source_apps: (d.source_apps ?? []).filter((s) => str(s)).slice(0, 10) });
  }
  const sleep = (arr("sleep") as IngestSleep[]).filter((s) => {
    const ok = str(s?.external_id) && isIso(s.start) && isIso(s.end) && Date.parse(s.end) > Date.parse(s.start) &&
      Date.parse(s.end) - Date.parse(s.start) <= 18 * 3600_000;
    if (!ok) dropped.push(`sleep:${s?.external_id}`);
    return ok;
  });
  const exercise = (arr("exercise") as IngestExercise[]).filter((e) => {
    const ok = str(e?.external_id) && str(e.type, 64) && isIso(e.start) && isIso(e.end) && Date.parse(e.end) >= Date.parse(e.start);
    if (!ok) dropped.push(`exercise:${e?.external_id}`);
    return ok;
  });
  const measurement = (key: string, lo: number, hi: number) =>
    (arr(key) as IngestMeasurement[]).filter((w) => {
      const ok = str(w?.external_id) && isIso(w.measured_at) && typeof w.value === "number" && w.value >= lo && w.value <= hi;
      if (!ok) dropped.push(`${key}:${w?.external_id}`);
      return ok;
    });
  const round1 = (x: number) => Math.round(x * 10) / 10;
  const vitals = (arr("vitals") as IngestVital[]).filter((v) => {
    const ok = str(v?.external_id) && ["bp", "glucose", "temperature"].includes(v.kind) && isIso(v.measured_at) &&
      Date.parse(v.measured_at) <= Date.now() + 3600_000 && vitalPlausible(v) &&
      (v.context == null || (v.kind === "glucose" && ["fasting", "before_meal", "after_meal", "random"].includes(v.context)));
    if (!ok) dropped.push(`vitals:${v?.kind}:${v?.external_id}`);
    return ok;
  }).map((v) => ({
    external_id: v.external_id, kind: v.kind, measured_at: v.measured_at, value: round1(v.value),
    value2: v.kind === "bp" ? round1(v.value2!) : null, context: v.kind === "glucose" ? v.context ?? null : null,
    source_app: str(v.source_app) ? v.source_app : undefined,
  }));
  const av = (r.availability ?? {}) as { granted?: unknown; denied?: unknown };
  return {
    ok: true,
    dropped,
    data: {
      timezone: String(r.timezone),
      daily,
      sleep,
      exercise,
      weights: measurement("weights", 20, 350),
      body_fat: measurement("body_fat", 3, 70),
      vitals,
      availability: {
        granted: Array.isArray(av.granted) ? av.granted.filter((s) => str(s, 80)).slice(0, 50) as string[] : [],
        denied: Array.isArray(av.denied) ? av.denied.filter((s) => str(s, 80)).slice(0, 50) as string[] : [],
      },
      app_version: str(r.app_version, 40) ? String(r.app_version) : undefined,
    },
  };
}

/** "3 values were out of range and ignored" (singular when 1). */
export function droppedNote(n: number): string {
  return n === 1 ? "1 value was out of range and ignored" : `${n} values were out of range and ignored`;
}

/** Fraction of the shorter interval covered by the overlap (0-1). */
export function overlapRatio(aStart: string, aEnd: string, bStart: string, bEnd: string): number {
  const s = Math.max(Date.parse(aStart), Date.parse(bStart));
  const e = Math.min(Date.parse(aEnd), Date.parse(bEnd));
  const shorter = Math.min(Date.parse(aEnd) - Date.parse(aStart), Date.parse(bEnd) - Date.parse(bStart));
  if (e <= s || shorter <= 0) return 0;
  return (e - s) / shorter;
}

/**
 * Sessions (sleep or exercise) to keep: drops an incoming session that
 * overlaps an already-stored session from a *different* app by more than half,
 * which is how the same night shows up from Samsung Health and Fitbit.
 * Re-sent sessions from the same app are updates, keyed by external_id.
 */
export function dedupeSessions<T extends { external_id: string; start: string; end: string; source_app?: string }>(
  existing: { external_id: string; start: string; end: string; source_app?: string | null }[],
  incoming: T[],
): { keep: T[]; duplicates: T[] } {
  const keep: T[] = [];
  const duplicates: T[] = [];
  const pool = [...existing];
  for (const s of incoming) {
    const dup = pool.some(
      (e) => e.external_id !== s.external_id && (e.source_app ?? "") !== (s.source_app ?? "") &&
        overlapRatio(e.start, e.end, s.start, s.end) > 0.5,
    );
    if (dup) duplicates.push(s);
    else {
      keep.push(s);
      pool.push(s);
    }
  }
  return { keep, duplicates };
}

/** Same weigh-in written by two apps: within 10 minutes and 0.2 kg. */
export function dedupeMeasurements<T extends { external_id: string; measured_at: string; value: number }>(
  existing: { external_id: string; measured_at: string; value: number }[],
  incoming: T[],
  tolerance = 0.2,
): T[] {
  const pool = [...existing];
  const out: T[] = [];
  for (const m of incoming) {
    const dup = pool.some(
      (e) => e.external_id !== m.external_id &&
        Math.abs(Date.parse(e.measured_at) - Date.parse(m.measured_at)) <= 10 * 60_000 &&
        Math.abs(e.value - m.value) <= tolerance,
    );
    if (!dup) {
      out.push(m);
      pool.push(m);
    }
  }
  return out;
}

/**
 * Device readings to keep: drops an incoming reading that matches an already-stored one of the same
 * kind within 10 minutes and a small tolerance (the same cuff reading written by two apps, or a
 * reading you also typed in). Re-sent readings with the same id are updates.
 */
export function dedupeVitals<T extends { external_id: string; kind: string; measured_at: string; value: number; value2?: number | null }>(
  existing: { external_id: string | null; kind: string; measured_at: string; value: number; value2?: number | null }[],
  incoming: T[],
): T[] {
  const tol: Record<string, number> = { bp: 2, glucose: 2, temperature: 0.1 };
  const pool: typeof existing = [...existing];
  const out: T[] = [];
  for (const v of incoming) {
    const t = tol[v.kind] ?? 0;
    const dup = pool.some((e) => e.external_id !== v.external_id && e.kind === v.kind &&
      Math.abs(Date.parse(e.measured_at) - Date.parse(v.measured_at)) <= 10 * 60_000 &&
      Math.abs(Number(e.value) - v.value) <= t && Math.abs(Number(e.value2 ?? 0) - Number(v.value2 ?? 0)) <= t);
    if (!dup) {
      out.push(v);
      pool.push(v);
    }
  }
  return out;
}

export function sleepStageMinutes(s: IngestSleep): number {
  const st = s.stages ?? {};
  const asleep = (st.light ?? 0) + (st.deep ?? 0) + (st.rem ?? 0) + (st.unknown ?? 0);
  return asleep > 0 ? asleep : Math.round((Date.parse(s.end) - Date.parse(s.start)) / 60_000) - (st.awake ?? 0);
}
