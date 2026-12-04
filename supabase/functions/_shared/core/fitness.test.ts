import { describe, expect, it } from "vitest";
import { alternatives, baseline, buildWeek, easyVersion, EXERCISE_BY_KEY, EXERCISES, healthLimits, nextTarget, readiness, weekStart, weekTotals } from "./fitness.ts";
import type { FitnessProfile, ReadinessInput } from "./fitness.ts";

const p = (x: Partial<FitnessProfile> = {}): FitnessProfile => ({ goal: "general", experience: "beginner", days_per_week: 3, session_min: 40, equipment: [], restrictions: [], ...x });
const none = healthLimits({ conditions: [] });

describe("exercise library", () => {
  it("has unique keys and valid harder links", () => {
    expect(new Set(EXERCISES.map((e) => e.key)).size).toBe(EXERCISES.length);
    for (const e of EXERCISES) if (e.harder) expect(EXERCISE_BY_KEY.has(e.harder)).toBe(true);
  });
});

describe("weekly plan", () => {
  it("spreads training days and fills the rest with rest days", () => {
    const w = buildWeek(p(), none, "2026-12-07");
    expect(w.days.map((d) => d.type)).toEqual(["fullA", "rest", "cardio", "rest", "fullB", "rest", "rest"]);
    expect(w.days[0].date).toBe("2026-12-07");
    expect(w.days[6].date).toBe("2026-12-13");
  });
  it("uses only bodyweight moves without equipment, and loaded ones with dumbbells", () => {
    const bw = buildWeek(p(), none, "2026-12-07").days[0].items.map((i) => EXERCISE_BY_KEY.get(i.key)!);
    expect(bw.every((e) => e.needs === null)).toBe(true);
    const db = buildWeek(p({ equipment: ["dumbbells"] }), none, "2026-12-07").days[0].items.map((i) => i.key);
    expect(db).toContain("goblet_squat");
  });
  it("respects joints, no-floor and no-jumping", () => {
    const w = buildWeek(p({ restrictions: ["knee", "no_floor", "no_jumping"], days_per_week: 6, experience: "advanced", goal: "endurance" }), none, "2026-12-07");
    const used = w.days.flatMap((d) => d.items).map((i) => EXERCISE_BY_KEY.get(i.key)!);
    expect(used.some((e) => e.loads.includes("knee") || e.floor || e.impact)).toBe(false);
    expect(w.skipped.length).toBeGreaterThan(0); // no squat or lunge left
  });
  it("keeps sessions near the chosen length", () => {
    const w = buildWeek(p({ session_min: 20 }), none, "2026-12-07");
    for (const d of w.days.filter((x) => x.kind === "strength")) expect(d.estMin).toBeLessThanOrEqual(26);
  });
  it("strength goal gets lower reps; high blood pressure keeps them moderate", () => {
    const s = buildWeek(p({ goal: "strength", experience: "intermediate", equipment: ["gym"] }), none, "2026-12-07");
    expect(s.days[0].items[0].reps).toEqual([6, 8]);
    const bp = buildWeek(p({ goal: "strength", experience: "intermediate", equipment: ["gym"] }), healthLimits({ conditions: ["High blood pressure"] }), "2026-12-07");
    expect(bp.days[0].items[0].reps).toEqual([10, 15]);
  });
});

describe("health limits", () => {
  it("pregnancy: no impact, no lying on the back, gentle plan", () => {
    const lim = healthLimits({ conditions: [], lifeStage: "pregnant" });
    expect(lim).toMatchObject({ avoidImpact: true, avoidSupine: true, needsClearance: true });
    const w = buildWeek(p({ experience: "advanced", days_per_week: 6 }), lim, "2026-12-07");
    const used = w.days.flatMap((d) => d.items).map((i) => EXERCISE_BY_KEY.get(i.key)!);
    expect(used.some((e) => e.supine || e.impact || e.level > 1)).toBe(false);
    expect(w.gentle).toBe(true);
  });
  it("back pain spares the lower back; heart disease asks for clearance", () => {
    const lim = healthLimits({ conditions: ["Lower back pain"] });
    expect(lim.joints).toContain("lower_back");
    expect(alternatives("glute_bridge", p({ equipment: ["dumbbells"], experience: "intermediate" }), lim).map((e) => e.key)).not.toContain("db_rdl");
    expect(healthLimits({ conditions: ["Coronary artery disease"] }).needsClearance).toBe(true);
  });
});

describe("progression", () => {
  const item = { key: "goblet_squat", name: "Goblet squat", unit: "reps" as const, sets: 3, reps: [10, 12] as [number, number], restSec: 75 };
  const log = (sets: { reps: number; weight_kg: number }[], extra = {}) => ({ performed_on: "2026-12-01", rpe: 7, pain: false, pain_area: null, items: [{ key: "goblet_squat", sets }], ...extra });
  it("adds weight once every set reaches the top of the range", () => {
    expect(nextTarget(item, [log([{ reps: 12, weight_kg: 8 }, { reps: 12, weight_kg: 8 }, { reps: 12, weight_kg: 8 }])])).toMatchObject({ kind: "up", weight_kg: 9 });
  });
  it("holds when reps fall short or it felt very hard", () => {
    expect(nextTarget(item, [log([{ reps: 12, weight_kg: 8 }, { reps: 10, weight_kg: 8 }])])!.kind).toBe("hold");
    expect(nextTarget(item, [log([{ reps: 12, weight_kg: 8 }, { reps: 12, weight_kg: 8 }], { rpe: 9 })])!.kind).toBe("hold");
  });
  it("flags pain in a joint the exercise loads", () => {
    expect(nextTarget(item, [log([{ reps: 12, weight_kg: 8 }], { pain: true, pain_area: "knee" })])!.kind).toBe("pain");
  });
  it("suggests a harder bodyweight move at the top", () => {
    const pu = { key: "wall_push_up", name: "Wall push-up", unit: "reps" as const, sets: 2, reps: [18, 20] as [number, number], restSec: 60 };
    expect(nextTarget(pu, [{ performed_on: "2026-12-01", rpe: 6, pain: false, pain_area: null, items: [{ key: "wall_push_up", sets: [{ reps: 20 }, { reps: 20 }] }] }])!.kind).toBe("harder");
  });
  it("returns nothing without history", () => expect(nextTarget(item, [])).toBeNull());
});

describe("readiness", () => {
  const base: ReadinessInput = { today: "2026-12-07", sleepLastNightMin: 450, restingHr: 62, restingHrBaseline: 61, hrv: 48, hrvBaseline: 50, recent: [], symptoms: [], maxTempC: null, bp: null, glucose: null };
  it("good to train with normal signals", () => expect(readiness(base).level).toBe("go"));
  it("goes easy on one signal and rests on two", () => {
    expect(readiness({ ...base, sleepLastNightMin: 280 }).level).toBe("easy");
    expect(readiness({ ...base, sleepLastNightMin: 280, restingHr: 70 }).level).toBe("rest");
  });
  it("rests with fever and stops for chest pain, very high BP or a low", () => {
    expect(readiness({ ...base, maxTempC: 38.4 }).level).toBe("rest");
    expect(readiness({ ...base, symptoms: ["Chest pain"] }).level).toBe("stop");
    expect(readiness({ ...base, bp: { sys: 184, dia: 100 } }).level).toBe("stop");
    expect(readiness({ ...base, glucose: 62 }).level).toBe("stop");
  });
  it("notices two hard days in a row and lists missing data", () => {
    const r = readiness({ ...base, sleepLastNightMin: null, hrv: null, recent: [{ performed_on: "2026-12-06", rpe: 9, pain: false, pain_area: null }, { performed_on: "2026-12-05", rpe: 8, pain: false, pain_area: null }] });
    expect(r.level).toBe("easy");
    expect(r.missing).toEqual(["sleep", "heart rate variability"]);
  });
  it("needs 4 days for a baseline", () => {
    expect(baseline([60, 62, 61])).toBeNull();
    expect(baseline([60, 62, 61, 70])).toBe(61.5);
  });
  it("easy version drops sets and sore-joint moves", () => {
    const day = buildWeek(p(), none, "2026-12-07").days[0];
    const easy = easyVersion(day, ["knee"]);
    expect(easy.items.some((i) => EXERCISE_BY_KEY.get(i.key)!.loads.includes("knee"))).toBe(false);
    expect(easy.items.every((i) => i.sets >= 1)).toBe(true);
  });
});

describe("week", () => {
  it("finds Monday", () => {
    expect(weekStart("2026-12-04")).toBe("2026-11-30");
    expect(weekStart("2026-11-30")).toBe("2026-11-30");
  });
  it("compares with the WHO guideline", () => {
    const t = weekTotals([{ session_date: "2026-12-01", duration_min: 40, exercise_type: "strength_training" }, { session_date: "2026-12-02", duration_min: 30, exercise_type: "walking" }, { session_date: "2026-12-02", duration_min: 10, exercise_type: "stretching" }]);
    expect(t).toMatchObject({ activeMin: 70, strengthDays: 1 });
    expect(t.text).toBe("80 more active minutes and strength work on 1 more day to reach the weekly guideline.");
  });
});

describe("variety", () => {
  it("full body B differs from A where there is a choice", () => {
    const w = buildWeek(p({ equipment: ["dumbbells"] }), none, "2026-12-07");
    const a = new Set(w.days.find((d) => d.type === "fullA")!.items.map((i) => i.key));
    const b = w.days.find((d) => d.type === "fullB")!.items.map((i) => i.key);
    expect(b.filter((k) => a.has(k)).length).toBeLessThanOrEqual(1);
  });
});
