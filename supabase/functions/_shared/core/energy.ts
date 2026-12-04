// Energy requirements: BMR, TDEE (formula, wearable and adaptive) and daily
// calorie / macro targets. Every function is deterministic so the numbers the
// AI sees and the numbers the user sees always come from the same code.

export type Sex = "female" | "male" | "unspecified";
export type ActivityLevel = "sedentary" | "light" | "moderate" | "active" | "very_active";
export type GoalType = "lose" | "maintain" | "gain";

export const ACTIVITY_FACTORS: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

/** Lowest daily intake the app will ever plan without medical supervision. */
export const CALORIE_FLOORS: Record<Sex, number> = { female: 1200, male: 1500, unspecified: 1350 };

export const KCAL_PER_KG_FAT = 7700;

export interface BodyInput {
  weightKg: number;
  heightCm: number;
  age: number;
  sex: Sex;
  bodyFatPct?: number | null;
  totalBodyWaterKg?: number | null;
  measuredBmr?: number | null; // e.g. from a smart scale (estimate)
}

export function mifflinStJeor(b: Pick<BodyInput, "weightKg" | "heightCm" | "age" | "sex">): number {
  const base = 10 * b.weightKg + 6.25 * b.heightCm - 5 * b.age;
  if (b.sex === "male") return base + 5;
  if (b.sex === "female") return base - 161;
  return base - 78; // average of the two constants
}

export function katchMcArdle(leanMassKg: number): number {
  return 370 + 21.6 * leanMassKg;
}

export function leanMass(b: BodyInput): number | null {
  if (b.bodyFatPct != null && b.bodyFatPct > 3 && b.bodyFatPct < 70) {
    return b.weightKg * (1 - b.bodyFatPct / 100);
  }
  if (b.totalBodyWaterKg != null && b.totalBodyWaterKg > 10) return b.totalBodyWaterKg / 0.732;
  return null;
}

export interface BmrEstimate {
  value: number;
  methods: { name: string; value: number }[];
}

/** Averages every method we have data for. Formulas tend to run high for South Asians, so a measured value helps. */
export function estimateBmr(b: BodyInput): BmrEstimate {
  const methods = [{ name: "Mifflin-St Jeor", value: mifflinStJeor(b) }];
  const lm = leanMass(b);
  if (lm) methods.push({ name: "Katch-McArdle", value: katchMcArdle(lm) });
  if (b.measuredBmr && b.measuredBmr > 800 && b.measuredBmr < 4000) {
    methods.push({ name: "Smart scale", value: b.measuredBmr });
  }
  const value = methods.reduce((s, m) => s + m.value, 0) / methods.length;
  return { value: Math.round(value), methods: methods.map((m) => ({ ...m, value: Math.round(m.value) })) };
}

export function formulaTdee(bmr: number, activity: ActivityLevel): number {
  return Math.round(bmr * ACTIVITY_FACTORS[activity]);
}

/**
 * Blend the questionnaire TDEE with wearable "total calories burned".
 * Wearables often overestimate active energy, so the wearable value only
 * moves the estimate halfway and is capped at ±20% of the formula.
 */
export function blendWearableTdee(formula: number, wearableTotalAvg: number | null, daysOfData: number): number {
  if (!wearableTotalAvg || daysOfData < 7) return formula;
  const capped = Math.min(formula * 1.2, Math.max(formula * 0.8, wearableTotalAvg));
  const w = Math.min(0.5, daysOfData / 28);
  return Math.round(formula * (1 - w) + capped * w);
}

export interface AdaptiveInput {
  intake: { date: string; kcal: number }[]; // only fully-logged days
  windowDays: number; // span covered, e.g. 28
  trendStartKg: number;
  trendEndKg: number;
  prior: number; // formula / blended TDEE
}

export interface AdaptiveResult {
  tdee: number;
  observed: number | null;
  confidence: number; // 0-1, how much weight the observed value got
  reason: string;
}

/**
 * Energy balance: expenditure ≈ intake − Δstored energy. Needs at least 14
 * logged days covering 70% of the window; otherwise falls back to the prior.
 */
export function adaptiveTdee(a: AdaptiveInput): AdaptiveResult {
  const logged = a.intake.length;
  if (a.windowDays < 14 || logged < 14 || logged / a.windowDays < 0.7) {
    return { tdee: a.prior, observed: null, confidence: 0, reason: "Not enough complete food logs yet (needs 14+ days)." };
  }
  const avgIntake = a.intake.reduce((s, d) => s + d.kcal, 0) / logged;
  const observed = avgIntake - ((a.trendEndKg - a.trendStartKg) * KCAL_PER_KG_FAT) / a.windowDays;
  // Guard against implausible values from under-logging.
  const bounded = Math.min(a.prior * 1.35, Math.max(a.prior * 0.7, observed));
  const confidence = Math.min(0.8, (logged / 28) * 0.8);
  const tdee = Math.round(a.prior * (1 - confidence) + bounded * confidence);
  return {
    tdee,
    observed: Math.round(observed),
    confidence: Math.round(confidence * 100) / 100,
    reason: `Based on ${logged} logged days and your weight trend over ${a.windowDays} days.`,
  };
}

export interface CalorieTargetInput {
  sex: Sex;
  weightKg: number;
  targetWeightKg: number;
  tdee: number;
  goal: GoalType;
  preferredRateKgPerWeek?: number | null;
  /** Pregnant or breastfeeding: never plan a deficit (or a surplus); a doctor or dietitian sets extra needs. */
  lifeStage?: LifeStage | null;
}

export type LifeStage = "none" | "pregnant" | "breastfeeding";

export const LIFE_STAGE_NOTE: Record<Exclude<LifeStage, "none">, string> = {
  pregnant: "Weight loss is paused during pregnancy. Ojas plans for your usual needs; ask your doctor or dietitian how much extra you need each trimester.",
  breastfeeding: "Weight loss is paused while breastfeeding. Ojas plans for your usual needs; breastfeeding needs extra energy, so ask your doctor or dietitian how much.",
};

export interface CalorieTarget {
  kcal: number;
  deficit: number; // positive = eating below TDEE
  ratePerWeekKg: number;
  floorApplied: boolean;
  notes: string[];
}

export function calorieTarget(i: CalorieTargetInput): CalorieTarget {
  const notes: string[] = [];
  const floor = CALORIE_FLOORS[i.sex];
  if (i.lifeStage === "pregnant" || i.lifeStage === "breastfeeding") {
    return { kcal: roundTo(Math.max(i.tdee, floor), 10), deficit: 0, ratePerWeekKg: 0, floorApplied: i.tdee < floor, notes: [LIFE_STAGE_NOTE[i.lifeStage]] };
  }
  if (i.goal === "maintain" || Math.abs(i.weightKg - i.targetWeightKg) < 0.5) {
    return { kcal: roundTo(Math.max(i.tdee, floor), 10), deficit: 0, ratePerWeekKg: 0, floorApplied: i.tdee < floor, notes };
  }
  if (i.goal === "gain") {
    const surplus = Math.min(350, i.tdee * 0.12);
    return { kcal: roundTo(i.tdee + surplus, 10), deficit: -Math.round(surplus), ratePerWeekKg: Math.round(((surplus * 7) / KCAL_PER_KG_FAT) * 100) / 100, floorApplied: false, notes };
  }
  // Weight loss: 0.5 kg/week by default, never more than 1% of body weight per week.
  const maxRate = i.weightKg * 0.01;
  const rate = Math.min(i.preferredRateKgPerWeek ?? 0.5, maxRate, 1.0);
  let deficit = (rate * KCAL_PER_KG_FAT) / 7;
  // AHA/ACC/TOS 2013: a 500-750 kcal/day deficit; also never more than 25% of needs above 500.
  const cap = Math.min(750, Math.max(500, i.tdee * 0.25));
  if (deficit > cap) {
    deficit = cap;
    notes.push("Deficit capped to protect muscle and keep hunger manageable.");
  }
  let kcal = i.tdee - deficit;
  let floorApplied = false;
  if (kcal < floor) {
    kcal = floor;
    floorApplied = true;
    notes.push(`Kept at the ${floor} kcal safety floor; extra activity, not less food, is the way to speed up.`);
  }
  kcal = roundTo(kcal, 10);
  const realDeficit = i.tdee - kcal;
  return {
    kcal,
    deficit: Math.round(realDeficit),
    ratePerWeekKg: Math.round(((realDeficit * 7) / KCAL_PER_KG_FAT) * 100) / 100,
    floorApplied,
    notes,
  };
}

export interface MacroTargets {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
  water_ml: number;
}

/**
 * Protein 1.3 g/kg of a reference weight (target weight when above it, so
 * overweight people are not over-prescribed), fat 27% of energy, carbohydrate
 * the remainder, fibre 14 g per 1000 kcal (min 25 g women / 30 g men).
 */
export function macroTargets(input: {
  kcal: number;
  weightKg: number;
  targetWeightKg: number;
  sex: Sex;
  proteinPerKg?: number;
}): MacroTargets {
  const ref = Math.min(input.weightKg, Math.max(input.targetWeightKg, input.weightKg * 0.8));
  const protein = Math.round((input.proteinPerKg ?? 1.3) * ref);
  const fat = Math.round((input.kcal * 0.27) / 9);
  const carbs = Math.max(0, Math.round((input.kcal - protein * 4 - fat * 9) / 4) - 10);
  const fibreMin = input.sex === "male" ? 30 : 25;
  const fibre = Math.max(fibreMin, Math.round((input.kcal / 1000) * 14));
  const water = Math.min(3500, Math.max(2000, roundTo(input.weightKg * 35, 100)));
  return { kcal: input.kcal, protein_g: protein, carbs_g: carbs, fat_g: fat, fibre_g: fibre, water_ml: water };
}

/** Extra water for exercise: ~500 ml per hour of activity. */
export function waterForExercise(baseMl: number, exerciseMinutes: number): number {
  return Math.min(5000, roundTo(baseMl + (exerciseMinutes / 60) * 500, 100));
}

export function roundTo(x: number, step: number): number {
  return Math.round(x / step) * step;
}
