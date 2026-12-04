import { describe, expect, it } from "vitest";
import {
  authorizeUrl, dateAtOffset, mapHealthKit, mapOura, mapWhoop, needsRefresh, offsetMinutes, preferIncoming, PROVIDERS, syncWindow, tokenExpiresAt,
} from "./connectors.ts";
import { dedupeVitals, validateIngest } from "./wearables.ts";
import { localDate } from "./time.ts";

describe("oauth helpers", () => {
  it("builds the consent URL with PKCE and the provider's scopes", () => {
    const u = new URL(authorizeUrl(PROVIDERS.whoop, { clientId: "cid", redirectUri: "https://x.supabase.co/functions/v1/connect-callback", state: "s".repeat(32), codeChallenge: "abc" }));
    expect(u.origin + u.pathname).toBe("https://api.prod.whoop.com/oauth/oauth2/auth");
    expect(u.searchParams.get("scope")).toContain("offline");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("redirect_uri")).toBe("https://x.supabase.co/functions/v1/connect-callback");
  });
  it("refreshes five minutes before expiry", () => {
    const now = Date.parse("2026-12-04T10:00:00Z");
    expect(needsRefresh(tokenExpiresAt(now, 3600), now)).toBe(false);
    expect(needsRefresh(tokenExpiresAt(now, 200), now)).toBe(true);
    expect(needsRefresh(null, now)).toBe(true);
    expect(tokenExpiresAt(now, "bad")).toBe("2026-12-04T11:00:00.000Z");
  });
});

describe("sync window", () => {
  const now = new Date("2026-12-04T10:00:00Z");
  it("reaches back 30 days the first time", () => {
    expect(syncWindow(null, now)).toEqual({ start: "2026-11-04T10:00:00.000Z", end: now.toISOString() });
  });
  it("overlaps the last sync by 2 days, but never past 30 days", () => {
    expect(syncWindow({ synced_to: "2026-12-03T10:00:00Z" }, now).start).toBe("2026-12-01T10:00:00.000Z");
    expect(syncWindow({ synced_to: "2026-01-01T00:00:00Z" }, now).start).toBe("2026-11-04T10:00:00.000Z");
    expect(syncWindow({ synced_to: "2027-01-01T00:00:00Z" }, now).start).toBe("2026-11-04T10:00:00.000Z");
  });
});

describe("source priority", () => {
  it("prefers Health Connect for movement and connected wearables for heart and sleep", () => {
    expect(preferIncoming("steps", "health_connect", "oura")).toBe(false);
    expect(preferIncoming("steps", "oura", "health_connect")).toBe(true);
    expect(preferIncoming("resting_hr", "health_connect", "whoop")).toBe(true);
    expect(preferIncoming("resting_hr", "whoop", "health_connect")).toBe(false);
    expect(preferIncoming("sleep_minutes", null, "health_connect")).toBe(true);
    expect(preferIncoming("hrv_rmssd_ms", "oura", "oura")).toBe(true);
  });
});

describe("offsets", () => {
  it("parses UTC offsets and dates", () => {
    expect(offsetMinutes("+05:30")).toBe(330);
    expect(offsetMinutes("-04:00")).toBe(-240);
    expect(offsetMinutes("garbage")).toBeNull();
    expect(dateAtOffset("2026-12-03T20:00:00Z", "+05:30")).toBe("2026-12-04");
    expect(dateAtOffset("2026-12-03T20:00:00Z", "-05:00")).toBe("2026-12-03");
  });
});

describe("WHOOP mapping", () => {
  const sleep = {
    id: "s1", cycle_id: 7, start: "2026-12-02T17:30:00Z", end: "2026-12-03T01:30:00Z", timezone_offset: "+05:30", nap: false, score_state: "SCORED",
    score: { stage_summary: { total_in_bed_time_milli: 28_800_000, total_awake_time_milli: 1_800_000, total_light_sleep_time_milli: 14_400_000, total_slow_wave_sleep_time_milli: 5_400_000, total_rem_sleep_time_milli: 7_200_000 }, respiratory_rate: 15.2 },
  };
  const out = mapWhoop({
    sleep: [sleep, { ...sleep, id: "nap", nap: true, start: "2026-12-03T09:00:00Z", end: "2026-12-03T09:30:00Z" }, { ...sleep, id: "pending", score_state: "PENDING_SCORE", score: null }],
    recovery: [
      { cycle_id: 7, sleep_id: "s1", score_state: "SCORED", score: { recovery_score: 66, resting_heart_rate: 54, hrv_rmssd_milli: 61.4, spo2_percentage: 96.5 } },
      { cycle_id: 8, sleep_id: "elsewhere", score_state: "SCORED", score: { recovery_score: 40, resting_heart_rate: 60, hrv_rmssd_milli: 40 } },
    ],
    workout: [{ id: "w1", start: "2026-12-03T12:00:00Z", end: "2026-12-03T12:45:00Z", timezone_offset: "+05:30", sport_name: "Functional Fitness", score_state: "SCORED", score: { strain: 11.2, average_heart_rate: 132, kilojoule: 1255.2, distance_meter: 0 } }],
    cycle: [
      { id: 7, start: "2026-12-02T17:30:00Z", end: "2026-12-03T17:00:00Z", timezone_offset: "+05:30", score_state: "SCORED", score: { strain: 14.6, kilojoule: 10460, average_heart_rate: 72, max_heart_rate: 168 } },
      { id: 8, start: "2026-12-03T17:00:00Z", end: null, timezone_offset: "+05:30", score_state: "SCORED", score: { strain: 3, kilojoule: 2000 } },
    ],
  });
  const val = (metric: string, date = "2026-12-03") => out.daily.find((x) => x.metric === metric && x.date === date)?.value;

  it("keeps scored sleeps, with stages in minutes and the night dated by the local wake day", () => {
    expect(out.sleep.map((s) => s.external_id)).toEqual(["whoop-sleep-s1", "whoop-sleep-nap"]);
    expect(out.sleep[0].stages).toEqual({ awake: 30, light: 240, deep: 90, rem: 120 });
    expect(val("sleep_minutes")).toBe(450); // naps don't count toward the night
    expect(val("respiratory_rate")).toBe(15.2);
  });
  it("dates recovery by its sleep and skips recoveries whose sleep isn't in the batch", () => {
    expect(val("recovery_score")).toBe(66);
    expect(val("resting_hr")).toBe(54);
    expect(val("hrv_rmssd_ms")).toBe(61.4);
    expect(val("spo2_avg")).toBe(96.5);
    expect(out.daily.filter((x) => x.metric === "recovery_score")).toHaveLength(1);
  });
  it("uses finished cycles only and converts kilojoules", () => {
    expect(val("day_strain")).toBe(14.6);
    expect(val("total_kcal")).toBe(2500);
    expect(out.daily.filter((x) => x.metric === "day_strain")).toHaveLength(1);
  });
  it("maps workouts", () => {
    expect(out.exercise[0]).toMatchObject({ external_id: "whoop-workout-w1", type: "functional_fitness", kcal: 300, avg_hr: 132, source_app: "WHOOP" });
  });
  it("produces a payload the ingest validator accepts as WHOOP", () => {
    const v = validateIngest(out, "whoop");
    expect(v.ok && v.dropped).toEqual([]);
    // Health Connect can't send WHOOP's own scores.
    const hc = validateIngest(out, "health_connect");
    expect(hc.ok && hc.dropped.some((d) => d.includes("recovery_score"))).toBe(true);
  });
});

describe("Oura mapping", () => {
  const out = mapOura({
    daily_activity: [{ day: "2026-12-03", steps: 8412, active_calories: 410, total_calories: 2310 }],
    sleep: [
      { id: "a", day: "2026-12-03", type: "long_sleep", bedtime_start: "2026-12-02T23:10:00+05:30", bedtime_end: "2026-12-03T06:40:00+05:30", total_sleep_duration: 24_600, awake_time: 2_400, light_sleep_duration: 12_600, deep_sleep_duration: 5_400, rem_sleep_duration: 6_600, lowest_heart_rate: 52, average_hrv: 48, average_breath: 14.5 },
      { id: "b", day: "2026-12-03", type: "sleep", bedtime_start: "2026-12-03T14:00:00+05:30", bedtime_end: "2026-12-03T14:40:00+05:30", total_sleep_duration: 1_800 },
      { id: "c", day: "2026-12-03", type: "deleted", bedtime_start: "2026-12-03T15:00:00+05:30", bedtime_end: "2026-12-03T15:20:00+05:30", total_sleep_duration: 1_200 },
    ],
    daily_readiness: [{ day: "2026-12-03", score: 81 }],
    daily_sleep: [{ day: "2026-12-03", score: 77 }],
    daily_spo2: [{ day: "2026-12-03", spo2_percentage: { average: 97.1 } }, { day: "2026-12-02", spo2_percentage: { average: 0 } }],
    workout: [{ id: "w", activity: "walking", calories: 180.4, distance: 3200.5, start_datetime: "2026-12-03T18:00:00+05:30", end_datetime: "2026-12-03T18:40:00+05:30", label: null }],
  });
  const val = (metric: string, date = "2026-12-03") => out.daily.find((x) => x.metric === metric && x.date === date)?.value;

  it("maps daily activity, scores and blood oxygen, dropping Oura's 0 for 'not measured'", () => {
    expect([val("steps"), val("active_kcal"), val("total_kcal")]).toEqual([8412, 410, 2310]);
    expect([val("readiness_score"), val("sleep_score"), val("spo2_avg")]).toEqual([81, 77, 97.1]);
    expect(val("spo2_avg", "2026-12-02")).toBeUndefined();
  });
  it("adds up sleep periods, skips deleted ones, and reads heart data from the main sleep", () => {
    expect(out.sleep.map((s) => s.external_id)).toEqual(["oura-sleep-a", "oura-sleep-b"]);
    expect(out.sleep[0].stages).toEqual({ awake: 40, light: 210, deep: 90, rem: 110 });
    expect(val("sleep_minutes")).toBe(440);
    expect([val("resting_hr"), val("hrv_rmssd_ms"), val("respiratory_rate")]).toEqual([52, 48, 14.5]);
  });
  it("maps workouts and validates as Oura", () => {
    expect(out.exercise[0]).toMatchObject({ external_id: "oura-workout-w", type: "walking", kcal: 180, distance_m: 3201 });
    const v = validateIngest(out, "oura");
    expect(v.ok && v.dropped).toEqual([]);
  });
});

describe("Apple Health mapping", () => {
  const out = mapHealthKit([
    { uuid: "1", type: "HKQuantityTypeIdentifierStepCount", start: "2026-12-03T03:00:00Z", end: "2026-12-03T04:00:00Z", value: 4000, unit: "count", source: "iPhone" },
    { uuid: "2", type: "HKQuantityTypeIdentifierStepCount", start: "2026-12-03T10:00:00Z", end: "2026-12-03T11:00:00Z", value: 2500, unit: "count", source: "iPhone" },
    { uuid: "3", type: "HKQuantityTypeIdentifierOxygenSaturation", start: "2026-12-03T00:00:00Z", end: "2026-12-03T00:00:00Z", value: 0.97, unit: "%" },
    { uuid: "4", type: "HKQuantityTypeIdentifierRestingHeartRate", start: "2026-12-03T00:00:00Z", end: "2026-12-03T00:00:00Z", value: 58, unit: "bpm-wrong-unit" },
    { uuid: "5", type: "HKCorrelationTypeIdentifierBloodPressure", start: "2026-12-03T02:00:00Z", end: "2026-12-03T02:00:00Z", systolic: 128, diastolic: 82 },
    { uuid: "6", type: "HKQuantityTypeIdentifierBloodGlucose", start: "2026-12-03T02:30:00Z", end: "2026-12-03T02:30:00Z", value: 104, unit: "mg/dL", mealTime: 1 },
    { uuid: "7", type: "HKQuantityTypeIdentifierBodyMass", start: "2026-12-03T01:00:00Z", end: "2026-12-03T01:00:00Z", value: 71.36, unit: "kg" },
    { uuid: "8", type: "HKCategoryTypeIdentifierSleepAnalysis", start: "2026-12-02T17:00:00Z", end: "2026-12-02T20:00:00Z", value: 3, source: "Watch" },
    { uuid: "9", type: "HKCategoryTypeIdentifierSleepAnalysis", start: "2026-12-02T20:00:00Z", end: "2026-12-02T21:00:00Z", value: 4, source: "Watch" },
    { uuid: "10", type: "HKCategoryTypeIdentifierSleepAnalysis", start: "2026-12-02T21:00:00Z", end: "2026-12-02T21:15:00Z", value: 2, source: "Watch" },
    { uuid: "11", type: "HKCategoryTypeIdentifierSleepAnalysis", start: "2026-12-02T21:15:00Z", end: "2026-12-03T00:00:00Z", value: 5, source: "Watch" },
  ], "Asia/Kolkata", localDate);
  const val = (metric: string, date = "2026-12-03") => out.daily.find((x) => x.metric === metric && x.date === date)?.value;

  it("sums and averages per local day, and drops samples in an unexpected unit", () => {
    expect(val("steps")).toBe(6500);
    expect(val("spo2_avg")).toBe(97);
    expect(val("resting_hr")).toBeUndefined();
  });
  it("maps readings and weigh-ins", () => {
    expect(out.vitals).toEqual([
      expect.objectContaining({ kind: "bp", value: 128, value2: 82 }),
      expect.objectContaining({ kind: "glucose", value: 104, context: "before_meal" }),
    ]);
    expect(out.weights[0]).toMatchObject({ external_id: "hk-7", value: 71.4 });
  });
  it("joins sleep stages into one night", () => {
    expect(out.sleep).toHaveLength(1);
    expect(out.sleep[0].stages).toEqual({ light: 180, deep: 60, awake: 15, rem: 165 });
    expect(val("sleep_minutes")).toBe(405);
    const v = validateIngest(out, "healthkit");
    expect(v.ok && v.dropped).toEqual([]);
  });
});

describe("device readings", () => {
  it("validates home readings with the same ranges as the vitals table", () => {
    const v = validateIngest({
      timezone: "Asia/Kolkata",
      vitals: [
        { external_id: "a", kind: "bp", measured_at: "2026-12-03T02:00:00Z", value: 131.4, value2: 85 },
        { external_id: "b", kind: "bp", measured_at: "2026-12-03T02:00:00Z", value: 80, value2: 90 },
        { external_id: "c", kind: "glucose", measured_at: "2026-12-03T02:00:00Z", value: 98, context: "fasting" },
        { external_id: "d", kind: "temperature", measured_at: "2026-12-03T02:00:00Z", value: 45 },
        { external_id: "e", kind: "temperature", measured_at: "2026-12-03T02:00:00Z", value: 37.2, context: "fasting" },
      ],
    });
    expect(v.ok && v.data.vitals.map((x) => x.external_id)).toEqual(["a", "c"]);
    expect(v.ok && v.data.vitals[0]).toMatchObject({ value: 131.4, value2: 85, context: null });
    expect(v.ok && v.dropped.length).toBe(3);
  });
  it("skips the same reading written by a second app or already typed in", () => {
    const keep = dedupeVitals(
      [{ external_id: null, kind: "bp", measured_at: "2026-12-03T02:00:00Z", value: 130, value2: 84 }],
      [
        { external_id: "x", kind: "bp", measured_at: "2026-12-03T02:04:00Z", value: 131, value2: 85 },
        { external_id: "y", kind: "bp", measured_at: "2026-12-03T05:00:00Z", value: 131, value2: 85 },
        { external_id: "z", kind: "glucose", measured_at: "2026-12-03T02:00:00Z", value: 130 },
      ],
    );
    expect(keep.map((k) => k.external_id)).toEqual(["y", "z"]);
  });
});
