import { describe, expect, it } from "vitest";
import { addDays, ageOn, daysBetween, inTimeRange, localDate, localTime, wakingFraction, weekStart, zonedToUtc } from "./time.ts";
import { formatAmount, kcalOf, nutrientsFor, sumIngredients } from "./nutrition.ts";
import { adaptiveTdee, blendWearableTdee, calorieTarget, estimateBmr, formulaTdee, macroTargets, mifflinStJeor } from "./energy.ts";
import { bmi, bmiCategoryAsian, checkTargetWeight, detectPlateau, firstReached, journeyProgress, roadmap, trendSeries, weeklyRate } from "./weight.ts";
import { allergyTags, evaluateLab, foodConflicts, labTrend } from "./safety.ts";
import { evaluateReminder, nextFireAt } from "./reminders.ts";
import type { ReminderContext, ReminderRow } from "./reminders.ts";
import { balancePlan, fixPieceAmounts, groceryTotals, memberDayTotals, validatePlan } from "./planner.ts";
import type { DayPlan } from "./planner.ts";
import { FOOD_INDEX, FOODS } from "./foods-data.ts";
import { dedupeMeasurements, dedupeSessions, overlapRatio, validateIngest } from "./wearables.ts";

const IST = "Asia/Kolkata";

describe("time", () => {
  it("converts IST wall-clock time to UTC and back", () => {
    const utc = zonedToUtc("2026-12-01", "08:30", IST);
    expect(utc.toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(localDate(utc, IST)).toBe("2026-12-01");
    expect(localTime(utc, IST)).toBe("08:30");
  });
  it("handles DST zones", () => {
    // New York: 2026-03-08 is the spring-forward day.
    expect(zonedToUtc("2026-03-09", "09:00", "America/New_York").toISOString()).toBe("2026-03-09T13:00:00.000Z");
    expect(zonedToUtc("2026-03-07", "09:00", "America/New_York").toISOString()).toBe("2026-03-07T14:00:00.000Z");
  });
  it("does date arithmetic", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-11-30", "2027-01-25")).toBe(56);
    expect(weekStart("2026-12-06")).toBe("2026-11-30"); // Sunday -> Monday before
    expect(ageOn("2001-12-02", "2026-12-01")).toBe(24);
  });
  it("handles ranges across midnight", () => {
    expect(inTimeRange("23:30", "22:30", "06:30")).toBe(true);
    expect(inTimeRange("12:00", "22:30", "06:30")).toBe(false);
    expect(wakingFraction("06:30", "06:30", "22:30")).toBe(0);
    expect(wakingFraction("14:30", "06:30", "22:30")).toBeCloseTo(0.5);
  });
});

describe("nutrition", () => {
  it("computes per-100 g and per-piece foods", () => {
    const rice = FOOD_INDEX.get("rice_raw")!;
    const n = nutrientsFor(rice, 45);
    expect(n.kcal).toBeCloseTo(kcalOf({ protein_g: 3.555, carbs_g: 35.19, fat_g: 0.225, fibre_g: 1.26 }));
    const egg = nutrientsFor(FOOD_INDEX.get("egg")!, 2);
    expect(egg.protein_g).toBeCloseTo(12.6);
    expect(Math.round(egg.kcal)).toBe(139);
  });
  it("reports unknown foods instead of inventing values", () => {
    const r = sumIngredients([{ food_key: "toor_dal", amount: 30 }, { food_key: "unicorn", amount: 10 }], FOOD_INDEX);
    expect(r.missing).toEqual(["unicorn"]);
    expect(r.nutrients.protein_g).toBeCloseTo(6.51);
  });
  it("formats amounts for people", () => {
    expect(formatAmount(FOOD_INDEX.get("rice_raw")!, 45)).toBe("45 g raw (≈135 g cooked)");
    expect(formatAmount(FOOD_INDEX.get("oil")!, 5)).toBe("5 g (1 tsp)");
  });
});

describe("food table", () => {
  it("has unique keys and plausible energy values", () => {
    const keys = FOODS.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const f of FOODS) {
      if (f.unit === "pc") expect(f.kcal).toBeLessThan(400);
      else expect(f.kcal).toBeLessThanOrEqual(905);
      expect(f.protein_g).toBeGreaterThanOrEqual(0);
    }
    expect(FOOD_INDEX.get("chicken")!.diet).toBe("nonveg");
    expect(FOOD_INDEX.get("paneer")!.diet).toBe("veg");
    expect(FOOD_INDEX.get("toor_dal")!.diet).toBe("vegan");
  });
});

describe("energy", () => {
  // Numbers match the hand-built plan for Nanditha (25 F, 78 kg, ~163 cm) and Pramod (27 M, 86 kg, ~173 cm).
  it("estimates BMR by averaging the available methods", () => {
    expect(Math.round(mifflinStJeor({ weightKg: 78, heightCm: 163.2, age: 25, sex: "female" }))).toBe(1514);
    const n = estimateBmr({ weightKg: 78, heightCm: 163.2, age: 25, sex: "female", totalBodyWaterKg: 33, measuredBmr: 1448 });
    expect(n.methods).toHaveLength(3);
    expect(n.value).toBe(1435);
    const p = estimateBmr({ weightKg: 86, heightCm: 172.8, age: 27, sex: "male", totalBodyWaterKg: 43.9, measuredBmr: 1797 });
    expect(p.value).toBe(1757);
    expect(formulaTdee(p.value, "light")).toBe(2416);
  });
  it("sets a safe calorie target with deficit cap and floors", () => {
    const n = calorieTarget({ sex: "female", weightKg: 78, targetWeightKg: 58, tdee: 1973, goal: "lose" });
    expect(n.kcal).toBe(1470);
    expect(n.floorApplied).toBe(false);
    const p = calorieTarget({ sex: "male", weightKg: 86, targetWeightKg: 72, tdee: 2417, goal: "lose", preferredRateKgPerWeek: 0.55 });
    expect(p.kcal).toBe(1810);
    const low = calorieTarget({ sex: "female", weightKg: 55, targetWeightKg: 50, tdee: 1500, goal: "lose", preferredRateKgPerWeek: 1 });
    expect(low.kcal).toBe(1200);
    expect(low.floorApplied).toBe(true);
  });
  it("never plans a deficit or surplus in pregnancy or while breastfeeding", () => {
    for (const lifeStage of ["pregnant", "breastfeeding"] as const) {
      const t = calorieTarget({ sex: "female", weightKg: 78, targetWeightKg: 58, tdee: 1973, goal: "lose", lifeStage });
      expect(t).toMatchObject({ kcal: 1970, deficit: 0, ratePerWeekKg: 0 });
      expect(t.notes[0]).toMatch(/Weight loss is paused/);
      expect(calorieTarget({ sex: "female", weightKg: 50, targetWeightKg: 56, tdee: 1900, goal: "gain", lifeStage }).deficit).toBe(0);
    }
    expect(calorieTarget({ sex: "female", weightKg: 78, targetWeightKg: 58, tdee: 1973, goal: "lose", lifeStage: "none" }).kcal).toBe(1470);
  });
  it("derives macro targets from a reference weight", () => {
    const m = macroTargets({ kcal: 1400, weightKg: 78, targetWeightKg: 58, sex: "female" });
    expect(m.protein_g).toBe(81);
    expect(m.fibre_g).toBe(25);
    expect(m.water_ml).toBe(2700);
    expect(m.protein_g * 4 + m.carbs_g * 4 + m.fat_g * 9).toBeLessThanOrEqual(1400);
  });
  it("adapts expenditure from intake and weight trend", () => {
    const intake = Array.from({ length: 28 }, (_, i) => ({ date: addDays("2027-01-01", i), kcal: 1500 }));
    // Trend fell 2 kg in 28 days -> ~550 kcal/day deficit -> observed ~2050.
    const r = adaptiveTdee({ intake, windowDays: 28, trendStartKg: 78, trendEndKg: 76, prior: 1973 });
    expect(r.observed).toBe(2050);
    expect(r.tdee).toBeGreaterThan(1973);
    expect(r.tdee).toBeLessThan(2050);
    const few = adaptiveTdee({ intake: intake.slice(0, 5), windowDays: 28, trendStartKg: 78, trendEndKg: 76, prior: 1973 });
    expect(few.tdee).toBe(1973);
  });
  it("only partially trusts wearable calorie burn", () => {
    expect(blendWearableTdee(2000, 3000, 28)).toBe(2200);
    expect(blendWearableTdee(2000, 2200, 3)).toBe(2000);
  });
});

describe("weight", () => {
  const series = trendSeries(
    Array.from({ length: 30 }, (_, i) => ({ date: addDays("2026-12-01", i), kg: 78 - i * 0.07 + (i % 3 === 0 ? 0.6 : 0) })),
  );
  it("smooths noise and measures the weekly rate", () => {
    const rate = weeklyRate(series, 21)!;
    expect(rate).toBeLessThan(-0.2);
    expect(rate).toBeGreaterThan(-0.7);
  });
  it("detects plateaus only when the trend is flat", () => {
    expect(detectPlateau(series, true).plateau).toBe(false);
    const flat = trendSeries(Array.from({ length: 20 }, (_, i) => ({ date: addDays("2026-12-01", i), kg: 77 + (i % 2) * 0.4 })));
    expect(detectPlateau(flat, true).plateau).toBe(true);
  });
  it("uses Asian BMI cut-offs and rejects underweight targets", () => {
    expect(bmi(78, 163.2)).toBe(29.3);
    expect(bmiCategoryAsian(24)).toBe("overweight");
    expect(checkTargetWeight(163, 45).ok).toBe(false);
    expect(checkTargetWeight(163, 58).ok).toBe(true);
  });
  it("measures journey progress and when milestones were reached", () => {
    expect(journeyProgress(86, 82, 72)).toEqual({ pct: 29, doneKg: 4, leftKg: 10 });
    expect(journeyProgress(86, 87, 72)).toEqual({ pct: 0, doneKg: 0, leftKg: 14 });
    expect(journeyProgress(50, 53, 55).pct).toBe(60);
    const series = [{ date: "2026-11-01", kg: 86, trend: 86 }, { date: "2026-11-10", kg: 81, trend: 81.6 }, { date: "2026-11-20", kg: 81, trend: 81.4 }];
    expect(firstReached(series, 81.7, true)).toBe("2026-11-10");
    expect(firstReached(series, 77.4, true)).toBeNull();
  });

  it("builds a roadmap with milestones", () => {
    const r = roadmap({ startKg: 78, currentKg: 78, targetKg: 58, plannedRateKgPerWeek: 0.5, today: "2026-11-30" });
    expect(r.map((m) => m.label)).toEqual(["−5%", "−10%", "Target"]);
    expect(r[0].kg).toBe(74.1);
    expect(r[0].earliest).toBe("2027-01-24");
    expect(r[2].likely! > r[2].earliest!).toBe(true);
  });
});

describe("safety", () => {
  it("flags Pramod's low HDL and leaves normal values alone", () => {
    expect(evaluateLab({ code: "hdl", value: 34, unit: "mg/dL", sex: "male" })).toMatchObject({ flag: "low", severity: "watch" });
    expect(evaluateLab({ code: "hba1c", value: 5.5, unit: "%", sex: "male" })).toMatchObject({ flag: "normal", severity: "info" });
    expect(evaluateLab({ code: "tsh", value: 3.69, unit: "uIU/ml", sex: "male", refLow: 0.27, refHigh: 4.2 }).flag).toBe("normal");
    expect(evaluateLab({ code: "hemoglobin", value: 16.6, unit: "g/dL", sex: "male", refLow: 13, refHigh: 17 }).severity).toBe("info");
  });
  it("escalates dangerous values regardless of the AI", () => {
    expect(evaluateLab({ code: "potassium", value: 6.4, unit: "mmol/L", sex: "female" }).severity).toBe("urgent");
    expect(evaluateLab({ code: "hba1c", value: 7.1, unit: "%", sex: "female" }).severity).toBe("see_doctor");
    expect(evaluateLab({ code: "hba1c", value: 7.1, unit: "mmol/mol", sex: "female" }).severity).toBe("info");
  });
  it("tracks lab trends", () => {
    const t = labTrend([
      { code: "hdl", value: 34, date: "2026-11-27" },
      { code: "hdl", value: 39, date: "2027-03-01" },
    ]);
    expect(t[0]).toMatchObject({ change: 5, changePct: 14.7 });
  });
  it("catches allergy and diet conflicts", () => {
    expect([...allergyTags(["Groundnut allergy", "lactose"])]).toEqual(["peanut", "milk"]);
    const c = foodConflicts(["peanut_chutney", "chicken", "rice_raw"], FOOD_INDEX, { allergies: ["peanuts"], diet: "veg" });
    expect(c.map((x) => x.food_key).sort()).toEqual(["chicken", "peanut_chutney"]);
  });
});

describe("reminders", () => {
  const base: ReminderContext = {
    now: zonedToUtc("2026-12-01", "14:30", IST),
    tz: IST,
    wakeTime: "06:30",
    sleepTime: "22:30",
    quietHours: { start: "22:30", end: "06:30" },
    loggedSlotsToday: ["breakfast"],
    foodLogsToday: 1,
    waterMlToday: 600,
    waterTargetMl: 2600,
    stepsToday: 6000,
    stepsTarget: 8000,
    weighedToday: false,
  };
  const r = (kind: ReminderRow["kind"], extra: Partial<ReminderRow> = {}): ReminderRow => ({
    id: kind, kind, title: kind, schedule: { times: ["08:00"] }, enabled: true, ...extra,
  });
  it("schedules the next occurrence in local time", () => {
    const next = nextFireAt({ times: ["13:00", "08:00"] }, IST, zonedToUtc("2026-12-01", "08:30", IST))!;
    expect(next.toISOString()).toBe("2026-12-01T07:30:00.000Z");
    const weekly = nextFireAt({ times: ["09:00"], days: [0] }, IST, zonedToUtc("2026-12-01", "08:30", IST))!;
    expect(localDate(weekly, IST)).toBe("2026-12-06");
    expect(nextFireAt({ times: ["09:00"], date: "2026-11-01" }, IST, new Date("2026-12-01T00:00:00Z"))).toBeNull();
  });
  it("skips or sends depending on context", () => {
    expect(evaluateReminder(r("water"), base).action).toBe("send"); // 600 of expected 1300
    expect(evaluateReminder(r("water"), { ...base, waterMlToday: 1200 }).action).toBe("skip");
    expect(evaluateReminder(r("walk"), base).action).toBe("skip"); // 6000 >= 4000 expected
    expect(evaluateReminder(r("meal", { meal_slot: "breakfast" }), base).action).toBe("skip");
    expect(evaluateReminder(r("meal", { meal_slot: "lunch" }), base).action).toBe("send");
    expect(evaluateReminder(r("workout"), base)).toMatchObject({ action: "send", url: "/move/workouts" });
    expect(evaluateReminder(r("workout"), { ...base, workedOutToday: true })).toMatchObject({ action: "skip", reason: "already worked out" });
  });
  it("respects quiet hours except for medicines", () => {
    const night = { ...base, now: zonedToUtc("2026-12-01", "23:00", IST) };
    expect(evaluateReminder(r("water"), night)).toMatchObject({ action: "skip", reason: "quiet hours" });
    expect(evaluateReminder(r("medication"), night).action).toBe("send");
  });
});

describe("planner", () => {
  const plan: DayPlan = {
    rationale: "test",
    meals: [
      {
        slot: "breakfast", time: "08:15", title: "Pesarattu",
        dishes: [
          { name: "Pesarattu", portions: [
            { member_id: "n", ingredients: [{ food_key: "moong_whole", amount: 50 }, { food_key: "oil", amount: 4 }] },
            { member_id: "p", ingredients: [{ food_key: "moong_whole", amount: 60 }, { food_key: "oil", amount: 5 }] },
          ] },
          { name: "Boiled eggs", portions: [
            { member_id: "n", ingredients: [{ food_key: "egg", amount: 1 }] },
            { member_id: "p", ingredients: [{ food_key: "egg", amount: 2 }] },
          ] },
        ],
      },
      {
        slot: "lunch", time: "13:30", title: "Rice, pappu, curd",
        dishes: [
          { name: "Rice", portions: [
            { member_id: "n", ingredients: [{ food_key: "rice_raw", amount: 50 }] },
            { member_id: "p", ingredients: [{ food_key: "rice_raw", amount: 60 }] },
          ] },
          { name: "Palakura pappu", portions: [
            { member_id: "n", ingredients: [{ food_key: "toor_dal", amount: 30 }, { food_key: "spinach", amount: 75 }, { food_key: "oil", amount: 3 }] },
            { member_id: "p", ingredients: [{ food_key: "toor_dal", amount: 40 }, { food_key: "spinach", amount: 100 }, { food_key: "oil", amount: 3 }] },
          ] },
          { name: "Curd", portions: [
            { member_id: "n", ingredients: [{ food_key: "curd", amount: 100 }] },
            { member_id: "p", ingredients: [{ food_key: "curd", amount: 100 }] },
          ] },
        ],
      },
      {
        slot: "dinner", time: "20:30", title: "Jonna rotte and chicken curry",
        dishes: [
          { name: "Jonna rotte", portions: [
            { member_id: "n", ingredients: [{ food_key: "jowar", amount: 50 }] },
            { member_id: "p", ingredients: [{ food_key: "jowar", amount: 60 }] },
          ] },
          { name: "Chicken curry", portions: [
            { member_id: "n", ingredients: [{ food_key: "chicken", amount: 100 }, { food_key: "onion", amount: 40 }, { food_key: "oil", amount: 4 }] },
            { member_id: "p", ingredients: [{ food_key: "chicken", amount: 140 }, { food_key: "onion", amount: 50 }, { food_key: "oil", amount: 4 }] },
          ] },
        ],
      },
    ],
  };
  const targets = [
    { member_id: "n", kcal: 1400, protein_g: 75, fibre_g: 25, kcal_floor: 1200 },
    { member_id: "p", kcal: 1800, protein_g: 100, fibre_g: 30, kcal_floor: 1500 },
  ];
  it("validates structure", () => {
    expect(validatePlan(plan, FOOD_INDEX, ["n", "p"])).toEqual([]);
    const bad = structuredClone(plan);
    bad.meals[0].dishes[0].portions[0].ingredients[0].food_key = "dragonfruit_x";
    expect(validatePlan(bad, FOOD_INDEX, ["n", "p"])[0].level).toBe("error");
  });
  it("balances each person toward their own targets", () => {
    const { plan: out, report } = balancePlan(plan, FOOD_INDEX, targets);
    for (const t of targets) {
      const tot = memberDayTotals(out, t.member_id, FOOD_INDEX);
      expect(Math.abs(tot.kcal - t.kcal) / t.kcal).toBeLessThan(0.06);
      expect(tot.kcal).toBeGreaterThanOrEqual(t.kcal_floor);
      expect(report[t.member_id].before.kcal).not.toBe(report[t.member_id].after.kcal);
    }
    // Practical amounts: eggs stay whole, grams round to 5.
    for (const m of out.meals) for (const d of m.dishes) for (const p of d.portions) for (const i of p.ingredients) {
      const f = FOOD_INDEX.get(i.food_key)!;
      if (f.unit === "pc") expect(Number.isInteger(i.amount)).toBe(true);
    }
  });
  it("adds both people's quantities for the grocery list", () => {
    const g = groceryTotals([plan], FOOD_INDEX);
    expect(g.find((x) => x.food_key === "chicken")!.amount).toBe(240);
  });
});

describe("wearables", () => {
  it("validates and drops out-of-range data", () => {
    const r = validateIngest({
      timezone: IST,
      daily: [
        { date: "2026-12-01", metric: "steps", value: 8432 },
        { date: "2026-12-01", metric: "resting_hr", value: 400 },
        { date: "2026-12-01", metric: "stress", value: 40 },
      ],
      sleep: [{ external_id: "a", start: "2026-11-30T17:00:00Z", end: "2026-12-01T00:30:00Z" }],
      weights: [{ external_id: "w1", measured_at: "2026-12-01T01:00:00Z", value: 77.6 }],
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.daily).toHaveLength(1);
      expect(r.dropped.length).toBe(2);
      expect(r.data.sleep).toHaveLength(1);
    }
    expect(validateIngest({}).ok).toBe(false);
  });
  it("removes the same night reported by two apps", () => {
    expect(overlapRatio("2026-12-01T17:00:00Z", "2026-12-02T01:00:00Z", "2026-12-01T17:10:00Z", "2026-12-02T00:50:00Z")).toBe(1);
    const { keep, duplicates } = dedupeSessions(
      [{ external_id: "samsung-1", start: "2026-12-01T17:00:00Z", end: "2026-12-02T01:00:00Z", source_app: "com.sec.android.app.shealth" }],
      [
        { external_id: "fitbit-1", start: "2026-12-01T17:10:00Z", end: "2026-12-02T00:50:00Z", source_app: "com.fitbit.FitbitMobile" },
        { external_id: "samsung-2", start: "2026-12-02T17:00:00Z", end: "2026-12-03T01:00:00Z", source_app: "com.sec.android.app.shealth" },
      ],
    );
    expect(keep.map((k) => k.external_id)).toEqual(["samsung-2"]);
    expect(duplicates.map((d) => d.external_id)).toEqual(["fitbit-1"]);
  });
  it("removes duplicate weigh-ins from two apps", () => {
    const kept = dedupeMeasurements(
      [{ external_id: "a", measured_at: "2026-12-01T01:00:00Z", value: 77.6 }],
      [{ external_id: "b", measured_at: "2026-12-01T01:04:00Z", value: 77.7 }, { external_id: "c", measured_at: "2026-12-02T01:00:00Z", value: 77.4 }],
    );
    expect(kept.map((k) => k.external_id)).toEqual(["c"]);
  });
});

describe("plan portion safety", () => {
  // Regression: a live plan wrote tea as 150 (ml) per person; tea is counted in cups, so the day came
  // out at ~9,500 kcal for a 1,830 kcal target.
  const target = (member_id: string, kcal: number) => ({ member_id, kcal, protein_g: 20, fibre_g: 10, kcal_floor: kcal * 0.8 });
  const day = (teaAmount: number, member = "a"): DayPlan => ({
    rationale: "",
    meals: [
      { slot: "early", time: "06:30", title: "Tea", dishes: [{ name: "Tea", portions: [{ member_id: member, ingredients: [{ food_key: "tea_milk_half_sugar", amount: teaAmount }] }] }] },
      { slot: "lunch", time: "13:00", title: "Rice and dal", dishes: [{ name: "Rice and dal", portions: [{ member_id: member, ingredients: [{ food_key: "rice_cooked", amount: 250 }, { food_key: "toor_dal", amount: 40 }, { food_key: "oil", amount: 10 }] }] }] },
    ],
  });
  it("reads an impossible piece count as grams/ml", () => {
    const p = day(150);
    const notes = fixPieceAmounts(p, FOOD_INDEX);
    expect(p.meals[0].dishes[0].portions[0].ingredients[0].amount).toBe(1);
    expect(notes).toHaveLength(1);
    const ok = day(2);
    expect(fixPieceAmounts(ok, FOOD_INDEX)).toEqual([]);
    expect(ok.meals[0].dishes[0].portions[0].ingredients[0].amount).toBe(2);
  });
  it("never leaves a day far above the person's target", () => {
    const p = day(10); // ten cups is a real piece count, but a lot of calories with a small target
    const { plan } = balancePlan(p, FOOD_INDEX, [target("a", 600)]);
    expect(memberDayTotals(plan, "a", FOOD_INDEX).kcal).toBeLessThanOrEqual(600 * 1.15);
  });
});
