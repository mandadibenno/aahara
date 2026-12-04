// Builds each person's health picture from the database: targets (formula,
// wearable-blended and adaptive), weight trend, intake, activity, sleep,
// labs, conditions, medicines and remembered preferences.
import { adaptiveTdee, blendWearableTdee, calorieTarget, CALORIE_FLOORS, estimateBmr, formulaTdee, macroTargets } from "./core/energy.ts";
import type { LifeStage } from "./core/energy.ts";
import type { ActivityLevel, AdaptiveResult, BmrEstimate, CalorieTarget, GoalType, MacroTargets, Sex } from "./core/energy.ts";
import { bmi, detectPlateau, trendSeries, weeklyRate } from "./core/weight.ts";
import type { TrendPoint } from "./core/weight.ts";
import { addDays, ageOn, localDate } from "./core/time.ts";
import { FOODS } from "./core/foods-data.ts";
import { foodRulesFor, LAB_MAX_AGE_DAYS } from "./core/foodRules.ts";
import type { FoodRule } from "./core/foodRules.ts";
import { homeAverage, VITAL_META } from "./core/vitals.ts";
import type { DatedReading, VitalKind } from "./core/vitals.ts";
import type { FoodLike } from "./core/nutrition.ts";
import { rulesWithOwnFoods } from "./core/ownFoods.ts";
import type { OwnFood } from "./core/ownFoods.ts";
import { HttpError } from "./http.ts";
import type { Admin } from "./supabase.ts";

export interface Profile {
  id: string;
  display_name: string;
  sex: Sex | null;
  date_of_birth: string | null;
  height_cm: number | null;
  timezone: string;
  activity_level: ActivityLevel;
  diet_type: "vegan" | "veg" | "egg" | "nonveg" | null;
  likes: string[];
  dislikes: string[];
  allergies: string[];
  cuisine_notes: string | null;
  budget_notes: string | null;
  cooking_notes: string | null;
  wake_time: string;
  sleep_time: string;
  work_start: string | null;
  work_end: string | null;
  lunch_at_work: boolean;
  steps_target: number;
  scale_bmr: number | null;
  scale_body_water_kg: number | null;
  onboarded_at: string | null;
  language: Language;
  life_stage: LifeStage;
  health_focus: string[];
  sleep_quality: "good" | "fair" | "poor" | null;
  stress_level: "low" | "medium" | "high" | null;
  smoking: "never" | "former" | "current" | null;
  alcohol: "none" | "occasional" | "weekly" | "daily" | null;
  work_pattern: "day" | "shift" | "home" | "student" | "retired" | "other" | null;
}

export type Language = "en" | "hi" | "te";
export const LANGUAGE_NAMES: Record<Language, string> = { en: "English", hi: "Hindi", te: "Telugu" };

/** An instruction for AI-written text in the person's language. Empty for English. */
export function languageInstruction(lang: Language | null | undefined): string {
  if (!lang || lang === "en") return "";
  return `Write everything you say to this person in ${LANGUAGE_NAMES[lang]} (${lang === "hi" ? "Devanagari" : "Telugu"} script), in simple everyday words. Keep food names as people commonly say them, and keep numbers and units as digits.
`;
}

export async function loadProfile(a: Admin, userId: string): Promise<Profile> {
  const { data, error } = await a.from("profiles").select("*").eq("id", userId).single();
  if (error || !data) throw new HttpError(404, "Profile not found.");
  return {
    ...data,
    height_cm: data.height_cm == null ? null : Number(data.height_cm),
    scale_body_water_kg: data.scale_body_water_kg == null ? null : Number(data.scale_body_water_kg),
    wake_time: String(data.wake_time).slice(0, 5),
    sleep_time: String(data.sleep_time).slice(0, 5),
    work_start: data.work_start ? String(data.work_start).slice(0, 5) : null,
    work_end: data.work_end ? String(data.work_end).slice(0, 5) : null,
    language: data.language ?? "en",
    life_stage: data.life_stage ?? "none",
    health_focus: data.health_focus ?? [],
  } as Profile;
}

export async function weightSeries(a: Admin, userId: string, tz: string, sinceDays = 120): Promise<TrendPoint[]> {
  const since = new Date(Date.now() - sinceDays * 86_400_000).toISOString();
  const { data } = await a.from("weight_logs").select("measured_at, weight_kg").eq("user_id", userId).gte("measured_at", since).order("measured_at");
  return trendSeries((data ?? []).map((w) => ({ date: localDate(new Date(w.measured_at), tz), kg: Number(w.weight_kg) })));
}

export interface Goal {
  goal_type: GoalType;
  start_weight_kg: number | null;
  target_weight_kg: number;
  preferred_rate_kg_week: number | null;
  started_on: string;
}

export async function activeGoal(a: Admin, userId: string): Promise<Goal | null> {
  const { data } = await a.from("goals").select("*").eq("user_id", userId).eq("active", true).maybeSingle();
  if (!data) return null;
  return {
    goal_type: data.goal_type,
    start_weight_kg: data.start_weight_kg == null ? null : Number(data.start_weight_kg),
    target_weight_kg: Number(data.target_weight_kg),
    preferred_rate_kg_week: data.preferred_rate_kg_week == null ? null : Number(data.preferred_rate_kg_week),
    started_on: data.started_on,
  };
}

export async function dailyIntake(a: Admin, userId: string, from: string, to: string) {
  const { data } = await a.from("food_logs").select("log_date, kcal, protein_g, carbs_g, fat_g, fibre_g, meal_slot")
    .eq("user_id", userId).gte("log_date", from).lte("log_date", to);
  const days = new Map<string, { kcal: number; protein_g: number; carbs_g: number; fat_g: number; fibre_g: number; entries: number; slots: Set<string> }>();
  for (const r of data ?? []) {
    const d = days.get(r.log_date) ?? { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0, entries: 0, slots: new Set<string>() };
    d.kcal += Number(r.kcal); d.protein_g += Number(r.protein_g); d.carbs_g += Number(r.carbs_g);
    d.fat_g += Number(r.fat_g); d.fibre_g += Number(r.fibre_g); d.entries++; d.slots.add(r.meal_slot);
    days.set(r.log_date, d);
  }
  return days;
}

export interface TargetsResult {
  date: string;
  targets: MacroTargets;
  source: "formula" | "adaptive" | "manual";
  bmr: BmrEstimate;
  tdee: { formula: number; withWearable: number; adaptive: AdaptiveResult; used: number };
  calorie: CalorieTarget;
  floor: number;
  weight: { latestKg: number; trendKg: number; ratePerWeek: number | null; bmi: number | null; plateau: boolean };
  goal: Goal | null;
}

/** Daily targets for one person. Deterministic: the same inputs always give the same numbers. */
export async function computeTargets(a: Admin, userId: string, date: string, persist = true): Promise<TargetsResult> {
  const p = await loadProfile(a, userId);
  if (!p.sex || !p.date_of_birth || !p.height_cm) {
    throw new HttpError(409, "Finish your profile (sex, date of birth and height) to get targets.", "profile_incomplete");
  }
  const [series, goal] = await Promise.all([weightSeries(a, userId, p.timezone), activeGoal(a, userId)]);
  const last = series[series.length - 1];
  const latestKg = last?.kg ?? goal?.start_weight_kg ?? null;
  if (latestKg == null) throw new HttpError(409, "Log your weight first to get targets.", "no_weight");
  const trendKg = last?.trend ?? latestKg;
  const age = ageOn(p.date_of_birth, date);
  const bmr = estimateBmr({ weightKg: trendKg, heightCm: p.height_cm, age, sex: p.sex, totalBodyWaterKg: p.scale_body_water_kg, measuredBmr: p.scale_bmr });
  const formula = formulaTdee(bmr.value, p.activity_level);

  const { data: wear } = await a.from("wearable_daily").select("value").eq("user_id", userId).eq("metric", "total_kcal")
    .gte("date", addDays(date, -14)).lte("date", addDays(date, -1));
  const wearVals = (wear ?? []).map((w) => Number(w.value));
  const withWearable = blendWearableTdee(formula, wearVals.length ? wearVals.reduce((s, v) => s + v, 0) / wearVals.length : null, wearVals.length);

  const windowStart = addDays(date, -28);
  const intakeDays = await dailyIntake(a, userId, windowStart, addDays(date, -1));
  // Count a day only when it looks fully logged (3+ entries and a plausible total).
  const intake = [...intakeDays.entries()].filter(([, d]) => d.entries >= 3 && d.kcal >= 800).map(([d, v]) => ({ date: d, kcal: v.kcal }));
  const inWindow = series.filter((s) => s.date >= windowStart);
  const adaptive = adaptiveTdee({
    intake,
    windowDays: 28,
    trendStartKg: inWindow[0]?.trend ?? trendKg,
    trendEndKg: inWindow[inWindow.length - 1]?.trend ?? trendKg,
    prior: withWearable,
  });
  // In pregnancy and while breastfeeding, weight change is not a sign of energy balance.
  const pregnancy = p.life_stage === "pregnant" || p.life_stage === "breastfeeding";
  const used = adaptive.confidence > 0 && !pregnancy ? adaptive.tdee : withWearable;

  const goalType: GoalType = goal?.goal_type ?? "maintain";
  const calorie = calorieTarget({
    sex: p.sex,
    weightKg: trendKg,
    targetWeightKg: goal?.target_weight_kg ?? trendKg,
    tdee: used,
    goal: goalType,
    preferredRateKgPerWeek: goal?.preferred_rate_kg_week,
    lifeStage: p.life_stage,
  });
  let targets = macroTargets({ kcal: calorie.kcal, weightKg: trendKg, targetWeightKg: goal?.target_weight_kg ?? trendKg, sex: p.sex });
  let source: TargetsResult["source"] = adaptive.confidence > 0 && !pregnancy ? "adaptive" : "formula";

  const { data: manual } = await a.from("nutrition_targets").select("*").eq("user_id", userId).eq("source", "manual")
    .lte("effective_date", date).order("effective_date", { ascending: false }).limit(1).maybeSingle();
  if (manual) {
    targets = { kcal: manual.kcal, protein_g: manual.protein_g, carbs_g: manual.carbs_g, fat_g: manual.fat_g, fibre_g: manual.fibre_g, water_ml: manual.water_ml };
    source = "manual";
  }

  const rate = weeklyRate(series);
  const result: TargetsResult = {
    date,
    targets,
    source,
    bmr,
    tdee: { formula, withWearable, adaptive, used },
    calorie,
    floor: CALORIE_FLOORS[p.sex],
    weight: {
      latestKg,
      trendKg,
      ratePerWeek: rate,
      bmi: bmi(trendKg, p.height_cm),
      plateau: detectPlateau(series, goalType === "lose").plateau,
    },
    goal,
  };

  if (persist && source !== "manual") {
    const { error } = await a.from("nutrition_targets").upsert({
      user_id: userId,
      effective_date: date,
      ...targets,
      source,
      method: { bmr, tdee: result.tdee, calorie, weight: result.weight },
    }, { onConflict: "user_id,effective_date" });
    if (error) console.error("nutrition_targets upsert failed", error.message);
  }
  return result;
}

export interface MemberContext {
  id: string;
  label: string;
  profile: Profile;
  age: number | null;
  targets: TargetsResult;
  yesterday: { kcal: number; protein_g: number; fibre_g: number; entries: number } | null;
  activity: { stepsAvg7: number | null; activeKcalAvg7: number | null; exerciseMin7: number; restingHr: number | null; hrv: number | null };
  sleep: { lastNightMin: number | null; avg7: number | null };
  labs: { code: string; name: string; value: number | null; unit: string | null; flag: string; severity: string; date: string; provenance: string }[];
  conditions: string[];
  medications: string[];
  readings: DatedReading[];
  /** The date the readings are relative to (the plan or chat day). */
  readingsToday: string;
  memories: { kind: string; content: string }[];
  recentDishes: string[];
  /** Only for the person's own chats, never in a shared household plan. */
  fitness?: string | null;
}

/** Fitness setup, today's planned session and the last 7 days of workouts, in one line. */
async function fitnessText(a: Admin, userId: string, date: string): Promise<string | null> {
  const from = addDays(date, -7);
  const monday = addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
  const [fp, plan, logs] = await Promise.all([
    a.from("fitness_profiles").select("goal, experience, days_per_week, session_min, equipment, restrictions").eq("user_id", userId).maybeSingle(),
    a.from("workout_plans").select("plan").eq("user_id", userId).eq("week_start", monday).maybeSingle(),
    a.from("workout_logs").select("performed_on, title, duration_min, rpe, pain, pain_area").eq("user_id", userId).gte("performed_on", from).lte("performed_on", date).order("performed_on", { ascending: false }),
  ]);
  if (!fp.data && !(logs.data ?? []).length) return null;
  const parts: string[] = [];
  if (fp.data) {
    const f = fp.data;
    parts.push(`Fitness: goal ${f.goal.replace("_", " ")}, ${f.experience}, ${f.days_per_week} days a week, ${f.session_min} min sessions, equipment ${f.equipment.join(", ") || "none"}${f.restrictions.length ? `, avoid: ${f.restrictions.join(", ").replace(/_/g, " ")}` : ""}.`);
  }
  const today = (plan.data?.plan?.days ?? []).find((d: { date: string }) => d.date === date) as { title: string; kind: string; items: { name: string }[] } | undefined;
  if (today) parts.push(today.kind === "rest" ? "Today is a planned rest day." : `Today's planned workout: ${today.title} (${today.items.map((i) => i.name).join(", ")}).`);
  const l = logs.data ?? [];
  if (l.length) parts.push(`Workouts logged in the last 7 days: ${l.map((w) => `${w.performed_on} ${w.title} ${w.duration_min} min${w.rpe ? ` effort ${w.rpe}/10` : ""}${w.pain ? ` (pain: ${w.pain_area ?? "unspecified"})` : ""}`).join("; ")}.`);
  return parts.join(" ");
}

export async function memberContext(a: Admin, userId: string, date: string, label: string, opts: { fitness?: boolean } = {}): Promise<MemberContext> {
  const profile = await loadProfile(a, userId);
  const targets = await computeTargets(a, userId, date);
  const yest = addDays(date, -1);
  const from7 = addDays(date, -7);
  const [intake, wear, sleepRows, ex, labs, conds, meds, mems, plans, readings] = await Promise.all([
    dailyIntake(a, userId, yest, yest),
    a.from("wearable_daily").select("date, metric, value").eq("user_id", userId).gte("date", from7).lte("date", yest),
    a.from("sleep_sessions").select("sleep_date, asleep_minutes").eq("user_id", userId).gte("sleep_date", from7).lte("sleep_date", date),
    a.from("exercise_sessions").select("duration_min").eq("user_id", userId).gte("session_date", from7).lte("session_date", yest),
    a.from("lab_results").select("test_code, test_name, value, unit, flag, severity, collected_on, provenance").eq("user_id", userId).or("needs_check.eq.false,verified_at.not.is.null").order("collected_on", { ascending: false }).limit(60),
    a.from("health_conditions").select("name, status").eq("user_id", userId).neq("status", "resolved"),
    a.from("medications").select("name, dose, frequency").eq("user_id", userId).eq("active", true),
    a.from("ai_memories").select("kind, content").eq("user_id", userId).eq("active", true).order("updated_at", { ascending: false }).limit(25),
    a.from("meal_plans").select("content").contains("member_ids", [userId]).gte("plan_date", from7).lt("plan_date", date).eq("status", "ready"),
    homeReadings(a, [userId], date, () => profile.timezone),
  ]);
  const fitness = opts.fitness ? await fitnessText(a, userId, date) : null;
  const avg = (metric: string) => {
    const v = (wear.data ?? []).filter((w) => w.metric === metric).map((w) => Number(w.value));
    return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null;
  };
  const latest = (metric: string) => {
    const v = (wear.data ?? []).filter((w) => w.metric === metric).sort((x, y) => y.date.localeCompare(x.date));
    return v.length ? Number(v[0].value) : null;
  };
  const sleeps = (sleepRows.data ?? []);
  const lastNight = sleeps.filter((s) => s.sleep_date === date || s.sleep_date === yest).reduce((s, x) => s + x.asleep_minutes, 0);
  const y = intake.get(yest);
  // Latest result per test only.
  const seen = new Set<string>();
  const latestLabs = (labs.data ?? []).filter((l) => (seen.has(l.test_code) ? false : (seen.add(l.test_code), true)));
  const dishes = new Set<string>();
  for (const p of plans.data ?? []) for (const m of (p.content?.meals ?? [])) for (const d of (m.dishes ?? [])) dishes.add(d.name);
  return {
    id: userId,
    label,
    profile,
    age: profile.date_of_birth ? ageOn(profile.date_of_birth, date) : null,
    targets,
    yesterday: y ? { kcal: Math.round(y.kcal), protein_g: Math.round(y.protein_g), fibre_g: Math.round(y.fibre_g), entries: y.entries } : null,
    activity: {
      stepsAvg7: avg("steps"),
      activeKcalAvg7: avg("active_kcal"),
      exerciseMin7: (ex.data ?? []).reduce((s, e) => s + e.duration_min, 0),
      restingHr: latest("resting_hr"),
      hrv: latest("hrv_rmssd_ms"),
    },
    sleep: {
      lastNightMin: lastNight || null,
      avg7: sleeps.length ? Math.round(sleeps.reduce((s, x) => s + x.asleep_minutes, 0) / new Set(sleeps.map((s) => s.sleep_date)).size) : null,
    },
    labs: latestLabs.map((l) => ({ code: l.test_code, name: l.test_name, value: l.value == null ? null : Number(l.value), unit: l.unit, flag: l.flag, severity: l.severity, date: l.collected_on, provenance: l.provenance })),
    conditions: (conds.data ?? []).map((c) => `${c.name}${c.status === "suspected" ? " (suspected)" : ""}`),
    medications: (meds.data ?? []).map((m) => [m.name, m.dose, m.frequency].filter(Boolean).join(" ")),
    readings: readings.get(userId) ?? [],
    readingsToday: date,
    memories: mems.data ?? [],
    recentDishes: [...dishes].slice(0, 40),
    fitness,
  };
}

const fmtMin = (m: number | null) => (m == null ? "no data" : `${Math.floor(m / 60)} h ${m % 60} min`);

/** Compact, factual text about one person for AI prompts. Sources are labelled. */
export function contextText(m: MemberContext): string {
  const p = m.profile;
  const t = m.targets;
  const lines = [
    `Person ${m.label}: ${p.display_name || "unnamed"}, ${p.sex ?? "sex not given"}, age ${m.age ?? "?"}, height ${p.height_cm ?? "?"} cm.`,
    `Weight: latest ${t.weight.latestKg} kg, trend ${t.weight.trendKg} kg, rate ${t.weight.ratePerWeek ?? "not enough data"} kg/week, BMI ${t.weight.bmi}${t.weight.plateau ? ", PLATEAU detected" : ""}.`,
    `Goal: ${t.goal ? `${t.goal.goal_type} to ${t.goal.target_weight_kg} kg` : "none set"}.`,
    `Daily targets (calculated): ${t.targets.kcal} kcal, protein ${t.targets.protein_g} g, carbs ~${t.targets.carbs_g} g, fat ~${t.targets.fat_g} g, fibre ${t.targets.fibre_g}+ g, water ${t.targets.water_ml} ml. Never plan below ${t.floor} kcal.`,
    `Diet: ${p.diet_type ?? "not given"}. Allergies: ${p.allergies.join(", ") || "none reported"}. Likes: ${p.likes.join(", ") || "-"}. Dislikes: ${p.dislikes.join(", ") || "-"}.`,
    `Routine: wake ${p.wake_time}, sleep ${p.sleep_time}${p.work_start ? `, work ${p.work_start}-${p.work_end}` : ""}${p.lunch_at_work ? ", lunch is a packed lunchbox" : ""}.`,
    p.life_stage === "pregnant"
      ? "PREGNANT: no calorie deficit; food safety first (eggs, meat and fish fully cooked; no seer/king mackerel or other high-mercury fish; no unripe papaya; at most 2 cups of tea or coffee a day)."
      : p.life_stage === "breastfeeding" ? "BREASTFEEDING: no calorie deficit; regular meals and plenty of fluids; at most 2 cups of tea or coffee a day." : "",
    p.health_focus.length ? `What they want help with most: ${p.health_focus.map((x) => FOCUS_LABELS[x] ?? x).join(", ")}.` : "",
    lifestyleText(p),
    p.cooking_notes ? `Cooking: ${p.cooking_notes}` : "",
    p.budget_notes ? `Budget: ${p.budget_notes}` : "",
    p.cuisine_notes ? `Cuisine: ${p.cuisine_notes}` : "",
    `Yesterday's logged intake: ${m.yesterday ? `${m.yesterday.kcal} kcal, protein ${m.yesterday.protein_g} g, fibre ${m.yesterday.fibre_g} g (${m.yesterday.entries} entries)` : "nothing logged"}.`,
    `Wearable (device estimates, last 7 days): steps avg ${m.activity.stepsAvg7 ?? "no data"} (target ${p.steps_target}), active kcal avg ${m.activity.activeKcalAvg7 ?? "no data"}, exercise ${m.activity.exerciseMin7} min, resting HR ${m.activity.restingHr ?? "no data"}, HRV ${m.activity.hrv ?? "no data"}.`,
    `Sleep: last night ${fmtMin(m.sleep.lastNightMin)}, 7-day average ${fmtMin(m.sleep.avg7)}.`,
    m.fitness ?? "",
    m.labs.length
      ? `Labs (latest each; provenance in brackets): ${m.labs.map((l) => `${l.name} ${l.value ?? "?"} ${l.unit ?? ""} ${l.flag !== "normal" ? `[${l.flag}, ${l.severity}]` : ""} (${l.date}, ${l.provenance})`).join("; ")}.`
      : "Labs: none uploaded.",
    `Conditions: ${m.conditions.join(", ") || "none recorded"}. Medicines (do not change): ${m.medications.join(", ") || "none recorded"}.`,
    readingsText(m.readings, m.readingsToday),
    m.memories.length ? `Remembered preferences: ${m.memories.map((x) => x.content).join(" | ")}` : "",
    m.recentDishes.length ? `Dishes planned in the last 7 days (vary from these): ${m.recentDishes.join(", ")}.` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

/** A prefix for AI notes about weight: no weight-loss advice in pregnancy or while breastfeeding. */
export const LIFE_NOTE = (p: Pick<Profile, "life_stage">): string =>
  p.life_stage === "none" ? "" : `This person is ${p.life_stage}. Do not suggest weight loss, deficits or cutting food; focus on regular meals, protein, fluids and activity their doctor allows.
`;

export const FOCUS_LABELS: Record<string, string> = {
  weight: "weight", blood_sugar: "blood sugar", heart: "heart health", energy: "energy",
  sleep: "sleep", fitness: "fitness", digestion: "digestion", stress: "stress",
};

/** Self-reported lifestyle, as one line of context. Empty when nothing was answered. */
export function lifestyleText(p: Pick<Profile, "work_pattern" | "sleep_quality" | "stress_level" | "smoking" | "alcohol">): string {
  const parts = [
    p.work_pattern ? `work: ${p.work_pattern === "shift" ? "shift work (meal times vary)" : p.work_pattern}` : "",
    p.sleep_quality ? `sleep quality: ${p.sleep_quality}` : "",
    p.stress_level ? `stress: ${p.stress_level}` : "",
    p.smoking ? `smoking: ${p.smoking}` : "",
    p.alcohol ? `alcohol: ${p.alcohol}` : "",
  ].filter(Boolean);
  return parts.length ? `Lifestyle (self-reported): ${parts.join(", ")}.` : "";
}

/** Reference foods (from code) plus custom foods of the given people. */
export async function loadFoods(a: Admin, ownerIds: string[]): Promise<Map<string, OwnFood & { name: string }>> {
  const map = new Map<string, OwnFood & { name: string }>(FOODS.map((f) => [f.key, f]));
  if (ownerIds.length) {
    const { data } = await a.from("foods").select("*").in("owner_id", ownerIds);
    for (const f of data ?? []) {
      map.set(f.key, {
        key: f.key, name: f.name, unit: f.unit, category: f.category,
        protein_g: Number(f.protein_g), carbs_g: Number(f.carbs_g), fat_g: Number(f.fat_g), fibre_g: Number(f.fibre_g),
        grams_per_piece: f.grams_per_piece, cooked_factor: f.cooked_factor, diet: f.diet, allergens: f.allergens,
        barcode: f.barcode, brand: f.brand, recipe: f.recipe,
        sugar_g: f.sugar_g == null ? null : Number(f.sugar_g), salt_g: f.salt_g == null ? null : Number(f.salt_g),
      });
    }
  }
  return map;
}

/** Stable food catalogue text for system prompts (cached). */
export const FOOD_CATALOG = FOODS.map((f) =>
  `${f.key} | ${f.name} | per ${f.unit === "pc" ? "piece" : `100 ${f.unit}`}: ${Math.round(f.kcal)} kcal, P ${f.protein_g}, C ${f.carbs_g}, F ${f.fat_g}, fibre ${f.fibre_g} | ${f.category} | ${f.diet}${f.allergens.length ? ` | allergens: ${f.allergens.join(",")}` : ""}`
).join("\n");

/** Home readings from the last 30 days for these people, dated in each person's time zone. */
export async function homeReadings(a: Admin, ids: string[], today: string, tzOf: (id: string) => string): Promise<Map<string, DatedReading[]>> {
  const out = new Map<string, DatedReading[]>(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const since = new Date(Date.parse(`${addDays(today, -31)}T00:00:00Z`)).toISOString();
  const { data, error } = await a.from("vitals").select("user_id, kind, value, value2, context, measured_at").in("user_id", ids).gte("measured_at", since).order("measured_at");
  if (error) throw error;
  for (const v of data ?? []) {
    out.get(v.user_id)?.push({ kind: v.kind as VitalKind, value: Number(v.value), value2: v.value2 == null ? null : Number(v.value2), context: v.context, date: localDate(new Date(v.measured_at), tzOf(v.user_id)) });
  }
  return out;
}

/** One line of context: averages of recent home readings. Empty when there are none. */
export function readingsText(rows: DatedReading[], today: string): string {
  const parts: string[] = [];
  const bp = homeAverage(rows, "bp", today, 14, 1);
  if (bp) parts.push(`BP avg ${bp.value}/${bp.value2} mmHg (${bp.count})`);
  const fasting = homeAverage(rows, "glucose", today, 30, 1, "fasting");
  if (fasting) parts.push(`fasting glucose avg ${fasting.value} mg/dL (${fasting.count})`);
  const after = homeAverage(rows, "glucose", today, 30, 1, "after_meal");
  if (after) parts.push(`after-meal glucose avg ${after.value} mg/dL (${after.count})`);
  for (const k of ["heart_rate", "spo2", "temperature"] as const) {
    const last = rows.filter((r) => r.kind === k).at(-1);
    if (last && last.date > addDays(today, -7)) parts.push(`latest ${VITAL_META[k].name.toLowerCase()} ${last.value} ${VITAL_META[k].unit} (${last.date})`);
  }
  return parts.length ? `Home readings (self-measured, last 2-4 weeks): ${parts.join("; ")}.` : "";
}

/**
 * Health food rules (core/foodRules.ts) for each of these people, from their recent labs and current
 * conditions. Used to keep ingredient swaps safe for everyone at the table. Only the person themself
 * should be shown why a rule applies.
 */
export async function foodRulesForPeople(a: Admin, ids: string[], today: string): Promise<Map<string, FoodRule[]>> {
  const out = new Map<string, FoodRule[]>(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const [labs, conds, tzs] = await Promise.all([
    a.from("lab_results").select("user_id, test_code, value, flag, collected_on").in("user_id", ids).or("needs_check.eq.false,verified_at.not.is.null")
      .gte("collected_on", addDays(today, -LAB_MAX_AGE_DAYS)).lte("collected_on", today),
    a.from("health_conditions").select("user_id, name, status").in("user_id", ids).neq("status", "resolved"),
    a.from("profiles").select("id, timezone").in("id", ids),
  ]);
  const [readings, foods] = await Promise.all([
    homeReadings(a, ids, today, (id) => tzs.data?.find((p) => p.id === id)?.timezone ?? "Asia/Kolkata"),
    loadFoods(a, ids),
  ]);
  if (labs.error) throw labs.error;
  if (conds.error) throw conds.error;
  for (const id of ids) {
    // Own recipes and packaged foods inherit the rules (core/ownFoods.ts).
    out.set(id, rulesWithOwnFoods(foodRulesFor({
      today,
      labs: (labs.data ?? []).filter((l) => l.user_id === id).map((l) => ({ code: l.test_code, value: l.value == null ? null : Number(l.value), flag: l.flag, date: l.collected_on })),
      conditions: (conds.data ?? []).filter((c) => c.user_id === id).map((c) => c.name),
      vitals: readings.get(id) ?? [],
    }), foods.values()));
  }
  return out;
}
