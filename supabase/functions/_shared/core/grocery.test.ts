import { describe, expect, it } from "vitest";
import {
  alternativeCandidates, applyStock, buildList, formatQty, mealUsage, parseGroceryCommand, replaceInPlan, resolveFood, sectionFor,
  shopRound, splitItems, substituteAmount, toBase,
} from "./grocery.ts";
import type { ItemRow, ListInput, PantryEntry, PlannedDay } from "./grocery.ts";
import { FOOD_INDEX, FOODS } from "./foods-data.ts";
import type { FoodLike } from "./nutrition.ts";
import type { DayPlan } from "./planner.ts";

const foods = FOOD_INDEX as unknown as Map<string, FoodLike>;
const A = "member-a", B = "member-b";
const TODAY = "2026-12-04", TOMORROW = "2026-12-05";

function day(date: string, meals: DayPlan["meals"]): PlannedDay {
  return { date, plan: { rationale: "", meals } };
}
const dalRice = (time = "13:00", slot: "lunch" | "dinner" = "lunch"): DayPlan["meals"][number] => ({
  slot, time, title: "Dal and rice", dishes: [
    { name: "Dal", portions: [{ member_id: A, ingredients: [{ food_key: "toor_dal", amount: 40 }, { food_key: "tomato", amount: 50 }] }, { member_id: B, ingredients: [{ food_key: "toor_dal", amount: 30 }, { food_key: "tomato", amount: 40 }] }] },
    { name: "Rice", portions: [{ member_id: A, ingredients: [{ food_key: "rice_raw", amount: 70 }] }, { member_id: B, ingredients: [{ food_key: "rice_raw", amount: 60 }] }] },
  ],
});
const input = (over: Partial<ListInput>): ListInput => ({ from: TOMORROW, to: TOMORROW, today: TODAY, days: [], pantry: [], rows: [], foods, ...over });
const line = (l: ReturnType<typeof buildList>, key: string) => [...l.lines, ...l.at_home, ...l.set_aside].find((x) => x.food_key === key || x.key === key);

describe("grocery list from meal plans", () => {
  it("adds up every family member's portions and merges the same ingredient across meals and days", () => {
    const l = buildList(input({ to: "2026-12-06", days: [day(TOMORROW, [dalRice(), dalRice("20:00", "dinner")]), day("2026-12-06", [dalRice()])] }));
    const dal = line(l, "toor_dal")!;
    expect(dal.needed).toBe(70 * 3);
    expect(l.lines.filter((x) => x.food_key === "toor_dal")).toHaveLength(1);
    expect(dal.meals.map((m) => `${m.date} ${m.slot}`)).toEqual(["2026-12-05 lunch", "2026-12-05 dinner", "2026-12-06 lunch"]);
    expect(dal.buy).toBe(250); // 210 g rounded up to a 50 g step
    expect(line(l, "tomato")!.buy).toBe(300); // 270 g fresh + 10% = 297 → 300 g
    expect(l.days_planned).toEqual(["2026-12-05", "2026-12-06"]);
    expect(l.to_buy).toBe(3);
  });

  it("only buys what the kitchen doesn't already cover", () => {
    const pantry: PantryEntry[] = [{ food_key: "rice_raw", name: "Rice", quantity: 1000 }, { food_key: "toor_dal", name: "Toor dal", quantity: 30 }, { food_key: "tomato", name: "Tomato", quantity: null }];
    const l = buildList(input({ days: [day(TOMORROW, [dalRice()])], pantry }));
    expect(l.at_home.map((x) => x.food_key).sort()).toEqual(["rice_raw", "tomato"]); // counted stock, and "we have it" without a count
    const dal = line(l, "toor_dal")!;
    expect([dal.needed, dal.at_home, dal.short, dal.buy]).toEqual([70, 30, 40, 50]);
  });

  it("lets today's remaining meals use the stock first, unless you've confirmed they were cooked", () => {
    const pantry: PantryEntry[] = [{ food_key: "rice_raw", name: "Rice", quantity: 200 }];
    const days = [day(TODAY, [dalRice("20:00", "dinner")]), day(TOMORROW, [dalRice()])];
    expect(line(buildList(input({ days, pantry })), "rice_raw")!.short).toBe(60); // dinner tonight takes 130 g of the 200 g
    const cooked = [{ ...days[0], usedSlots: ["dinner" as const] }, days[1]];
    expect(line(buildList(input({ days: cooked, pantry })), "rice_raw")!.short).toBe(0);
  });

  it("turns home-made items into what you actually buy, marked as estimates", () => {
    const l = buildList(input({ days: [day(TOMORROW, [{ slot: "dinner", time: "20:00", title: "Phulka and curry", dishes: [{ name: "Phulka", portions: [{ member_id: A, ingredients: [{ food_key: "phulka", amount: 3 }] }, { member_id: B, ingredients: [{ food_key: "phulka", amount: 2 }] }] }] }])] }));
    const atta = line(l, "atta")!;
    expect(atta.needed).toBe(125);
    expect(atta.estimated).toBe(true);
    expect(line(l, "phulka")).toBeUndefined();
  });

  it("keeps your own items through plan changes and merges them with the same planned ingredient", () => {
    const rows: ItemRow[] = [
      { id: "m1", origin: "manual", food_key: "egg", name: "Eggs", status: "open", quantity: 6 },
      { id: "m2", origin: "manual", food_key: null, name: "Dish soap", status: "open", quantity: null, unit: "pc" },
      { id: "m3", origin: "manual", food_key: "toor_dal", name: "Toor dal", status: "open", quantity: 500 },
    ];
    const before = buildList(input({ days: [day(TOMORROW, [dalRice()])], rows }));
    const dal = line(before, "toor_dal")!;
    expect(before.lines.filter((x) => x.food_key === "toor_dal")).toHaveLength(1);
    expect(dal.buy).toBe(100 + 500);
    expect(dal.manual_row_id).toBe("m3");
    expect(line(before, "egg")!.buy_label).toBe("6 eggs");
    expect(line(before, "m:m2")!.section).toBe("other");

    // Regenerated plan without dal: your 500 g stays, the planned part goes.
    const after = buildList(input({ days: [day(TOMORROW, [{ slot: "lunch", time: "13:00", title: "Curd rice", dishes: [{ name: "Curd rice", portions: [{ member_id: A, ingredients: [{ food_key: "curd", amount: 150 }] }] }] }])], rows }));
    expect(line(after, "m:m3")!.buy).toBe(500);
    expect(line(after, "m:m1")).toBeDefined();
    expect(line(after, "m:m2")).toBeDefined();
    expect(line(after, "curd")).toBeDefined();
  });

  it("applies your ticks, edits, removals and moves, and lets old choices expire", () => {
    const days = [day(TOMORROW, [dalRice()])];
    const rows: ItemRow[] = [
      { id: "p1", origin: "plan", food_key: "toor_dal", name: "", status: "in_cart", applies_through: TOMORROW },
      { id: "p2", origin: "plan", food_key: "tomato", name: "", status: "open", qty_override: 1000, applies_through: TOMORROW },
      { id: "p3", origin: "plan", food_key: "rice_raw", name: "", status: "removed", applies_through: TOMORROW },
    ];
    const l = buildList(input({ days, rows }));
    expect(l.in_cart).toBe(1);
    expect(line(l, "tomato")!.buy_label).toBe("1 kg");
    expect(line(l, "tomato")!.by_you).toBe(true);
    expect(l.set_aside.map((x) => x.food_key)).toEqual(["rice_raw"]);

    const later = buildList(input({ today: "2026-12-06", from: "2026-12-06", to: "2026-12-06", days: [day("2026-12-06", [dalRice()])], rows }));
    expect(later.set_aside).toHaveLength(0); // yesterday's removal doesn't hide rice from new meals
    expect(later.in_cart).toBe(0);

    const held = buildList(input({ days, rows: [{ id: "p4", origin: "plan", food_key: "tomato", name: "", status: "open", hold_until: TOMORROW, applies_through: TOMORROW }] }));
    expect(held.set_aside.map((x) => x.food_key)).toEqual(["tomato"]);
  });

  it("sorts into supermarket sections and estimates the budget only from known prices", () => {
    const pantry: PantryEntry[] = [{ food_key: "toor_dal", name: "Toor dal", quantity: 0, price_per_unit: 160 }];
    const l = buildList(input({ days: [day(TOMORROW, [dalRice()])], pantry }));
    expect(l.lines.map((x) => x.section)).toEqual(["vegetables", "grains", "grains"]);
    expect(l.budget).toEqual({ amount: 16, priced: 1, of: 3 }); // 100 g at ₹160/kg
  });
});

describe("quantities", () => {
  it("rounds to shop sizes and shows sensible units", () => {
    const oil = foods.get("oil")!, egg = foods.get("egg")!, rice = foods.get("rice_raw")!, milk = foods.get("milk_toned")!;
    expect(formatQty(shopRound(30, oil), oil)).toBe("50 ml");
    expect(formatQty(shopRound(4.2, egg), egg)).toBe("5 eggs");
    expect(formatQty(shopRound(1100, rice), rice)).toBe("1.25 kg");
    expect(formatQty(shopRound(600, milk), milk)).toBe("600 ml");
    expect(toBase(2, "kg", rice)).toBe(2000);
    expect(toBase(1, "l", oil)).toBeCloseTo(920);
    expect(toBase(1, "dozen" as never, egg)).toBeNull();
    expect(toBase(12, "pc", egg)).toBe(12);
  });
  it("puts hand-typed items in the right section", () => {
    expect(sectionFor(null, "Turmeric powder")).toBe("spices");
    expect(sectionFor(null, "Coriander leaves")).toBe("vegetables");
    expect(sectionFor(null, "Dishwash bar")).toBe("other");
    expect(sectionFor(foods.get("paneer"), "")).toBe("dairy");
  });
});

describe("kitchen stock", () => {
  it("takes a cooked meal's ingredients off the stock, never below zero", () => {
    const usage = mealUsage({ rationale: "", meals: [dalRice()] }, "lunch");
    expect(usage).toContainEqual({ food_key: "toor_dal", delta: -70 });
    expect(applyStock(50, -70)).toBe(0);
    expect(applyStock(null, -70)).toBeNull();
    expect(applyStock(undefined, 500)).toBe(500);
  });
});

describe("understanding what you say", () => {
  it.each([
    ["Add eggs to my grocery list", { kind: "add", items: [{ name: "eggs", qty: null, unit: null }] }],
    ["add 2 kg rice and a dozen eggs to the shopping list", { kind: "add", items: [{ name: "rice", qty: 2, unit: "kg" }, { name: "eggs", qty: 12, unit: "pc" }] }],
    ["I already have rice and eggs at home.", { kind: "have", items: [{ name: "rice", qty: null, unit: null }, { name: "eggs", qty: null, unit: null }] }],
    ["we have 1 litre of milk", { kind: "have", items: [{ name: "milk", qty: 1, unit: "l" }] }],
    ["onions are already at home", { kind: "have", items: [{ name: "onions", qty: null, unit: null }] }],
  ])("%s", (text, want) => expect(parseGroceryCommand(text)).toEqual(want));

  it.each(["What groceries do I need?", "I have a headache", "add a reminder for 6pm"])("ignores %s", (t) => expect(parseGroceryCommand(t)).toBeNull());

  it("reads amounts written after the item", () => {
    expect(splitItems("eggs 12, onions 2 kg, 1 kg rice, dish soap")).toEqual([
      { name: "eggs", qty: 12, unit: "pc" }, { name: "onions", qty: 2, unit: "kg" }, { name: "rice", qty: 1, unit: "kg" }, { name: "dish soap", qty: null, unit: null },
    ]);
  });

  it("finds the food you mean", () => {
    expect(resolveFood("eggs", FOODS)?.key).toBe("egg");
    expect(resolveFood("rice", FOODS)?.key).toBe("rice_raw");
    expect(resolveFood("Toor dal", FOODS)?.key).toBe("toor_dal");
    expect(resolveFood("paneer", FOODS)?.key).toBe("paneer");
    expect(resolveFood("onions", FOODS)?.key).toBe("onion");
    expect(resolveFood("unicorn steak", FOODS)).toBeNull();
    const chutney = { key: "mint_chutney", name: "Mint-coriander chutney", unit: "g" as const, kind: "dish" };
    expect(resolveFood("coriander", [chutney])).toBeNull();
    expect(resolveFood("mint chutney", [chutney])?.key).toBe("mint_chutney");
  });
});

describe("swapping an ingredient", () => {
  const paneer = FOOD_INDEX.get("paneer")!, tofu = FOOD_INDEX.get("tofu")!;
  it("keeps protein equal between protein foods", () => {
    const amount = substituteAmount(paneer, tofu, 100);
    expect(Math.abs((amount * tofu.protein_g) / 100 - paneer.protein_g)).toBeLessThan(1.5);
  });
  it("swaps it everywhere in the plan and notes the change", () => {
    const plan: DayPlan = { rationale: "", meals: [{ slot: "dinner", time: "20:00", title: "Paneer bhurji", dishes: [{ name: "Bhurji", portions: [{ member_id: A, ingredients: [{ food_key: "paneer", amount: 100 }, { food_key: "onion", amount: 40 }] }] }] }] };
    const { plan: next, changed } = replaceInPlan(plan, "paneer", tofu, paneer);
    expect(changed).toBe(1);
    expect(next.meals[0].dishes[0].portions[0].ingredients.map((i) => i.food_key)).toEqual(["tofu", "onion"]);
    expect(next.meals[0].dishes[0].notes).toMatch(/Paneer swapped for Tofu/);
    expect(plan.meals[0].dishes[0].portions[0].ingredients[0].food_key).toBe("paneer"); // original untouched
  });
  it("only offers alternatives that fit everyone's diet and allergies", () => {
    const c = alternativeCandidates(paneer, FOODS, { diets: ["veg", "nonveg"], allergies: ["soy"] });
    expect(c.length).toBeGreaterThan(0);
    for (const f of c) {
      expect(["vegan", "veg"]).toContain(f.diet);
      expect(f.key).not.toBe("tofu");
      expect(f.key).not.toBe("soya_chunks");
    }
  });
});

describe("evening shopping reminder", () => {
  it("says how many ingredients to buy for tomorrow and opens the list", async () => {
    const { eveningReminder } = await import("./grocery.ts");
    const l = buildList(input({ days: [day(TOMORROW, [dalRice()])] }));
    expect(eveningReminder(l)).toEqual({ send: true, title: "Your grocery list for tomorrow is ready", body: "You need to purchase 3 ingredients for your planned meals.", url: "/food/grocery?when=tomorrow" });
    expect(eveningReminder(buildList(input({})))).toEqual({ send: false, reason: "No meal plan for tomorrow yet" });
    const covered = buildList(input({ days: [day(TOMORROW, [dalRice()])], pantry: ["toor_dal", "tomato", "rice_raw"].map((k) => ({ food_key: k, name: k, quantity: null })) }));
    expect(eveningReminder(covered).send).toBe(false);
  });
});
