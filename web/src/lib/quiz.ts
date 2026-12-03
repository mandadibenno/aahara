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
  // Drop bracketed notes first: a comma inside brackets ("Fish (rohu, murrel, seer)") must not cut the name.
  return name.replace(/\s*\(.*?\)\s*/g, " ").split(",")[0].replace(/\s+/g, " ").trim();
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


export interface MatchCard {
  id: string;
  /** Which pair this card belongs to: a food and its value share the same pair key. */
  pair: string;
  kind: "food" | "value";
  text: string;
}

/**
 * One round of "Protein match": `n` foods from the reference table that fit the person's diet, each with
 * a clearly different protein value per 100 g (so the round is fair), shuffled into food and value cards.
 */
export function matchRound(date: string, diet: DietTag = "nonveg", round = 0, n = 4): { cards: MatchCard[]; foods: { key: string; name: string; protein: number }[] } {
  const allowed = DIET_ALLOWS[diet];
  const pool = FOODS.filter((f) => f.unit === "g" && f.kind === "ingredient" && allowed.includes(f.diet) && f.protein_g >= 1 && !/oil|ghee|butter|sugar|salt|spice|masala/i.test(f.name));
  let seed = hash(`match:${date}:${round}`);
  const next = () => (seed = Math.imul(seed ^ (seed >>> 13), 3266489909) >>> 0);
  const picked: typeof pool = [];
  for (let tries = 0; picked.length < n && tries < 600; tries++) {
    const f = pool[next() % pool.length];
    const v = Math.round(f.protein_g);
    // Rounded values at least 3 g and 25% apart, so no two cards could be confused.
    if (picked.some((p) => p.key === f.key || Math.abs(Math.round(p.protein_g) - v) < Math.max(3, 0.25 * Math.max(v, Math.round(p.protein_g))))) continue;
    picked.push(f);
  }
  const foods = picked.map((f) => ({ key: f.key, name: shortName(f.name), protein: Math.round(f.protein_g) }));
  const cards: MatchCard[] = foods.flatMap((f) => [
    { id: `f-${f.key}`, pair: f.key, kind: "food" as const, text: f.name },
    { id: `v-${f.key}`, pair: f.key, kind: "value" as const, text: `${f.protein} g` },
  ]);
  for (let i = cards.length - 1; i > 0; i--) {
    const j = next() % (i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return { cards, foods };
}
