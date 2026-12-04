import { describe, expect, it } from "vitest";
import type { DayPlan } from "@core/planner.ts";
import { shopUnit, uncookedMeals } from "./kitchen.ts";
import { parseItems } from "../pages/Grocery.tsx";

const plan = {
  rationale: "",
  meals: [
    { slot: "breakfast", time: "08:00", title: "Idli", dishes: [] },
    { slot: "lunch", time: "13:00", title: "Dal rice", dishes: [] },
    { slot: "dinner", time: "20:00", title: "Chicken curry", dishes: [] },
  ],
} as unknown as DayPlan;

describe("kitchen helpers", () => {
  it("types quantities in kg, litres or pieces", () => {
    expect(shopUnit("g")).toMatchObject({ label: "kg", factor: 1000 });
    expect(shopUnit("ml")).toMatchObject({ label: "L", factor: 1000 });
    expect(shopUnit("pc")).toMatchObject({ label: "pc", factor: 1 });
  });

  it("asks about meals that are due and not yet confirmed as cooked, newest first", () => {
    const days = [
      { date: "2026-12-03", plan, usedSlots: ["breakfast", "lunch"] as const },
      { date: "2026-12-04", plan, usedSlots: [] },
      { date: "2026-12-05", plan },
    ].map((d) => ({ ...d, usedSlots: [...(d.usedSlots ?? [])] }));
    const due = uncookedMeals(days, "2026-12-04", "13:30");
    expect(due.map((m) => `${m.date} ${m.slot}`)).toEqual(["2026-12-04 lunch", "2026-12-04 breakfast", "2026-12-03 dinner"]);
  });

  it("reads typed or spoken items into foods with base quantities", () => {
    const items = parseItems("2 kg onions, eggs 12, dish soap");
    expect(items[0]).toMatchObject({ quantity: 2000, unit: "g" });
    expect(items[0].food?.key).toBe("onion");
    expect(items[1].food?.key).toBe("egg");
    expect(items[1].quantity).toBe(12);
    expect(items[2]).toMatchObject({ food: null, name: "dish soap", quantity: null });
  });
});
