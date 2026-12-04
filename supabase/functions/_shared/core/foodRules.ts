// Food rules from each person's health, enforced in code.
//
// Lab results and recorded conditions turn into plain food choices for that person only: foods to
// avoid and daily limits. The planner tells the AI about them, then removes or trims anything that
// still breaks them; ingredient swaps never offer a food someone at the table should avoid.
//
// These choose foods. They never treat, never change medicines and never lower calorie or protein
// targets (that needs a doctor). Thresholds follow ADA, ACC/AHA, ACR and KDIGO food guidance.

import type { FoodLike } from "./nutrition.ts";
import type { DayPlan } from "./planner.ts";
import { addDays } from "./time.ts";
import { homeAverage } from "./vitals.ts";
import type { DatedReading } from "./vitals.ts";

export type RuleId =
  | "diabetes" | "prediabetes" | "triglycerides" | "cholesterol" | "low_hdl"
  | "uric_acid" | "potassium" | "kidney" | "blood_pressure" | "fatty_liver";

export interface FoodLimit {
  keys: string[];
  /** Most per day, in the foods' own unit (all keys in one limit share a unit). */
  max: number;
  label: string;
}

export interface FoodRule {
  id: RuleId;
  /** Short name shown to the person, e.g. "Blood sugar". */
  title: string;
  /** What it does, e.g. "No added sugar or sweets; white rice measured". */
  summary: string;
  /** Why it applies: the lab or condition and its date. Private to the person. */
  because: string;
  avoid: string[];
  limits: FoodLimit[];
}

export interface HealthFacts {
  labs: { code: string; value: number | null; flag: string; date: string }[];
  /** Active or suspected conditions ("Type 2 diabetes", "Gout (suspected)"). */
  conditions: string[];
  /** The day being planned. Labs older than LAB_MAX_AGE_DAYS before it are not used. */
  today: string;
  /** Home readings (blood pressure, glucose); averages over recent weeks can add a rule. */
  vitals?: DatedReading[];
}

export const LAB_MAX_AGE_DAYS = 548; // about 18 months

export const SWEETS = ["gulab_jamun", "besan_laddu"];
const SWEET_DRINKS = ["tea_milk_sugar", "coffee_milk_sugar", "irani_chai"];
const ADDED_SUGAR = ["sugar", "jaggery", "honey"];
const FRIED = ["samosa", "mirchi_bajji", "medu_vada", "puri", "parotta", "namkeen"];
const REFINED = ["maida", "bread_white"];
const PURINE = ["mutton", "sardine", "mackerel", "prawns"];
const HIGH_POTASSIUM = ["coconut_water", "banana", "raw_banana", "dates", "potato", "sweet_potato", "spinach", "amaranth"];
export const SALTY = ["pickle", "namkeen"];
const WHITE_RICE = ["rice_raw", "idli_rice", "poha"];
const SWEET_FRUIT = ["mango", "grapes", "sapota", "custard_apple", "banana"];

const RULES: Record<RuleId, Omit<FoodRule, "because">> = {
  diabetes: {
    id: "diabetes", title: "Blood sugar", summary: "No added sugar, sweets or refined flour; white rice and sweet fruit measured",
    avoid: [...SWEETS, ...SWEET_DRINKS, ...ADDED_SUGAR, ...REFINED, "dates"],
    limits: [
      { keys: WHITE_RICE, max: 150, label: "white rice and poha (raw weight)" },
      { keys: SWEET_FRUIT, max: 150, label: "sweet fruit" },
    ],
  },
  prediabetes: {
    id: "prediabetes", title: "Blood sugar", summary: "No sweets or sweetened drinks; added sugar and white rice measured",
    avoid: [...SWEETS, ...SWEET_DRINKS],
    limits: [
      { keys: ADDED_SUGAR, max: 10, label: "added sugar" },
      { keys: WHITE_RICE, max: 200, label: "white rice and poha (raw weight)" },
    ],
  },
  triglycerides: {
    id: "triglycerides", title: "Triglycerides", summary: "No sweets, sweetened drinks or fried snacks; little added sugar",
    avoid: [...SWEETS, ...SWEET_DRINKS, ...FRIED],
    limits: [{ keys: ADDED_SUGAR, max: 10, label: "added sugar" }],
  },
  cholesterol: {
    id: "cholesterol", title: "Cholesterol", summary: "No fried snacks, butter or full-cream milk; ghee kept small",
    avoid: [...FRIED, "butter", "milk_full", "paneer_butter_masala"],
    limits: [{ keys: ["ghee"], max: 5, label: "ghee" }],
  },
  low_hdl: {
    id: "low_hdl", title: "HDL cholesterol", summary: "No fried snacks or refined flour",
    avoid: [...FRIED, ...REFINED],
    limits: [],
  },
  uric_acid: {
    id: "uric_acid", title: "Uric acid", summary: "No mutton, prawns, sardine or mackerel (high purine)",
    avoid: PURINE,
    limits: [],
  },
  potassium: {
    id: "potassium", title: "Potassium", summary: "No high-potassium foods such as coconut water, banana, potato and spinach",
    avoid: HIGH_POTASSIUM,
    limits: [],
  },
  kidney: {
    id: "kidney", title: "Kidneys", summary: "No pickle or salty snacks. Ask your doctor about protein and potassium",
    avoid: SALTY,
    limits: [],
  },
  blood_pressure: {
    id: "blood_pressure", title: "Blood pressure", summary: "No pickle or salty snacks",
    avoid: SALTY,
    limits: [],
  },
  fatty_liver: {
    id: "fatty_liver", title: "Liver", summary: "No sweets, sweetened drinks or fried snacks; little added sugar",
    avoid: [...SWEETS, ...SWEET_DRINKS, ...FRIED],
    limits: [{ keys: ADDED_SUGAR, max: 10, label: "added sugar" }],
  },
};

const CONDITIONS: [RegExp, RuleId][] = [
  [/pre-?diabet|insulin resist|impaired (fasting )?glucose|pcos|pcod/, "prediabetes"],
  [/diabet|\bt[12]dm\b|\bdm\b/, "diabetes"],
  [/triglycer/, "triglycerides"],
  [/cholesterol|lipid|coronary|\bcad\b|heart (disease|attack)|stroke/, "cholesterol"],
  [/gout|uric|hyperuric/, "uric_acid"],
  [/hyperkal/, "potassium"],
  [/kidney|renal|\bckd\b|nephro/, "kidney"],
  [/hypertens|blood pressure|\bbp\b|\bhtn\b/, "blood_pressure"],
  [/fatty liver|nafld|masld|steatosis/, "fatty_liver"],
];

const fmtDate = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return `${day} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`;
};

/** The food rules that apply to one person, from their recent labs and recorded conditions. */
export function foodRulesFor(h: HealthFacts): FoodRule[] {
  const since = addDays(h.today, -LAB_MAX_AGE_DAYS);
  const latest = new Map<string, HealthFacts["labs"][number]>();
  for (const l of h.labs) {
    if (l.date < since || l.date > h.today) continue;
    const prev = latest.get(l.code);
    if (!prev || l.date > prev.date) latest.set(l.code, l);
  }
  const found = new Map<RuleId, string>();
  const add = (id: RuleId, because: string) => { if (!found.has(id)) found.set(id, because); };
  const why = (name: string, l: { value: number | null; date: string }, unit = "") =>
    `${name}${l.value != null ? ` ${l.value}${unit}` : " flagged"} (${fmtDate(l.date)})`;
  const high = (code: string) => latest.get(code)?.flag === "high" ? latest.get(code)! : null;

  // Blood sugar: HbA1c in % (values above 20 are mmol/mol), glucose in mg/dl or mmol/l.
  const a1c = latest.get("hba1c");
  const fg = latest.get("fasting_glucose");
  const a1cPct = a1c?.value != null ? (a1c.value > 20 ? a1c.value / 10.929 + 2.15 : a1c.value) : null;
  const fgMg = fg?.value != null ? (fg.value < 30 ? fg.value * 18 : fg.value) : null;
  if (a1c && a1cPct != null && a1cPct >= 6.5) add("diabetes", why("HbA1c", a1c, a1c.value! > 20 ? " mmol/mol" : "%"));
  else if (fg && fgMg != null && fgMg >= 126) add("diabetes", why("Fasting glucose", fg));
  else if (a1c && ((a1cPct != null && a1cPct >= 5.7) || (a1cPct == null && a1c.flag === "high"))) add("prediabetes", why("HbA1c", a1c, a1c.value != null && a1c.value <= 20 ? "%" : ""));
  else if (fg && ((fgMg != null && fgMg >= 100) || (fgMg == null && fg.flag === "high"))) add("prediabetes", why("Fasting glucose", fg));

  const tg = high("triglycerides");
  if (tg) add("triglycerides", why("Triglycerides", tg));
  for (const [code, name] of [["ldl", "LDL"], ["total_cholesterol", "Total cholesterol"], ["non_hdl", "Non-HDL cholesterol"]] as const) {
    const l = high(code);
    if (l) { add("cholesterol", why(name, l)); break; }
  }
  const hdl = latest.get("hdl");
  if (hdl?.flag === "low") add("low_hdl", why("HDL", hdl));
  const ua = high("uric_acid");
  if (ua) add("uric_acid", why("Uric acid", ua));
  const k = latest.get("potassium");
  if (k && (k.flag === "high" || (k.value != null && k.value > 5.1))) add("potassium", why("Potassium", k));
  const egfr = latest.get("egfr");
  if (egfr?.value != null && egfr.value < 60) {
    add("kidney", why("eGFR", egfr));
    if (egfr.value < 45) add("potassium", why("eGFR", egfr));
  }
  const cr = high("creatinine");
  if (cr) add("kidney", why("Creatinine", cr));

  // Home readings: an average over several days, never a single reading.
  const bp = homeAverage(h.vitals ?? [], "bp", h.today, 14);
  if (bp && (bp.value >= 135 || (bp.value2 ?? 0) >= 85)) add("blood_pressure", `Home blood pressure average ${bp.value}/${bp.value2} (${bp.count} readings, last 2 weeks)`);
  const fasting = homeAverage(h.vitals ?? [], "glucose", h.today, 30, 3, "fasting");
  if (fasting && fasting.value >= 126) add("diabetes", `Fasting glucose average ${fasting.value} mg/dL (${fasting.count} readings, last 30 days)`);
  else if (fasting && fasting.value >= 100) add("prediabetes", `Fasting glucose average ${fasting.value} mg/dL (${fasting.count} readings, last 30 days)`);

  for (const c of h.conditions) {
    const text = c.toLowerCase();
    const ids = CONDITIONS.filter(([re]) => re.test(text)).map(([, id]) => id);
    // "Prediabetes" also matches the diabetes pattern; it is only prediabetes.
    for (const id of ids) if (!(id === "diabetes" && ids.includes("prediabetes"))) add(id, `Condition: ${c}`);
  }
  // Diabetes already covers everything the prediabetes rule does, and more.
  if (found.has("diabetes")) found.delete("prediabetes");
  return [...found].map(([id, because]) => ({ ...RULES[id], because }));
}

/** Why a food is not suitable under these rules, or null when it is fine. Limited foods are allowed. */
export function avoidReason(foodKey: string, rules: FoodRule[]): string | null {
  const hit = rules.filter((r) => r.avoid.includes(foodKey));
  return hit.length ? hit.map((r) => r.title.toLowerCase()).join(", ") : null;
}

/** Foods (from these keys) that the rules say to avoid. */
export function ruleConflicts(foodKeys: string[], rules: FoodRule[]): { food_key: string; reason: string }[] {
  const out: { food_key: string; reason: string }[] = [];
  for (const key of new Set(foodKeys)) {
    const r = avoidReason(key, rules);
    if (r) out.push({ food_key: key, reason: `not suitable for ${r}` });
  }
  return out;
}

/** True when a food is avoided or limited by any of the rules (swaps should not bring it in). */
export function restricts(foodKey: string, rules: FoodRule[]): boolean {
  return rules.some((r) => r.avoid.includes(foodKey) || r.limits.some((l) => l.keys.includes(foodKey)));
}

/**
 * Applies one person's rules to a plan, in place: removes avoided foods from their portions and
 * scales limited foods down so the day stays within each limit. Other people's portions are untouched.
 * Returns short notes on what changed.
 */
export function enforceFoodRules(plan: DayPlan, memberId: string, rules: FoodRule[], foods: Map<string, FoodLike>): string[] {
  if (!rules.length) return [];
  const notes: string[] = [];
  const name = (k: string) => (foods.get(k)?.name ?? k).split(/[,(]/)[0].trim();
  const portions = plan.meals.flatMap((m) => m.dishes.flatMap((d) => d.portions.filter((p) => p.member_id === memberId)));

  const removed = new Set<string>();
  for (const p of portions) {
    p.ingredients = p.ingredients.filter((i) => {
      const r = avoidReason(i.food_key, rules);
      if (r) removed.add(`${name(i.food_key)} (${r})`);
      return !r;
    });
  }
  if (removed.size) notes.push(`Left out ${[...removed].join(", ")}.`);

  for (const rule of rules) {
    for (const lim of rule.limits) {
      const items = portions.flatMap((p) => p.ingredients.filter((i) => lim.keys.includes(i.food_key)));
      const total = items.reduce((s, i) => s + i.amount, 0);
      if (total <= lim.max) continue;
      const factor = lim.max / total;
      for (const i of items) {
        const pc = foods.get(i.food_key)?.unit === "pc";
        i.amount = pc ? Math.floor(i.amount * factor) : Math.floor(i.amount * factor * 10) / 10;
      }
      for (const p of portions) p.ingredients = p.ingredients.filter((i) => i.amount > 0);
      const unit = foods.get(lim.keys.find((k) => foods.has(k)) ?? "")?.unit ?? "g";
      notes.push(`Kept ${lim.label} to ${lim.max} ${unit === "pc" ? "pieces" : unit} for the day (${rule.title.toLowerCase()}).`);
    }
  }
  return notes;
}

/** One line for the AI planner: what this person's rules allow, by food key. */
export function rulesPromptText(label: string, rules: FoodRule[]): string {
  if (!rules.length) return "";
  const avoid = [...new Set(rules.flatMap((r) => r.avoid))];
  const limits = rules.flatMap((r) => r.limits.map((l) => `${l.keys.join("+")} at most ${l.max} per day in total`));
  return `Person ${label} food rules (from their health; the app enforces these and removes anything that breaks them): ${
    rules.map((r) => `${r.title}: ${r.summary}`).join("; ")}. Do not use: ${avoid.join(", ")}.${limits.length ? ` Limits: ${limits.join("; ")}.` : ""}`;
}
