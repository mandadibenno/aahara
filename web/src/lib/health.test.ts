import { describe, expect, it } from "vitest";
import { latestByTest, needsALook, resultText, weightChange } from "./health.ts";
import type { LabResult } from "./types.ts";

const lab = (o: Partial<LabResult>): LabResult => ({
  id: crypto.randomUUID(), document_id: "d", test_code: "tsh", test_name: "TSH", value: 2, value_text: null, unit: "mIU/L",
  ref_low: 0.4, ref_high: 4, ref_text: null, flag: "normal", severity: "info", note: null, collected_on: "2026-01-01", ...o,
} as LabResult);

describe("health overview", () => {
  it("keeps only the newest result of each test", () => {
    const got = latestByTest([lab({ collected_on: "2025-06-01", value: 6 }), lab({ collected_on: "2026-01-01", value: 2 })]);
    expect(got).toHaveLength(1);
    expect(got[0].value).toBe(2);
  });

  it("shows a test as needing a look only if its newest result is out of range", () => {
    const fixed = [lab({ collected_on: "2025-06-01", flag: "high", severity: "watch" }), lab({ collected_on: "2026-01-01" })];
    expect(needsALook(fixed)).toHaveLength(0);
    const out = [lab({ test_code: "hba1c", test_name: "HbA1c", flag: "high", severity: "see_doctor" }), lab({ test_code: "b12", flag: "low", severity: "watch" })];
    expect(needsALook(out).map((l) => l.test_code)).toEqual(["hba1c", "b12"]);
  });

  it("measures weight change only with two weigh-ins in the window", () => {
    const now = Date.parse("2026-12-03T00:00:00Z");
    expect(weightChange([{ measured_at: "2026-12-01T00:00:00Z", weight_kg: 78 }], 30, now)).toBeNull();
    expect(weightChange([{ measured_at: "2026-11-10T00:00:00Z", weight_kg: 79.4 }, { measured_at: "2026-12-02T00:00:00Z", weight_kg: 78.1 }], 30, now)).toBe(-1.3);
  });

  it("writes values in the report's own units and range", () => {
    expect(resultText(lab({ value: 6.1, unit: "%", ref_low: null, ref_high: 5.7 }))).toEqual({ value: "6.1 %", range: "below 5.7" });
    expect(resultText(lab({ value: null, value_text: "Positive", unit: null, ref_low: null, ref_high: null, ref_text: "Negative" }))).toEqual({ value: "Positive", range: "Negative" });
  });
});
