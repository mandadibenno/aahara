// Food quiz, generated from the reference food table (kept apart so the table only loads with the Wellness screen).
import type { DietTag } from "@core/nutrition.ts";
import { FOODS } from "@core/foods-data.ts";
import { hash } from "./wellness.ts";

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: { key: string; name: string; value: number }[];
  answer: string;
  nutrient: "protein_g" | "fibre_g";
  explain: string;
}

const NUTRIENT_LABEL = { protein_g: "protein", fibre_g: "fibre" } as const;
const DIET_ALLOWS: Record<DietTag, DietTag[]> = {
  vegan: ["vegan"], veg: ["vegan", "veg"], egg: ["vegan", "veg", "egg"], nonveg: ["vegan", "veg", "egg", "nonveg"],
};

function shortName(name: string): string {
  return name.split(",")[0].replace(/\s*\(.*?\)\s*/g, " ").trim();
}

/** Five "which has more…" questions per day, per 100 g, using only foods that fit the person's diet and only clear differences (≥30%). */
export function quizForDate(date: string, diet: DietTag = "nonveg", n = 5): QuizQuestion[] {
  const allowed = DIET_ALLOWS[diet];
  const pool = FOODS.filter((f) => f.unit === "g" && f.kind === "ingredient" && allowed.includes(f.diet) && !/oil|ghee|butter|sugar|salt|spice|masala/i.test(f.name));
  const out: QuizQuestion[] = [];
  let seed = hash(`quiz:${date}`);
  const next = () => (seed = Math.imul(seed ^ (seed >>> 13), 3266489909) >>> 0);
  for (let tries = 0; out.length < n && tries < 400; tries++) {
    const nutrient = next() % 2 === 0 ? "protein_g" : "fibre_g";
    const a = pool[next() % pool.length];
    const b = pool[next() % pool.length];
    if (a.key === b.key || out.some((q) => q.options.some((o) => o.key === a.key || o.key === b.key))) continue;
    const hi = Math.max(a[nutrient], b[nutrient]);
    const lo = Math.min(a[nutrient], b[nutrient]);
    if (hi < 2 || lo > hi * 0.7) continue;
    const win = a[nutrient] > b[nutrient] ? a : b;
    const label = NUTRIENT_LABEL[nutrient];
    out.push({
      id: `${date}-${out.length}`,
      prompt: `Per 100 g, which has more ${label}?`,
      options: [a, b].map((f) => ({ key: f.key, name: shortName(f.name), value: f[nutrient] })),
      answer: win.key,
      nutrient,
      explain: `${shortName(a.name)}: ${a[nutrient]} g · ${shortName(b.name)}: ${b[nutrient]} g of ${label} per 100 g (IFCT 2017 / USDA, approximate).`,
    });
  }
  return out;
}

