import { describe, expect, it } from "vitest";
import { readinessInput } from "./fitness.ts";

const NOW = Date.parse("2026-12-07T08:00:00+05:30");
const iso = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

describe("readiness inputs", () => {
  it("uses only what's recorded, with a baseline from earlier days", () => {
    const wearable = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"].map((date, i) => ({ date, metric: "resting_hr", value: 60 + i }))
      .concat([{ date: "2026-12-07", metric: "resting_hr", value: 70 }]);
    const r = readinessInput({ today: "2026-12-07", now: NOW, sleep: [{ sleep_date: "2026-12-07", asleep_minutes: 300 }, { sleep_date: "2026-12-07", asleep_minutes: 40 }], wearable, logs: [], journal: [], vitals: [] });
    expect(r).toMatchObject({ sleepLastNightMin: 340, restingHr: 70, restingHrBaseline: 61.5, hrv: null, hrvBaseline: null, bp: null, glucose: null, maxTempC: null });
  });
  it("takes symptoms and readings from the last day, glucose only from the last hour", () => {
    const r = readinessInput({
      today: "2026-12-07", now: NOW, sleep: [], wearable: [], logs: [{ performed_on: "2026-12-06", rpe: 8, pain: false, pain_area: null }, { performed_on: "2026-11-20", rpe: 9, pain: false, pain_area: null }],
      journal: [{ kind: "symptom", name: "Headache", logged_at: iso(5) }, { kind: "symptom", name: "Fever", logged_at: iso(30) }, { kind: "mood", name: null, logged_at: iso(1) }],
      vitals: [{ kind: "temperature", value: 37.2, value2: null, measured_at: iso(3) }, { kind: "bp", value: 150, value2: 95, measured_at: iso(2) }, { kind: "glucose", value: 64, value2: null, measured_at: iso(2) }],
    });
    expect(r.symptoms).toEqual(["Headache"]);
    expect(r.recent).toHaveLength(1);
    expect(r).toMatchObject({ maxTempC: 37.2, bp: { sys: 150, dia: 95 }, glucose: null, sleepLastNightMin: null });
  });
});
