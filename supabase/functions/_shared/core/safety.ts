// Medical safety guardrails that run independently of the AI.
//
// - Deterministic lab-value checks: a result the AI under-reports is still
//   flagged. Thresholds are conservative general adult references (ADA,
//   ACC/AHA, WHO, KDIGO and common Indian lab ranges). They flag "talk to a
//   doctor"; they never diagnose.
// - Allergy / diet conflicts in meal plans.
// - Calorie floors live in energy.ts (CALORIE_FLOORS).

import type { Sex } from "./energy.ts";
import type { FoodLike } from "./nutrition.ts";

export type Severity = "info" | "watch" | "see_doctor" | "urgent";
export type LabFlag = "low" | "normal" | "high" | "unknown";

export const SEVERITY_ORDER: Record<Severity, number> = { info: 0, watch: 1, see_doctor: 2, urgent: 3 };

export function maxSeverity(a: Severity, b: Severity): Severity {
  return SEVERITY_ORDER[a] >= SEVERITY_ORDER[b] ? a : b;
}

/** Canonical lab test codes the AI must map report lines onto. */
export const LAB_CODES = [
  "hba1c", "fasting_glucose", "pp_glucose", "random_glucose",
  "total_cholesterol", "ldl", "hdl", "triglycerides", "vldl", "non_hdl",
  "tsh", "t3", "t4", "free_t3", "free_t4",
  "hemoglobin", "hematocrit", "rbc", "wbc", "platelets", "mcv",
  "ferritin", "iron", "vitamin_d", "vitamin_b12", "folate",
  "creatinine", "egfr", "urea", "bun", "uric_acid",
  "alt", "ast", "alp", "bilirubin_total", "albumin", "ggt",
  "sodium", "potassium", "chloride", "calcium", "magnesium", "phosphorus",
  "crp", "insulin_fasting", "testosterone", "lh", "fsh", "prolactin",
  "urine_albumin", "other",
] as const;
export type LabCode = (typeof LAB_CODES)[number];

export const LAB_LABELS: Partial<Record<LabCode, string>> = {
  hba1c: "HbA1c", fasting_glucose: "Fasting glucose", pp_glucose: "Post-meal glucose", random_glucose: "Random glucose",
  total_cholesterol: "Total cholesterol", ldl: "LDL cholesterol", hdl: "HDL cholesterol", triglycerides: "Triglycerides",
  vldl: "VLDL", non_hdl: "Non-HDL cholesterol", tsh: "TSH", t3: "T3", t4: "T4", free_t3: "Free T3", free_t4: "Free T4",
  hemoglobin: "Haemoglobin", hematocrit: "Haematocrit", platelets: "Platelets", ferritin: "Ferritin",
  vitamin_d: "Vitamin D (25-OH)", vitamin_b12: "Vitamin B12", creatinine: "Creatinine", egfr: "eGFR",
  uric_acid: "Uric acid", alt: "ALT (SGPT)", ast: "AST (SGOT)", sodium: "Sodium", potassium: "Potassium",
  magnesium: "Magnesium", calcium: "Calcium",
};

export interface LabEvaluation {
  flag: LabFlag;
  severity: Severity;
  message: string | null;
}

interface Band {
  test: (v: number, sex: Sex) => boolean;
  severity: Severity;
  flag: LabFlag;
  message: string;
}

const MALE = (sex: Sex) => sex === "male";
const FEMALE = (sex: Sex) => sex === "female";

// Units the rules below expect. Values in other units are only judged against the report's own range.
const RULES: Partial<Record<LabCode, { units: string[]; bands: Band[] }>> = {
  hba1c: {
    units: ["%"],
    bands: [
      { test: (v) => v >= 10, severity: "urgent", flag: "high", message: "HbA1c is very high. Please see a doctor soon." },
      { test: (v) => v >= 6.5, severity: "see_doctor", flag: "high", message: "HbA1c is in the diabetes range. A doctor should confirm and advise." },
      { test: (v) => v >= 5.7, severity: "watch", flag: "high", message: "HbA1c is in the prediabetes range. Diet and activity changes help." },
    ],
  },
  fasting_glucose: {
    units: ["mg/dl"],
    bands: [
      { test: (v) => v >= 250, severity: "urgent", flag: "high", message: "Fasting glucose is very high. Please contact a doctor promptly." },
      { test: (v) => v < 54, severity: "urgent", flag: "low", message: "Glucose is dangerously low. Seek care if you have symptoms." },
      { test: (v) => v >= 126, severity: "see_doctor", flag: "high", message: "Fasting glucose is in the diabetes range." },
      { test: (v) => v >= 100, severity: "watch", flag: "high", message: "Fasting glucose is mildly raised (prediabetes range)." },
      { test: (v) => v < 70, severity: "watch", flag: "low", message: "Fasting glucose is low." },
    ],
  },
  ldl: {
    units: ["mg/dl"],
    bands: [
      { test: (v) => v >= 190, severity: "see_doctor", flag: "high", message: "LDL is very high; a doctor should assess heart risk." },
      { test: (v) => v >= 160, severity: "watch", flag: "high", message: "LDL is high." },
      { test: (v) => v >= 130, severity: "watch", flag: "high", message: "LDL is borderline high." },
    ],
  },
  hdl: {
    units: ["mg/dl"],
    bands: [
      { test: (v, s) => MALE(s) && v < 40, severity: "watch", flag: "low", message: "HDL is low. Regular aerobic exercise, weight loss and not smoking raise it." },
      { test: (v, s) => !MALE(s) && v < 50, severity: "watch", flag: "low", message: "HDL is low. Regular aerobic exercise, weight loss and not smoking raise it." },
    ],
  },
  triglycerides: {
    units: ["mg/dl"],
    bands: [
      { test: (v) => v >= 500, severity: "see_doctor", flag: "high", message: "Triglycerides are very high (pancreatitis risk). See a doctor." },
      { test: (v) => v >= 200, severity: "watch", flag: "high", message: "Triglycerides are high." },
      { test: (v) => v >= 150, severity: "watch", flag: "high", message: "Triglycerides are borderline high." },
    ],
  },
  total_cholesterol: {
    units: ["mg/dl"],
    bands: [{ test: (v) => v >= 240, severity: "watch", flag: "high", message: "Total cholesterol is high." }],
  },
  tsh: {
    units: ["uiu/ml", "miu/l", "µiu/ml", "μiu/ml"],
    bands: [
      { test: (v) => v > 10, severity: "see_doctor", flag: "high", message: "TSH is well above range; a doctor should check thyroid function." },
      { test: (v) => v < 0.1, severity: "see_doctor", flag: "low", message: "TSH is suppressed; a doctor should check thyroid function." },
    ],
  },
  hemoglobin: {
    units: ["g/dl"],
    bands: [
      { test: (v) => v < 7, severity: "urgent", flag: "low", message: "Haemoglobin is very low. Please see a doctor promptly." },
      { test: (v) => v < 10, severity: "see_doctor", flag: "low", message: "Haemoglobin is low (anaemia). A doctor should find the cause." },
      { test: (v, s) => FEMALE(s) && v < 12, severity: "watch", flag: "low", message: "Haemoglobin is mildly low." },
      { test: (v, s) => !FEMALE(s) && v < 13, severity: "watch", flag: "low", message: "Haemoglobin is mildly low." },
      { test: (v, s) => MALE(s) && v > 18.5, severity: "see_doctor", flag: "high", message: "Haemoglobin is high; a doctor should look into it." },
      { test: (v, s) => FEMALE(s) && v > 16.5, severity: "see_doctor", flag: "high", message: "Haemoglobin is high; a doctor should look into it." },
    ],
  },
  ferritin: {
    units: ["ng/ml", "µg/l", "μg/l", "ug/l"],
    bands: [{ test: (v) => v < 15, severity: "see_doctor", flag: "low", message: "Ferritin is low, which points to low iron stores." }],
  },
  vitamin_d: {
    units: ["ng/ml"],
    bands: [
      { test: (v) => v < 12, severity: "see_doctor", flag: "low", message: "Vitamin D is deficient; a doctor can advise on supplements." },
      { test: (v) => v < 20, severity: "watch", flag: "low", message: "Vitamin D is insufficient." },
    ],
  },
  vitamin_b12: {
    units: ["pg/ml"],
    bands: [
      { test: (v) => v < 150, severity: "see_doctor", flag: "low", message: "Vitamin B12 is deficient; a doctor can advise on treatment." },
      { test: (v) => v < 200, severity: "watch", flag: "low", message: "Vitamin B12 is low-normal." },
    ],
  },
  egfr: {
    units: ["ml/min/1.73m2", "ml/min/1.73 m2", "ml/min"],
    bands: [
      { test: (v) => v < 30, severity: "urgent", flag: "low", message: "Kidney function is markedly reduced. Please see a doctor promptly." },
      { test: (v) => v < 60, severity: "see_doctor", flag: "low", message: "Kidney function is reduced; diet changes need a doctor's input." },
    ],
  },
  potassium: {
    units: ["mmol/l", "meq/l"],
    bands: [
      { test: (v) => v < 3.0 || v > 6.0, severity: "urgent", flag: "unknown", message: "Potassium is at a dangerous level. Seek medical advice promptly." },
      { test: (v) => v < 3.5, severity: "see_doctor", flag: "low", message: "Potassium is low." },
      { test: (v) => v > 5.1, severity: "see_doctor", flag: "high", message: "Potassium is high." },
    ],
  },
  sodium: {
    units: ["mmol/l", "meq/l"],
    bands: [
      { test: (v) => v < 125 || v > 155, severity: "urgent", flag: "unknown", message: "Sodium is at a dangerous level. Seek medical advice promptly." },
      { test: (v) => v < 135, severity: "see_doctor", flag: "low", message: "Sodium is low." },
      { test: (v) => v > 145, severity: "see_doctor", flag: "high", message: "Sodium is high." },
    ],
  },
  alt: {
    units: ["u/l", "iu/l"],
    bands: [
      { test: (v) => v > 120, severity: "see_doctor", flag: "high", message: "ALT is more than 3× normal; a doctor should check your liver." },
      { test: (v) => v > 45, severity: "watch", flag: "high", message: "ALT is raised (often fatty liver; weight loss helps)." },
    ],
  },
  uric_acid: {
    units: ["mg/dl"],
    bands: [
      { test: (v, s) => MALE(s) && v > 7.0, severity: "watch", flag: "high", message: "Uric acid is high." },
      { test: (v, s) => !MALE(s) && v > 6.0, severity: "watch", flag: "high", message: "Uric acid is high." },
    ],
  },
  platelets: {
    units: ["10^3/µl", "10^3/ul", "x10^3/ul", "10^9/l", "thou/µl"],
    bands: [
      { test: (v) => v < 50, severity: "urgent", flag: "low", message: "Platelets are very low. Please see a doctor promptly." },
      { test: (v) => v < 150, severity: "watch", flag: "low", message: "Platelets are slightly low." },
    ],
  },
};

export function normalizeUnit(unit: string | null | undefined): string {
  return (unit ?? "").toLowerCase().replace(/\s+/g, "").replace("mg/dl", "mg/dl").replace("μ", "µ");
}

export function evaluateLab(input: {
  code: LabCode | string;
  value: number | null;
  unit?: string | null;
  sex: Sex;
  refLow?: number | null;
  refHigh?: number | null;
}): LabEvaluation {
  if (input.value == null || Number.isNaN(input.value)) return { flag: "unknown", severity: "info", message: null };
  let flag: LabFlag = "unknown";
  let severity: Severity = "info";
  let message: string | null = null;

  if (input.refLow != null || input.refHigh != null) {
    flag = "normal";
    if (input.refLow != null && input.value < input.refLow) flag = "low";
    if (input.refHigh != null && input.value > input.refHigh) flag = "high";
    if (flag !== "normal") {
      severity = "watch";
      message = "Outside the lab's reference range.";
    }
  }

  const rule = RULES[input.code as LabCode];
  const unit = normalizeUnit(input.unit);
  if (rule && rule.units.map(normalizeUnit).includes(unit)) {
    const band = rule.bands.find((b) => b.test(input.value as number, input.sex));
    if (band) {
      if (SEVERITY_ORDER[band.severity] >= SEVERITY_ORDER[severity]) message = band.message;
      severity = maxSeverity(severity, band.severity);
      if (band.flag !== "unknown") flag = band.flag;
    } else if (flag === "unknown") {
      flag = "normal";
    }
  }
  return { flag, severity, message };
}

export interface TrendChange {
  code: string;
  previous: number;
  current: number;
  change: number;
  changePct: number;
  previousDate: string;
  currentDate: string;
}

export function labTrend(history: { code: string; value: number; date: string }[]): TrendChange[] {
  const byCode = new Map<string, { value: number; date: string }[]>();
  for (const h of history) {
    const list = byCode.get(h.code) ?? [];
    list.push(h);
    byCode.set(h.code, list);
  }
  const out: TrendChange[] = [];
  for (const [code, list] of byCode) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.date.localeCompare(b.date));
    const prev = list[list.length - 2];
    const cur = list[list.length - 1];
    out.push({
      code,
      previous: prev.value,
      current: cur.value,
      change: Math.round((cur.value - prev.value) * 100) / 100,
      changePct: prev.value ? Math.round(((cur.value - prev.value) / prev.value) * 1000) / 10 : 0,
      previousDate: prev.date,
      currentDate: cur.date,
    });
  }
  return out;
}

const ALLERGEN_SYNONYMS: Record<string, string[]> = {
  peanut: ["peanut", "groundnut", "palli"],
  tree_nut: ["tree nut", "almond", "cashew", "walnut", "pistachio", "badam", "kaju"],
  milk: ["milk", "dairy", "lactose", "curd", "paneer", "ghee", "butter", "cheese"],
  egg: ["egg"],
  fish: ["fish"],
  shellfish: ["shellfish", "prawn", "shrimp", "crab", "lobster"],
  wheat: ["wheat", "gluten", "atta", "maida"],
  gluten: ["gluten", "wheat"],
  soy: ["soy", "soya"],
  sesame: ["sesame", "til", "gingelly"],
  mustard: ["mustard"],
};

/** Maps free-text allergies ("groundnut allergy") to allergen tags used on foods. */
export function allergyTags(allergies: string[]): Set<string> {
  const tags = new Set<string>();
  for (const raw of allergies) {
    const a = raw.toLowerCase();
    for (const [tag, words] of Object.entries(ALLERGEN_SYNONYMS)) {
      if (words.some((w) => a.includes(w))) tags.add(tag);
    }
  }
  return tags;
}

export interface Conflict {
  food_key: string;
  reason: string;
}

const DIET_RANK: Record<string, number> = { vegan: 0, veg: 1, egg: 2, nonveg: 3 };

/** Foods that break an allergy or the person's diet type (vegetarian etc.). */
export function foodConflicts(
  foodKeys: string[],
  foods: Map<string, FoodLike>,
  opts: { allergies: string[]; diet?: "vegan" | "veg" | "egg" | "nonveg" | null },
): Conflict[] {
  const tags = allergyTags(opts.allergies);
  const out: Conflict[] = [];
  for (const key of new Set(foodKeys)) {
    const f = foods.get(key);
    if (!f) continue;
    for (const a of f.allergens ?? []) {
      if (tags.has(a)) out.push({ food_key: key, reason: `contains ${a.replace("_", " ")} (allergy)` });
    }
    if (opts.diet && f.diet && DIET_RANK[f.diet] > DIET_RANK[opts.diet]) {
      out.push({ food_key: key, reason: `not suitable for a ${opts.diet === "egg" ? "eggetarian" : opts.diet === "veg" ? "vegetarian" : opts.diet} diet` });
    }
  }
  return out;
}

export const AI_DISCLAIMER =
  "AI-generated guidance for general wellness. It is not a diagnosis and does not replace your doctor. Never change prescribed medicines without your doctor.";
