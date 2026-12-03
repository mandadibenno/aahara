import { describe, expect, it } from "vitest";
import { BRIEFING_MAX, briefingDue, briefingKey, buildBriefing, prepTasks, remindersOn } from "./briefing.ts";
import { ARRIVAL_GAP_MIN, cameraGreeting, isArrival, speakerSafe } from "./automation.ts";
import type { DayPlan, MealSlot } from "./planner.ts";

const meal = (slot: MealSlot, title: string, keys: string[], dish = title) => ({
  slot, time: "08:00", title,
  dishes: [{ name: dish, portions: [{ member_id: "a", ingredients: keys.map((food_key) => ({ food_key, amount: 50 })) }] }],
});
const plan = (meals: ReturnType<typeof meal>[], prep?: DayPlan["prep_ahead"]): DayPlan => ({ rationale: "", meals, prep_ahead: prep });

const tomorrow = plan([
  meal("breakfast", "Idli with sambar", ["idli", "toor_dal"]),
  meal("lunch", "Rajma rice", ["rajma", "rice_cooked"]),
  meal("dinner", "Chapati and palak paneer", ["chapati", "paneer"]),
]);

describe("prep ahead", () => {
  it("finds soaking and batter work from the ingredients when the plan lists none", () => {
    const t = prepTasks(tomorrow, "night_before");
    expect(t).toContain("soak the rajma for lunch");
    expect(t).toContain("check the idli or dosa batter is ready for breakfast");
    expect(prepTasks(tomorrow, "morning")).toEqual([]);
  });
  it("does not ask for dosa batter for pesarattu (ground fresh from soaked gram)", () => {
    const t = prepTasks(plan([meal("breakfast", "Pesarattu", ["moong_whole"], "Pesarattu")]), "night_before");
    expect(t).toEqual(["soak the whole green gram for breakfast"]);
  });
  it("uses the plan's own prep list when it has one", () => {
    const p = plan(tomorrow.meals, [
      { when: "night_before", task: "Soak rajma." },
      { when: "morning", task: "Chop onions and tomatoes" },
    ]);
    expect(prepTasks(p, "night_before")).toEqual(["Soak rajma"]);
    expect(prepTasks(p, "morning")).toEqual(["Chop onions and tomatoes"]);
  });
});

describe("spoken updates", () => {
  it("evening update says tomorrow's meals and what to do before bed", () => {
    const s = buildBriefing({ kind: "evening", plans: [{ who: null, plan: tomorrow }], reminders: [] });
    expect(s).toMatch(/^Good evening! Here's tomorrow in Ojas\./);
    expect(s).toContain("Breakfast is Idli with sambar, lunch is Rajma rice and dinner is Chapati and palak paneer.");
    expect(s).toContain("Before bed: check the idli or dosa batter is ready for breakfast and soak the rajma for lunch.");
    expect(s.endsWith("Good night!")).toBe(true);
  });
  it("names each person when they have separate plans", () => {
    const s = buildBriefing({ kind: "morning", plans: [{ who: "Benno", plan: tomorrow }, { who: "Nanditha", plan: tomorrow }], reminders: [] });
    expect(s).toContain("For Benno, breakfast is");
    expect(s).toContain("For Nanditha, breakfast is");
  });
  it("morning update reads shared reminders with spoken times", () => {
    const s = buildBriefing({ kind: "morning", plans: [{ who: null, plan: tomorrow }], reminders: [{ title: "Order groceries", time: "18:00" }, { title: "Batch prep", time: "09:30" }] });
    expect(s).toContain("Reminders: Order groceries at 6 pm and Batch prep at 9:30 am.");
  });
  it("says plainly when there is no plan, or it is still being made", () => {
    expect(buildBriefing({ kind: "evening", plans: [], reminders: [], planPending: true })).toContain("still being made");
    expect(buildBriefing({ kind: "morning", plans: [], reminders: [] })).toContain("no meal plan for today");
  });
  it("never speaks anything personal or medical, even if a plan or reminder contains it", () => {
    const leaky = plan([meal("breakfast", "Oats for your HbA1c", ["oats"])], [{ when: "night_before", task: "Take metformin before bed" }]);
    const s = buildBriefing({ kind: "evening", plans: [{ who: null, plan: leaky }], reminders: [{ title: "Check blood sugar", time: "07:00" }] });
    expect(s).not.toMatch(/hba1c|metformin|blood sugar/i);
    expect(speakerSafe(s.slice(0, 300)).ok).toBe(true);
  });
  it("stays short enough to listen to, cutting at a whole sentence", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ who: `Person${i}`, plan: tomorrow }));
    const s = buildBriefing({ kind: "morning", plans: many, reminders: [] });
    expect(s.length).toBeLessThanOrEqual(BRIEFING_MAX);
    expect(s.endsWith("More in the Ojas app.")).toBe(true);
  });
});

describe("timing", () => {
  it("is due from its time for 15 minutes, including across midnight", () => {
    expect(briefingDue("07:00", "07:00")).toBe(true);
    expect(briefingDue("07:14", "07:00")).toBe(true);
    expect(briefingDue("07:15", "07:00")).toBe(false);
    expect(briefingDue("06:59", "07:00")).toBe(false);
    expect(briefingDue("00:05", "23:55")).toBe(true);
  });
  it("one key per kind and date, so a restart can't play it twice", () => {
    expect(briefingKey("morning", "2026-12-04")).toBe("brief:morning:2026-12-04");
    expect(briefingKey("morning", "2026-12-04")).not.toBe(briefingKey("evening", "2026-12-04"));
  });
  it("picks reminders for the right day", () => {
    const rows = [
      { title: "Groceries", schedule: { times: ["18:00"], days: [6] } },
      { title: "Every day", schedule: { times: ["09:00"] } },
      { title: "One-off", schedule: { times: ["10:00"], date: "2026-12-05" } },
    ];
    expect(remindersOn(rows as never, "2026-12-05", 6).map((r) => r.title)).toEqual(["Every day", "One-off", "Groceries"]);
    expect(remindersOn(rows as never, "2026-12-04", 5).map((r) => r.title)).toEqual(["Every day"]);
  });
});

describe("camera arrival", () => {
  const at = "2026-12-03T17:00:00.000Z";
  const minsBefore = (m: number) => new Date(Date.parse(at) - m * 60_000).toISOString();
  it("greets the first sighting, and again only after the room was empty a while", () => {
    expect(isArrival(null, at)).toBe(true);
    expect(isArrival(minsBefore(ARRIVAL_GAP_MIN), at)).toBe(true);
    expect(isArrival(minsBefore(90), at)).toBe(true);
  });
  it("does not greet again while people are still in the room", () => {
    expect(isArrival(minsBefore(1), at)).toBe(false);
    expect(isArrival(minsBefore(ARRIVAL_GAP_MIN - 1), at)).toBe(false);
  });
});

describe("instant camera greeting", () => {
  const at = "2026-12-04T00:48:00Z";
  it("is a fixed, name-free sentence with today's breakfast", () => {
    const t = cameraGreeting("morning_greeting", "en", { breakfast: "Pesarattu" }, at);
    expect(t).toMatch(/^Good morning/);
    expect(t).toContain("Breakfast today is Pesarattu.");
    expect(speakerSafe(t).ok).toBe(true);
  });
  it("welcomes home with tonight's dinner, in Hindi too", () => {
    expect(cameraGreeting("welcome_home", "en", { dinner: "Jowar roti" }, at)).toMatch(/welcome.*home!.*Tonight's dinner is Jowar roti\./i);
    expect(cameraGreeting("welcome_home", "hi", {}, at)).toContain("स्वागत");
  });
  it("never leaves an empty name slot for other purposes", () => {
    expect(cameraGreeting("hydration", "en", {}, at)).toBe("Time for a glass of water.");
  });
});
