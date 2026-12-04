import { describe, expect, it } from "vitest";
import { avoidReason, enforceFoodRules, foodRulesFor, restricts, ruleConflicts, rulesPromptText } from "./foodRules.ts";
import { FOOD_INDEX } from "./foods-data.ts";
import type { DayPlan } from "./planner.ts";

const today = "2026-12-04";
const lab = (code: string, value: number | null, flag = "high", date = "2026-11-20") => ({ code, value, flag, date });
const ids = (labs: ReturnType<typeof lab>[], conditions: string[] = []) => foodRulesFor({ labs, conditions, today }).map((r) => r.id);

describe("food rules from health", () => {
  it("has no rules for normal or missing results", () => {
    expect(ids([])).toEqual([]);
    expect(ids([lab("hba1c", 5.4, "normal"), lab("ldl", 98, "normal"), lab("hdl", 52, "normal")])).toEqual([]);
  });

  it("tells diabetes from prediabetes by the value, in % or mmol/mol", () => {
    expect(ids([lab("hba1c", 7.2)])).toEqual(["diabetes"]);
    expect(ids([lab("hba1c", 6.0)])).toEqual(["prediabetes"]);
    expect(ids([lab("hba1c", 53)])).toEqual(["diabetes"]); // 53 mmol/mol ≈ 7.0%
    expect(ids([lab("fasting_glucose", 7.4)])).toEqual(["diabetes"]); // mmol/l
    expect(ids([lab("fasting_glucose", 108)])).toEqual(["prediabetes"]);
  });

  it("maps each flagged lab to its food rule", () => {
    expect(ids([lab("ldl", 172)])).toEqual(["cholesterol"]);
    expect(ids([lab("triglycerides", 220)])).toEqual(["triglycerides"]);
    expect(ids([lab("hdl", 34, "low")])).toEqual(["low_hdl"]);
    expect(ids([lab("uric_acid", 8.1)])).toEqual(["uric_acid"]);
    expect(ids([lab("potassium", 5.6)])).toEqual(["potassium"]);
    expect(ids([lab("egfr", 52, "low")])).toEqual(["kidney"]);
    expect(ids([lab("egfr", 40, "low")]).sort()).toEqual(["kidney", "potassium"]);
  });

  it("ignores labs older than about 18 months, or dated after the plan day", () => {
    expect(ids([lab("uric_acid", 8.1, "high", "2025-01-10")])).toEqual([]);
    expect(ids([lab("uric_acid", 8.1, "high", "2026-12-10")])).toEqual([]);
  });

  it("uses the newest result of each test", () => {
    expect(ids([lab("uric_acid", 8.1, "high", "2026-03-01"), lab("uric_acid", 5.9, "normal", "2026-10-01")])).toEqual([]);
  });

  it("reads recorded conditions, including suspected ones", () => {
    expect(ids([], ["Type 2 diabetes"])).toEqual(["diabetes"]);
    expect(ids([], ["Prediabetes"])).toEqual(["prediabetes"]);
    expect(ids([], ["Gout (suspected)"])).toEqual(["uric_acid"]);
    expect(ids([], ["Hypertension", "Fatty liver"])).toEqual(["blood_pressure", "fatty_liver"]);
    expect(ids([lab("hba1c", 6.1)], ["Diabetes"])).toEqual(["diabetes"]);
  });

  it("says why, for the person's own eyes", () => {
    const [r] = foodRulesFor({ labs: [lab("uric_acid", 8.1)], conditions: [], today });
    expect(r.because).toBe("Uric acid 8.1 (20 Nov 2026)");
    expect(avoidReason("mutton", [r])).toBe("uric acid");
    expect(avoidReason("chicken", [r])).toBeNull();
    expect(restricts("prawns", [r])).toBe(true);
    expect(ruleConflicts(["mutton", "rice_raw", "mutton"], [r])).toEqual([{ food_key: "mutton", reason: "not suitable for uric acid" }]);
    expect(rulesPromptText("A", [r])).toContain("Do not use: mutton, sardine, mackerel, prawns");
  });
});

describe("enforcing food rules on a plan", () => {
  const plan = (): DayPlan => ({
    rationale: "",
    meals: [
      { slot: "breakfast", time: "08:00", title: "Tea and upma", dishes: [
        { name: "Tea", portions: [
          { member_id: "p", ingredients: [{ food_key: "tea_milk_sugar", amount: 1 }] },
          { member_id: "n", ingredients: [{ food_key: "tea_milk_sugar", amount: 1 }] },
        ] },
      ] },
      { slot: "lunch", time: "13:00", title: "Rice and mutton curry", dishes: [
        { name: "Rice", portions: [
          { member_id: "p", ingredients: [{ food_key: "rice_raw", amount: 120 }] },
          { member_id: "n", ingredients: [{ food_key: "rice_raw", amount: 90 }] },
        ] },
        { name: "Mutton curry", portions: [
          { member_id: "p", ingredients: [{ food_key: "mutton", amount: 120 }, { food_key: "onion", amount: 40 }] },
          { member_id: "n", ingredients: [{ food_key: "mutton", amount: 100 }, { food_key: "onion", amount: 30 }] },
        ] },
      ] },
      { slot: "dinner", time: "20:00", title: "Rice and dal", dishes: [
        { name: "Rice", portions: [{ member_id: "p", ingredients: [{ food_key: "rice_raw", amount: 100 }] }] },
      ] },
    ],
  });
  const foods = FOOD_INDEX as unknown as Map<string, import("./nutrition.ts").FoodLike>;

  it("removes avoided foods and trims limited ones for that person only", () => {
    const p = plan();
    const rules = foodRulesFor({ labs: [lab("hba1c", 7.0), lab("uric_acid", 8.0)], conditions: [], today });
    const notes = enforceFoodRules(p, "p", rules, foods);
    const mine = p.meals.flatMap((m) => m.dishes.flatMap((d) => d.portions.filter((x) => x.member_id === "p").flatMap((x) => x.ingredients)));
    expect(mine.map((i) => i.food_key)).not.toContain("tea_milk_sugar");
    expect(mine.map((i) => i.food_key)).not.toContain("mutton");
    const rice = mine.filter((i) => i.food_key === "rice_raw").reduce((s, i) => s + i.amount, 0);
    expect(rice).toBeLessThanOrEqual(150);
    expect(rice).toBeGreaterThan(145);
    // The other person's food is unchanged.
    const theirs = p.meals.flatMap((m) => m.dishes.flatMap((d) => d.portions.filter((x) => x.member_id === "n").flatMap((x) => x.ingredients)));
    expect(theirs).toEqual([{ food_key: "tea_milk_sugar", amount: 1 }, { food_key: "rice_raw", amount: 90 }, { food_key: "mutton", amount: 100 }, { food_key: "onion", amount: 30 }]);
    expect(notes.join(" ")).toMatch(/Left out .*Mutton.*uric acid/);
    expect(notes.join(" ")).toMatch(/Kept white rice and poha \(raw weight\) to 150 g/);
  });

  it("changes nothing without rules, or when the plan already fits", () => {
    const p = plan();
    expect(enforceFoodRules(p, "p", [], foods)).toEqual([]);
    const ok = foodRulesFor({ labs: [lab("ldl", 170)], conditions: [], today });
    expect(enforceFoodRules(p, "p", ok, foods)).toEqual([]);
    expect(p).toEqual(plan());
  });
});
