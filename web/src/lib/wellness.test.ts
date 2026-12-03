import { describe, expect, it } from "vitest";
import { FOOD_INDEX } from "@core/foods-data.ts";
import { dayPart, earnedBadges, garden, habitsForDate, streak } from "./wellness.ts";
import { matchRound, quizForDate } from "./quiz.ts";

describe("daily habits", () => {
  it("picks three different habits, the same for everyone on a date", () => {
    const a = habitsForDate("2026-12-02");
    expect(a).toHaveLength(3);
    expect(new Set(a.map((h) => h.key)).size).toBe(3);
    expect(habitsForDate("2026-12-02").map((h) => h.key)).toEqual(a.map((h) => h.key));
  });
  it("rotates across days", () => {
    const keys = new Set(Array.from({ length: 14 }, (_, i) => habitsForDate(`2026-12-${String(i + 1).padStart(2, "0")}`).map((h) => h.key).join()));
    expect(keys.size).toBeGreaterThan(5);
  });
});

describe("streaks and garden", () => {
  it("does not break a streak before today's activity", () => {
    expect(streak(["2026-11-30", "2026-12-01"], "2026-12-02")).toBe(2);
    expect(streak(["2026-11-30", "2026-12-01", "2026-12-02"], "2026-12-02")).toBe(3);
    expect(streak(["2026-11-29"], "2026-12-02")).toBe(0);
  });
  it("grows one plant per four active days and never wilts", () => {
    const days = ["2026-11-20", "2026-11-22", "2026-11-25", "2026-11-28", "2026-12-01"];
    const g = garden(days, "2026-12-02");
    expect(g.activeDays).toBe(5);
    expect(g.plants.map((p) => p.stage)).toEqual([4, 1]);
    expect(g.nextIn).toBe(3);
    expect(garden([], "2026-12-02").plants).toEqual([{ stage: 1, key: 0 }]);
  });
  it("ignores days older than four weeks", () => {
    expect(garden(["2026-10-01", "2026-12-02"], "2026-12-02").activeDays).toBe(1);
  });
});

describe("badges", () => {
  it("awards badges only from real activity", () => {
    expect(earnedBadges({ checkins: [], mindfulCount: 0, coupleEntries: 0, today: "2026-12-02" }).size).toBe(0);
    const checkins = ["2026-11-30", "2026-12-01", "2026-12-02"].map((d) => ({ habit: "hydration", checkin_date: d }));
    const b = earnedBadges({ checkins, mindfulCount: 5, coupleEntries: 1, today: "2026-12-02" });
    expect([...b].sort()).toEqual(["first_step", "hydrated_3", "mindful_5", "together"]);
  });
});

describe("food quiz", () => {
  it("asks five questions with a correct, clearly larger answer from the food table", () => {
    const q = quizForDate("2026-12-02", "nonveg");
    expect(q).toHaveLength(5);
    for (const x of q) {
      const [a, b] = x.options;
      const win = x.answer === a.key ? a : b;
      const lose = x.answer === a.key ? b : a;
      expect(win.value).toBeGreaterThan(lose.value);
      expect(lose.value).toBeLessThanOrEqual(win.value * 0.7);
      expect(FOOD_INDEX.get(win.key)?.[x.nutrient]).toBe(win.value);
    }
  });
  it("respects the person's diet", () => {
    for (const x of quizForDate("2026-12-03", "veg")) {
      for (const o of x.options) expect(["vegan", "veg"]).toContain(FOOD_INDEX.get(o.key)?.diet);
    }
  });
});

describe("protein match", () => {
  it("deals four foods with real, clearly different protein values as eight cards", () => {
    const { cards, foods } = matchRound("2026-12-03", "veg");
    expect(foods).toHaveLength(4);
    expect(cards).toHaveLength(8);
    for (const f of foods) {
      const food = FOOD_INDEX.get(f.key);
      expect(["vegan", "veg"]).toContain(food?.diet);
      expect(f.protein).toBe(Math.round(food?.protein_g ?? -1));
      expect(cards.filter((c) => c.pair === f.key).map((c) => c.kind).sort()).toEqual(["food", "value"]);
    }
    const values = foods.map((f) => f.protein).sort((a, b) => a - b);
    for (let i = 1; i < values.length; i++) expect(values[i] - values[i - 1]).toBeGreaterThanOrEqual(3);
  });
  it("deals a new round each time you play again, the same for a given date and round", () => {
    expect(matchRound("2026-12-03", "nonveg", 1)).toEqual(matchRound("2026-12-03", "nonveg", 1));
    expect(matchRound("2026-12-03", "nonveg", 1).foods).not.toEqual(matchRound("2026-12-03", "nonveg", 2).foods);
  });
});

describe("day parts", () => {
  it("maps hours to parts of the day", () => {
    expect([6, 12, 19, 23, 2].map(dayPart)).toEqual(["morning", "midday", "evening", "night", "night"]);
  });
});

describe("food names in games", () => {
  it("never cuts a name inside brackets", () => {
    for (let r = 0; r < 30; r++) {
      for (const c of matchRound("2026-12-03", "nonveg", r).cards) expect(c.text).not.toMatch(/[()]/);
    }
  });
});
