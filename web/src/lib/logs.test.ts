import { describe, expect, it } from "vitest";
import { groupByDay, journalText, mergeEntries, sourceLabel, toCsv, toStoredGlucose, toStoredTemp, vitalText, type JournalEntry, type Vital } from "./logs.ts";

const vital = (over: Partial<Vital>): Vital => ({
  id: "v", user_id: "u", kind: "bp", measured_at: "2026-12-03T03:00:00Z", value: 128, value2: 84, context: null, note: null, provenance: "self_reported", source: "app", external_id: null, ...over,
});
const entry = (over: Partial<JournalEntry>): JournalEntry => ({
  id: "j", user_id: "u", kind: "note", logged_at: "2026-12-03T10:00:00Z", name: null, severity: null, mood: null, stress: null, energy: null, stool: null, flow: null, tags: [], note: null, provenance: "self_reported", source: "app", ...over,
});
const TZ = "Asia/Kolkata";

describe("daily logs", () => {
  it("shows readings in the chosen units, storing canonical ones", () => {
    expect(vitalText(vital({}))).toBe("128/84 mmHg");
    expect(vitalText(vital({ kind: "glucose", value: 126, value2: null }), { glucose: "mmol", temp: "c" })).toBe("7 mmol/L");
    expect(vitalText(vital({ kind: "temperature", value: 38, value2: null }), { glucose: "mg", temp: "f" })).toBe("100.4 °F");
    expect(toStoredGlucose(5.5, "mmol")).toBe(99);
    expect(toStoredTemp(100.4, "f")).toBe(38);
  });

  it("describes journal entries in plain words", () => {
    expect(journalText(entry({ kind: "symptom", name: "Headache", severity: 2 }))).toBe("Headache · Moderate");
    expect(journalText(entry({ kind: "mood", mood: 4, stress: 2 }))).toBe("Mood good · stress a little");
    expect(journalText(entry({ kind: "digestion", stool: 4, tags: ["Bloating"] }))).toBe("Type 4: smooth and soft · Bloating");
  });

  it("labels where each entry came from", () => {
    const [typed, device] = mergeEntries([vital({ id: "a" }), vital({ id: "b", provenance: "wearable", source: "Health Connect", measured_at: "2026-12-02T03:00:00Z" })], []);
    expect(sourceLabel(typed)).toBe("You entered");
    expect(sourceLabel(device)).toBe("Health Connect");
  });

  it("groups by local day, newest first", () => {
    const all = mergeEntries([vital({ id: "a", measured_at: "2026-12-02T20:00:00Z" })], [entry({ id: "b", note: "x", logged_at: "2026-12-02T17:00:00Z" })]);
    // 20:00Z is 01:30 on the 3rd in India; 17:00Z is 22:30 on the 2nd.
    expect(groupByDay(all, TZ).map((g) => [g.date, g.entries.length])).toEqual([["2026-12-03", 1], ["2026-12-02", 1]]);
  });

  it("exports CSV oldest first, quoting commas and neutralising formulas", () => {
    const all = mergeEntries([vital({ note: "left arm, seated" })], [entry({ note: "=HYPERLINK(\"x\")", logged_at: "2026-12-03T12:00:00Z" })]);
    const lines = toCsv(all, TZ).trim().split("\r\n");
    expect(lines[0]).toMatch(/^date,time,type,value,value2,unit/);
    expect(lines[1]).toBe('2026-12-03,08:30,bp,128,84,mmHg,,Raised,,,,,,,,,"left arm, seated",You entered');
    expect(lines[2]).toContain(`"'=HYPERLINK(""x"")"`);
  });
});
