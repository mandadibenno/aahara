import { describe, expect, it } from "vitest";
import { citedParts, historyFor, labKey, resultsByTest, symptomCounts, vitalAverages } from "./records.ts";
import type { LabResult } from "./types.ts";
import type { JournalEntry, Vital } from "./logs.ts";

const lab = (id: string, code: string, value: number | null, date: string, extra: Partial<LabResult> = {}): LabResult => ({
  id, document_id: "d", test_code: code, test_name: code.toUpperCase(), value, value_text: null, unit: "mg/dL", ref_low: null, ref_high: null, ref_text: null,
  flag: "normal", severity: "info", note: null, collected_on: date, provenance: "clinical_extracted", verified_at: null, ...extra,
});

describe("results by test", () => {
  const labs = [
    lab("1", "ldl", 150, "2025-01-01"), lab("2", "ldl", 120, "2026-01-01"),
    lab("3", "ldl", 900, "2026-03-01", { needs_check: true }),
    lab("4", "other", 30, "2026-01-01", { test_name: "Lp(a)" }),
    lab("5", "tsh", 2, "2025-01-01", { unit: "uIU/mL" }), lab("6", "tsh", 2.4, "2026-01-01", { unit: "mIU/L" }),
  ];
  it("ignores values waiting to be checked and compares the rest", () => {
    const ldl = resultsByTest(labs).find((t) => t.key === "ldl")!;
    expect(ldl.latest.value).toBe(120);
    expect(ldl.cmp).toMatchObject({ previous: 150, direction: "down" });
    expect(historyFor(labs, "ldl").map((l) => l.id)).toEqual(["1", "2"]);
  });
  it("keys unnamed tests by their printed name and won't compare mixed units", () => {
    expect(labKey(labs[3])).toBe("other:lp(a)");
    const tsh = resultsByTest(labs).find((t) => t.key === "tsh")!;
    expect(tsh.mixedUnits).toBe(true);
    expect(tsh.cmp).toBeNull();
  });
  it("counts a checked value once confirmed", () => {
    expect(resultsByTest(labs.map((l) => (l.id === "3" ? { ...l, verified_at: "2026-03-02T00:00:00Z" } : l))).find((t) => t.key === "ldl")!.latest.value).toBe(900);
  });
});

describe("home readings and symptoms", () => {
  it("averages each kind", () => {
    const v = (kind: Vital["kind"], value: number, value2: number | null, at: string) => ({ id: at, kind, value, value2, measured_at: at } as Vital);
    const avg = vitalAverages([v("bp", 130, 85, "2026-11-01T08:00:00Z"), v("bp", 126, 81, "2026-11-20T08:00:00Z"), v("heart_rate", 70, null, "2026-11-02T08:00:00Z")]);
    expect(avg.find((a) => a.kind === "bp")).toMatchObject({ context: null, count: 2, avg: 128, avg2: 83, from: "2026-11-01", to: "2026-11-20" });
  });
  it("counts symptoms by name with the worst severity", () => {
    const j = (name: string, severity: number, at: string) => ({ id: at, kind: "symptom", name, severity, logged_at: at } as JournalEntry);
    expect(symptomCounts([j("Headache", 1, "2026-11-01"), j("headache ", 3, "2026-11-05"), j("Bloating", 2, "2026-11-03")])[0]).toEqual({ name: "Headache", count: 2, worst: 3, last: "2026-11-05" });
  });
});

describe("citations", () => {
  it("splits an answer into text and citations", () => {
    expect(citedParts("Sugar improved [1] to 6.4 [2].")).toEqual([{ text: "Sugar improved " }, { cite: 1 }, { text: " to 6.4 " }, { cite: 2 }, { text: "." }]);
  });
});
