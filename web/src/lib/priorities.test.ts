import { describe, expect, it } from "vitest";
import { priorities, waterExpected } from "./priorities.ts";
import type { PriorityInput } from "./priorities.ts";

const base: PriorityInput = { part: "midday", now: "13:00", planToday: true, planTomorrow: true, waterMl: 1500, waterGoalMl: 2500, daysSinceWeighIn: 2, syncHoursAgo: 3 };

describe("Today priorities", () => {
  it("suggests today's planned workout, but not at night", () => {
    expect(priorities({ ...base, workout: { title: "Full body A", minutes: 35 } })[0]).toMatchObject({ key: "workout", to: "/move/workouts" });
    expect(priorities({ ...base, part: "night", workout: { title: "Full body A", minutes: 35 } })).toEqual([]);
  });
  it("shows nothing when everything is on track", () => {
    expect(priorities(base)).toEqual([]);
  });

  it("puts an urgent report first and never shows more than three", () => {
    const got = priorities({ ...base, flaggedReport: { id: "r1", label: "HbA1c 9.1 %", urgent: true }, reminderSoon: { title: "Vitamin D", at: "13:30" }, nextMeal: { slot: "lunch", title: "Dal rice", time: "13:15" }, waterMl: 200, syncHoursAgo: 72 });
    expect(got).toHaveLength(3);
    expect(got[0].key).toBe("report");
    expect(got[0].tone).toBe("bad");
  });

  it("asks for a plan in the morning and for tomorrow's plan in the evening", () => {
    expect(priorities({ ...base, part: "morning", now: "08:00", planToday: false, waterMl: 0 }).map((p) => p.key)).toContain("plan");
    expect(priorities({ ...base, part: "evening", now: "19:00", planTomorrow: false, waterMl: 2500 }).map((p) => p.key)).toEqual(["tomorrow"]);
  });

  it("only nudges water when clearly behind for the time of day, never at night", () => {
    expect(waterExpected("07:00", 2500)).toBe(0);
    expect(waterExpected("22:30", 2500)).toBe(2500);
    expect(priorities({ ...base, waterMl: 1200 }).map((p) => p.key)).not.toContain("water");
    expect(priorities({ ...base, waterMl: 300 }).map((p) => p.key)).toContain("water");
    expect(priorities({ ...base, part: "night", now: "23:00", waterMl: 0 }).map((p) => p.key)).not.toContain("water");
  });

  it("suggests a weigh-in only in the morning after a week", () => {
    expect(priorities({ ...base, part: "morning", now: "07:30", daysSinceWeighIn: 8, waterMl: 0 }).map((p) => p.key)).toContain("weigh");
    expect(priorities({ ...base, daysSinceWeighIn: 8 }).map((p) => p.key)).not.toContain("weigh");
  });

  it("mentions the next meal only when it is close", () => {
    expect(priorities({ ...base, now: "10:00", nextMeal: { slot: "lunch", title: "Dal rice", time: "13:30" }, waterMl: 2500 })).toEqual([]);
    expect(priorities({ ...base, now: "12:45", nextMeal: { slot: "lunch", title: "Dal rice", time: "13:30" } })[0].key).toBe("meal");
  });

  it("adapts to the health profile: wind-down, missing results and an unfinished profile", () => {
    const eve = { ...base, part: "evening" as const, now: "21:45", sleep: "22:30", waterMl: 2500 };
    expect(priorities({ ...eve, sleepFocus: true }).map((p) => p.key)).toEqual(["winddown"]);
    expect(priorities({ ...eve, sleepFocus: true })[0].detail).toMatch(/In 45 minutes/);
    expect(priorities({ ...eve, now: "20:00", sleepFocus: true })).toEqual([]);
    expect(priorities({ ...eve, sleepFocus: false })).toEqual([]);
    expect(priorities({ ...eve, now: "23:50", sleep: "00:15", part: "night", sleepFocus: true }).map((p) => p.key)).toEqual(["winddown"]);
    expect(priorities({ ...base, labMissing: { label: "HbA1c", monthsAgo: 8 } })[0]).toMatchObject({ key: "lab", detail: "The last one in Ojas is 8 months old" });
    expect(priorities({ ...base, profileIncomplete: true }).map((p) => p.key)).toEqual(["profile"]);
    expect(priorities({ ...base, part: "night", now: "23:00", profileIncomplete: true, labMissing: { label: "HbA1c", monthsAgo: null } })).toEqual([]);
  });
});
