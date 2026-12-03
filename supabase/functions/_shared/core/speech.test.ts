import { describe, expect, it } from "vitest";
import { durationText, parseQuestion, speakerSafe } from "./speech.ts";

describe("speakerSafe", () => {
  it("blocks personal health details", () => {
    for (const t of ["Your weight is 78 kg", "Your HbA1c report is ready", "Take your metformin", "You ate 1800 kcal", "Your blood pressure was high", "Log your symptoms"]) {
      expect(speakerSafe(t).ok, t).toBe(false);
    }
  });
  it("allows everyday wording", () => {
    expect(speakerSafe("Dinner tonight is chapati with dal.").ok).toBe(true);
    expect(speakerSafe("").ok).toBe(false);
  });
});

describe("durationText", () => {
  it("reads naturally", () => {
    expect(durationText(510)).toBe("8 hours 30 minutes");
    expect(durationText(45)).toBe("45 minutes");
  });
});

describe("parseQuestion", () => {
  it("finds the intent and range", () => {
    expect(parseQuestion("What happened today?")).toEqual({ intent: "today", range: "today" });
    expect(parseQuestion("How active was I this week?")).toEqual({ intent: "activity", range: "week" });
    expect(parseQuestion("What is my plan for tomorrow?").intent).toBe("tomorrow_plan");
    expect(parseQuestion("Summarise my weekly wellness").intent).toBe("wellness_week");
    expect(parseQuestion("Tell me a joke").intent).toBe("unknown");
  });
});
