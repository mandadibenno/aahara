import { describe, expect, it } from "vitest";
import { assessReading, cToF, fToC, homeAverage, mgToMmol, mmolToMg, symptomAlert } from "./vitals.ts";
import { foodRulesFor } from "./foodRules.ts";

const level = (r: Parameters<typeof assessReading>[0]) => assessReading(r).level;

describe("vital readings", () => {
  it("converts units", () => {
    expect(mmolToMg(5.5)).toBe(99);
    expect(mgToMmol(126)).toBe(7);
    expect(fToC(100.4)).toBe(38);
    expect(cToF(37)).toBe(98.6);
  });

  it("grades blood pressure by AHA bands, with emergency guidance for a crisis", () => {
    expect(level({ kind: "bp", value: 115, value2: 75 })).toBe("normal");
    expect(level({ kind: "bp", value: 125, value2: 78 })).toBe("watch");
    expect(level({ kind: "bp", value: 134, value2: 82 })).toBe("watch");
    expect(level({ kind: "bp", value: 145, value2: 88 })).toBe("see_doctor");
    expect(level({ kind: "bp", value: 128, value2: 92 })).toBe("see_doctor");
    const crisis = assessReading({ kind: "bp", value: 185, value2: 100 });
    expect(crisis.level).toBe("urgent");
    expect(crisis.message).toMatch(/call 112/);
    expect(level({ kind: "bp", value: 85, value2: 55 })).toBe("watch");
  });

  it("grades glucose by context: lows are urgent, fasting has its own ranges", () => {
    expect(level({ kind: "glucose", value: 50 })).toBe("urgent");
    expect(level({ kind: "glucose", value: 65 })).toBe("see_doctor");
    expect(level({ kind: "glucose", value: 92, context: "fasting" })).toBe("normal");
    expect(assessReading({ kind: "glucose", value: 110, context: "fasting" }).label).toBe("Raised for fasting");
    expect(assessReading({ kind: "glucose", value: 130, context: "fasting" }).label).toBe("High for fasting");
    expect(level({ kind: "glucose", value: 150, context: "after_meal" })).toBe("normal");
    expect(level({ kind: "glucose", value: 190, context: "after_meal" })).toBe("watch");
    expect(level({ kind: "glucose", value: 320 })).toBe("see_doctor");
    expect(level({ kind: "glucose", value: 420 })).toBe("urgent");
  });

  it("grades pulse, oxygen and temperature", () => {
    expect(level({ kind: "heart_rate", value: 72, context: "resting" })).toBe("normal");
    expect(level({ kind: "heart_rate", value: 130, context: "resting" })).toBe("see_doctor");
    expect(level({ kind: "heart_rate", value: 160, context: "after_exercise" })).toBe("normal");
    expect(level({ kind: "spo2", value: 97 })).toBe("normal");
    expect(level({ kind: "spo2", value: 90 })).toBe("see_doctor");
    expect(level({ kind: "spo2", value: 85 })).toBe("urgent");
    expect(level({ kind: "temperature", value: 37.2 })).toBe("normal");
    expect(level({ kind: "temperature", value: 38.4 })).toBe("watch");
    expect(level({ kind: "temperature", value: 39.8 })).toBe("see_doctor");
  });
});

describe("symptom red flags", () => {
  it("points to 112 for emergency symptoms", () => {
    for (const s of ["Chest pain", "chest tightness after walking", "Can't breathe properly", "fainted at work", "face drooping and slurred speech", "vomiting blood", "swollen lips and throat"]) {
      expect(symptomAlert(s), s).toMatchObject({ level: "emergency", call: { number: "112" } });
    }
  });

  it("offers Tele-MANAS for thoughts of self-harm", () => {
    expect(symptomAlert("I don't want to be alive")).toMatchObject({ level: "crisis", call: { number: "14416" } });
  });

  it("stays quiet for everyday symptoms", () => {
    for (const s of ["Headache", "Mild acidity", "Back pain on one side", "Tired", "Fitness soreness", "Runny nose"]) expect(symptomAlert(s), s).toBeNull();
  });
});

describe("home averages and food rules", () => {
  const today = "2026-12-04";
  const bp = (date: string, s: number, d: number) => ({ kind: "bp" as const, value: s, value2: d, date });

  it("averages only recent readings, and only with enough of them", () => {
    const rows = [bp("2026-12-01", 140, 90), bp("2026-12-02", 136, 86), bp("2026-12-03", 142, 92), bp("2026-11-01", 180, 110)];
    expect(homeAverage(rows, "bp", today, 14)).toEqual({ value: 139, value2: 89, count: 3 });
    expect(homeAverage(rows.slice(0, 2), "bp", today, 14)).toBeNull();
  });

  it("adds the blood pressure or blood sugar food rule from home averages, never from one reading", () => {
    const high = [bp("2026-12-01", 140, 90), bp("2026-12-02", 136, 86), bp("2026-12-03", 142, 92)];
    const r = foodRulesFor({ labs: [], conditions: [], today, vitals: high });
    expect(r.map((x) => x.id)).toEqual(["blood_pressure"]);
    expect(r[0].because).toBe("Home blood pressure average 139/89 (3 readings, last 2 weeks)");
    expect(foodRulesFor({ labs: [], conditions: [], today, vitals: [bp("2026-12-03", 190, 110)] })).toEqual([]);
    const fasting = [108, 112, 104].map((v, i) => ({ kind: "glucose" as const, value: v, context: "fasting", date: `2026-12-0${i + 1}` }));
    expect(foodRulesFor({ labs: [], conditions: [], today, vitals: fasting }).map((x) => x.id)).toEqual(["prediabetes"]);
    const after = fasting.map((f) => ({ ...f, context: "after_meal" }));
    expect(foodRulesFor({ labs: [], conditions: [], today, vitals: after })).toEqual([]);
  });
});
