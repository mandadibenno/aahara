import { describe, expect, it } from "vitest";
import { cookAnswer, matchDataQuestion, shoppingAnswer, mealAnswer, prepAnswer, remindersAnswer } from "./dataAnswers.ts";
import type { DayPlan } from "./planner.ts";

const plan: DayPlan = {
  rationale: "",
  meals: [
    { slot: "breakfast", time: "08:00", title: "Pesarattu with ginger chutney", dishes: [{ name: "Pesarattu", steps: ["Grind the soaked gram.", "Spread on a hot tawa."], portions: [] }, { name: "Ginger chutney", portions: [] }] },
    { slot: "lunch", time: "13:00", title: "Rice, dal and beans poriyal", dishes: [{ name: "Rice", portions: [] }] },
    { slot: "dinner", time: "20:00", title: "Jowar roti with bottle gourd curry", dishes: [{ name: "Jowar roti", steps: ["Knead the flour with warm water."], portions: [] }] },
  ],
  prep_ahead: [{ when: "night_before", task: "Soak whole green gram for the pesarattu." }, { when: "morning", task: "Chop the bottle gourd" }],
};

describe("which questions are answered from saved data", () => {
  it.each([
    ["What's for dinner tomorrow?", { kind: "meal", day: "tomorrow", slot: "dinner" }],
    ["what are we eating today", { kind: "meal", day: "today", slot: null }],
    ["Today's breakfast?", { kind: "meal", day: "today", slot: "breakfast" }],
    ["show me tomorrow's plan", { kind: "meal", day: "tomorrow", slot: null }],
    ["How do I make tonight's dinner?", { kind: "cook", day: "today", slot: "dinner" }],
    ["What should I soak tonight?", { kind: "prep", day: "tomorrow" }],
    ["What's on my grocery list?", { kind: "grocery", when: "tomorrow" }],
    ["what do we need to buy", { kind: "grocery", when: "tomorrow" }],
    ["What groceries do I need to buy today?", { kind: "grocery", when: "tomorrow" }],
    ["What ingredients are required for tomorrow's meals?", { kind: "grocery", when: "tomorrow" }],
    ["what's on this week's shopping list", { kind: "grocery", when: "week" }],
    ["What ingredients do I need for dinner?", { kind: "ingredients", day: "today", slot: "dinner" }],
    ["Add eggs to my grocery list", { kind: "grocery_add", items: [{ name: "eggs", qty: null, unit: null }] }],
    ["I already have rice and eggs at home. Update my shopping list.", { kind: "pantry_have", items: [{ name: "rice", qty: null, unit: null }, { name: "eggs", qty: null, unit: null }] }],
    ["I already have rice and eggs at home", { kind: "pantry_have", items: [{ name: "rice", qty: null, unit: null }, { name: "eggs", qty: null, unit: null }] }],
    ["Replace paneer with another suitable protein source", { kind: "swap", food: "paneer" }],
    ["What reminders do I have today?", { kind: "reminders", day: "today" }],
  ])("%s", (q, want) => expect(matchDataQuestion(q)).toEqual(want));

  it.each([
    "Is tomorrow's dinner healthy for me?",
    "Can I swap lunch for something with more protein?",
    "Why is my breakfast so small?",
    "Remind me to call mom at 6",
    "How did I sleep last night?",
    "Explain my vitamin D result",
    "Suggest a dinner with paneer instead",
  ])("leaves advice and other questions to the AI: %s", (q) => expect(matchDataQuestion(q)).toBeNull());
});

describe("answers from saved data", () => {
  it("names the meal, time and dishes", () => {
    const t = mealAnswer(plan, "tomorrow", "dinner");
    expect(t).toContain("Tomorrow's dinner (8 pm): Jowar roti with bottle gourd curry.");
  });
  it("lists the whole day in time order", () => {
    expect(mealAnswer(plan, "today", null)).toBe("Today's plan:\n- 8 am breakfast: Pesarattu with ginger chutney\n- 1 pm lunch: Rice, dal and beans poriyal\n- 8 pm dinner: Jowar roti with bottle gourd curry");
  });
  it("says plainly when there's no plan, or that it's being made", () => {
    expect(mealAnswer(null, "tomorrow", "dinner")).toMatch(/isn't ready yet/);
    expect(mealAnswer(null, "today", null, true)).toMatch(/being made right now/);
  });
  it("gives the saved cooking steps", () => {
    expect(cookAnswer(plan, "today", "breakfast")).toBe("Pesarattu (breakfast):\n1. Grind the soaked gram.\n2. Spread on a hot tawa.");
    expect(cookAnswer(plan, "today", "lunch")).toMatch(/no cooking steps saved/);
  });
  it("gives tonight's and this morning's prep", () => {
    expect(prepAnswer(plan, "tomorrow")).toBe("Tonight, for tomorrow:\n- Soak whole green gram for the pesarattu");
    expect(prepAnswer(plan, "today")).toBe("This morning:\n- Chop the bottle gourd");
  });
  it("says what to buy and what's already at home", () => {
    const base = { from: "2026-12-05", to: "2026-12-05", set_aside: [], days_planned: ["2026-12-05"], in_cart: 0, budget: null };
    const line = (name: string, buy_label: string, extra = {}) => ({ name, buy_label, status: "open", estimated: false, ...extra }) as never;
    const t = shoppingAnswer({ ...base, lines: [line("Toor dal (kandi pappu)", "250 g"), line("Whole-wheat atta", "150 g", { estimated: true })], at_home: [line("Rice, white", "")], to_buy: 2 }, "tomorrow");
    expect(t).toBe("For tomorrow's meals you need to buy 2 items:\n- Toor dal: 250 g\n- Whole-wheat atta: about 150 g\nAlready at home: Rice.");
    expect(shoppingAnswer({ ...base, lines: [], at_home: [], days_planned: [], to_buy: 0 }, "tomorrow")).toMatch(/isn't ready yet/);
  });
  it("lists the reminders still to come today", () => {
    const list = [{ title: "Drink water", time: "10:00" }, { title: "Evening walk", time: "18:30" }];
    expect(remindersAnswer(list, "today", "12:15")).toBe("Reminders still to come today (1):\n- 6:30 pm Evening walk");
    expect(remindersAnswer([], "tomorrow", null)).toBe("No reminders tomorrow.");
  });
});
