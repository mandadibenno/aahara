// Wearable metrics: what Health Connect can provide, validation of the data
// the Android companion sends, and duplicate detection when several apps
// (Samsung Health, Fitbit, Pixel Watch) write overlapping records.

export interface MetricInfo {
  key: string;
  label: string;
  unit: string;
  healthConnect: string | null; // record type, null = not available through Health Connect
  min: number;
  max: number;
  note?: string;
}

export const DAILY_METRICS: MetricInfo[] = [
  { key: "steps", label: "Steps", unit: "steps", healthConnect: "StepsRecord", min: 0, max: 100_000 },
  { key: "distance_m", label: "Distance", unit: "m", healthConnect: "DistanceRecord", min: 0, max: 150_000 },
  { key: "active_kcal", label: "Active calories", unit: "kcal", healthConnect: "ActiveCaloriesBurnedRecord", min: 0, max: 8_000, note: "Wearable estimate" },
  { key: "total_kcal", label: "Total calories burned", unit: "kcal", healthConnect: "TotalCaloriesBurnedRecord", min: 0, max: 12_000, note: "Wearable estimate" },
  { key: "resting_hr", label: "Resting heart rate", unit: "bpm", healthConnect: "RestingHeartRateRecord", min: 25, max: 150 },
  { key: "hr_avg", label: "Average heart rate", unit: "bpm", healthConnect: "HeartRateRecord", min: 25, max: 220 },
  { key: "hr_min", label: "Lowest heart rate", unit: "bpm", healthConnect: "HeartRateRecord", min: 25, max: 220 },
  { key: "hr_max", label: "Highest heart rate", unit: "bpm", healthConnect: "HeartRateRecord", min: 25, max: 230 },
  { key: "hrv_rmssd_ms", label: "Heart rate variability (RMSSD)", unit: "ms", healthConnect: "HeartRateVariabilityRmssdRecord", min: 1, max: 300 },
  { key: "spo2_avg", label: "Blood oxygen", unit: "%", healthConnect: "OxygenSaturationRecord", min: 70, max: 100 },
  { key: "respiratory_rate", label: "Respiratory rate", unit: "breaths/min", healthConnect: "RespiratoryRateRecord", min: 4, max: 60 },
  { key: "sleep_minutes", label: "Sleep", unit: "min", healthConnect: "SleepSessionRecord", min: 0, max: 1_080 },
  { key: "exercise_minutes", label: "Exercise", unit: "min", healthConnect: "ExerciseSessionRecord", min: 0, max: 1_440 },
  { key: "floors", label: "Floors climbed", unit: "floors", healthConnect: "FloorsClimbedRecord", min: 0, max: 500 },
  { key: "bmr_kcal", label: "Basal metabolic rate", unit: "kcal", healthConnect: "BasalMetabolicRateRecord", min: 800, max: 4_000, note: "Device estimate" },
  { key: "vo2max", label: "VO₂ max", unit: "ml/kg/min", healthConnect: "Vo2MaxRecord", min: 10, max: 90, note: "Only if your device writes it" },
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

export interface IngestPayload {
  timezone: string;
  daily: IngestDaily[];
  sleep: IngestSleep[];
  exercise: IngestExercise[];
  weights: IngestMeasurement[];
  body_fat: IngestMeasurement[];
  availability: { granted: string[]; denied: string[] };
  app_version?: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isIso = (s: unknown) => typeof s === "string" && !Number.isNaN(Date.parse(s));
const str = (s: unknown, max = 200) => typeof s === "string" && s.length > 0 && s.length <= max;

export function validateIngest(raw: unknown): { ok: true; data: IngestPayload; dropped: string[] } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const dropped: string[] = [];
  if (!raw || typeof raw !== "object") return { ok: false, errors: ["Body must be a JSON object."] };
  const r = raw as Record<string, unknown>;
  if (!str(r.timezone, 64)) errors.push("timezone is required.");
  const arr = (k: string) => (Array.isArray(r[k]) ? (r[k] as unknown[]) : []);
  if (arr("daily").length > 2000 || arr("sleep").length > 500 || arr("exercise").length > 500) {
    errors.push("Too many records in one sync; send at most 2000 daily values and 500 sessions.");
  }
  if (errors.length) return { ok: false, errors };

  const daily: IngestDaily[] = [];
  for (const d of arr("daily") as IngestDaily[]) {
    const m = METRIC_BY_KEY.get(d?.metric);
    if (!m || !m.healthConnect || !DATE.test(String(d?.date)) || typeof d.value !== "number" || !Number.isFinite(d.value)) {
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
      availability: {
        granted: Array.isArray(av.granted) ? av.granted.filter((s) => str(s, 80)).slice(0, 50) as string[] : [],
        denied: Array.isArray(av.denied) ? av.denied.filter((s) => str(s, 80)).slice(0, 50) as string[] : [],
      },
      app_version: str(r.app_version, 40) ? String(r.app_version) : undefined,
    },
  };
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

export function sleepStageMinutes(s: IngestSleep): number {
  const st = s.stages ?? {};
  const asleep = (st.light ?? 0) + (st.deep ?? 0) + (st.rem ?? 0) + (st.unknown ?? 0);
  return asleep > 0 ? asleep : Math.round((Date.parse(s.end) - Date.parse(s.start)) / 60_000) - (st.awake ?? 0);
}
