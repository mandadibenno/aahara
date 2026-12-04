// Smart grocery list and kitchen stock. Everything here is deterministic and shared by the app,
// the server (reminders, assistant) and Alexa, so every surface shows the same numbers.
//
// The list is never stored as a copy of the plan. It is worked out from:
//   - the current ("ready") meal plans, which already hold one portion per family member,
//   - the kitchen stock, used up in meal order from today, and
//   - the person's own choices (ticks, edits, removals, extra items), stored per ingredient.
// So when a meal is changed or regenerated the list follows it, a meal-plan change can never create a
// duplicate row, and items you added yourself are never touched by plan changes.

import type { FoodLike, FoodUnit } from "./nutrition.ts";
import type { DayPlan, MealSlot } from "./planner.ts";

// ---------------------------------------------------------------------------
// Sections (supermarket order)

export type Section = "vegetables" | "fruits" | "dairy" | "protein" | "grains" | "nuts" | "spices" | "essentials" | "other";

export const SECTIONS: { key: Section; label: string }[] = [
  { key: "vegetables", label: "Vegetables" },
  { key: "fruits", label: "Fruits" },
  { key: "dairy", label: "Dairy products" },
  { key: "protein", label: "Eggs, meat and seafood" },
  { key: "grains", label: "Rice, grains and pulses" },
  { key: "nuts", label: "Nuts and seeds" },
  { key: "spices", label: "Spices and seasonings" },
  { key: "essentials", label: "Cooking essentials" },
  { key: "other", label: "Other household items" },
];
export const SECTION_LABEL = Object.fromEntries(SECTIONS.map((s) => [s.key, s.label])) as Record<Section, string>;

const BY_CATEGORY: Record<string, Section> = {
  vegetable: "vegetables", leafy: "vegetables", fruit: "fruits", dairy: "dairy",
  egg: "protein", meat: "protein", fish: "protein",
  grain: "grains", millet: "grains", pulse: "grains", soy: "grains",
  nut_seed: "nuts", condiment: "spices", fat: "essentials", sugar: "essentials", beverage: "essentials",
  dish: "other", snack: "other",
};

// For things typed in by hand that are not in the food table.
const WORDS: [RegExp, Section][] = [
  [/\b(chilli powder|chili powder|turmeric|haldi|jeera|cumin|mustard seeds?|masala|pepper|hing|asafoetida|cardamom|elaichi|clove|cinnamon|salt|coriander (seeds|powder)|dhania powder|fenugreek seeds|methi seeds|tamarind|bay lea(f|ves)|spices?)\b/, "spices"],
  [/\b(oil|ghee|sugar|jaggery|tea|coffee|vinegar|sauce|ketchup|baking|yeast|flour)\b/, "essentials"],
  [/\b(milk|curd|yogh?urt|paneer|cheese|butter|cream|buttermilk)\b/, "dairy"],
  [/\b(eggs?|chicken|mutton|fish|prawns?|meat|keema)\b/, "protein"],
  [/\b(rice|dal|atta|rava|oats|millet|poha|chana|rajma|beans dry|lentils?)\b/, "grains"],
  [/\b(almonds?|cashews?|walnuts?|peanuts?|seeds?|raisins?)\b/, "nuts"],
  [/\b(apples?|bananas?|oranges?|mangoe?s?|grapes|papaya|guava|pomegranate|melon|fruits?)\b/, "fruits"],
  [/\b(onions?|tomato(es)?|potato(es)?|chillies|green chill?i|ginger|garlic|coriander|curry leaves|mint|lemons?|carrots?|beans|spinach|vegetables?|cabbage|brinjal|okra|gourd|cucumber|capsicum)\b/, "vegetables"],
];

export function sectionFor(food: Pick<FoodLike, "category"> | null | undefined, name = ""): Section {
  if (food) return BY_CATEGORY[food.category] ?? "other";
  const s = name.toLowerCase();
  return WORDS.find(([re]) => re.test(s))?.[1] ?? "other";
}

// ---------------------------------------------------------------------------
// Units

export type QtyUnit = "g" | "kg" | "ml" | "l" | "pc";

const fresh = (f: Pick<FoodLike, "category">) => f.category === "vegetable" || f.category === "leafy" || f.category === "fruit";
/** Oils are listed in grams in the food table but bought and measured in millilitres. */
const OIL_DENSITY = 0.92;
const asMl = (f: Pick<FoodLike, "category" | "unit">) => f.unit === "ml" || (f.unit === "g" && f.category === "fat" && f !== null);

/** Converts a quantity the person typed (any unit) into the food's own base unit (g, ml or pieces). Null when it can't. */
export function toBase(qty: number, unit: QtyUnit, food: Pick<FoodLike, "unit" | "category" | "grams_per_piece"> | null): number | null {
  if (!Number.isFinite(qty) || qty < 0) return null;
  const base: FoodUnit = food?.unit ?? (unit === "pc" ? "pc" : unit === "ml" || unit === "l" ? "ml" : "g");
  const grams = unit === "kg" ? qty * 1000 : unit === "g" ? qty : null;
  const ml = unit === "l" ? qty * 1000 : unit === "ml" ? qty : null;
  if (base === "pc") {
    if (unit === "pc") return qty;
    const gpp = food?.grams_per_piece;
    const g = grams ?? ml;
    return gpp && g != null ? g / gpp : null;
  }
  if (unit === "pc") {
    const gpp = food?.grams_per_piece;
    return gpp ? qty * gpp : null;
  }
  if (base === "g") {
    if (grams != null) return grams;
    return ml! * (food?.category === "fat" ? OIL_DENSITY : 1);
  }
  // base ml
  return ml ?? grams!;
}

/** "450 g", "1.25 kg", "200 ml", "1.5 L", "6 eggs". Quantities are in the food's base unit. */
export function formatQty(qty: number, food: Pick<FoodLike, "unit" | "category" | "key"> | null, unit?: FoodUnit): string {
  const u = food?.unit ?? unit ?? "g";
  if (u === "pc") {
    const n = Math.round(qty * 10) / 10;
    return `${n} ${food?.key === "egg" || food?.key === "egg_white" ? (n === 1 ? "egg" : "eggs") : n === 1 ? "pc" : "pcs"}`;
  }
  const ml = food ? asMl(food) : u === "ml";
  const v = ml && u === "g" ? qty / OIL_DENSITY : qty;
  const trim = (n: number) => String(Math.round(n * 100) / 100);
  if (v >= 1000) return `${trim(v / 1000)} ${ml ? "L" : "kg"}`;
  return `${Math.round(v)} ${ml ? "ml" : "g"}`;
}

/** Rounds a quantity up to something you can actually buy (+10% on fresh produce for trimming). Base units in, base units out. */
export function shopRound(qty: number, food: Pick<FoodLike, "unit" | "category">): number {
  if (qty <= 0) return 0;
  const q = qty * (fresh(food) ? 1.1 : 1);
  if (food.unit === "pc") return Math.ceil(q - 1e-9);
  if (asMl(food)) {
    const ml = food.unit === "g" ? q / OIL_DENSITY : q;
    const r = ml >= 1000 ? Math.ceil(ml / 250) * 250 : Math.max(50, Math.ceil(ml / 50) * 50);
    return food.unit === "g" ? r * OIL_DENSITY : r;
  }
  return q >= 1000 ? Math.ceil(q / 250) * 250 : Math.max(50, Math.ceil(q / 50) * 50);
}

// ---------------------------------------------------------------------------
// Ready-made and home-made items: what to actually buy for them

/**
 * Some plan items are made at home from raw ingredients (a phulka is atta, a cup of tea is milk and sugar).
 * These standard home recipes turn them into things you can buy. They are estimates and are shown as such.
 * Per 1 unit of the item (1 piece, or 1 g / 1 ml).
 */
export const SHOP_AS: Record<string, { food_key: string; per: number }[]> = {
  rice_cooked: [{ food_key: "rice_raw", per: 1 / 3 }],
  idli: [{ food_key: "idli_rice", per: 10 }, { food_key: "urad_dal", per: 5 }],
  dosa: [{ food_key: "idli_rice", per: 14 }, { food_key: "urad_dal", per: 5 }],
  phulka: [{ food_key: "atta", per: 25 }],
  chapati_oil: [{ food_key: "atta", per: 30 }, { food_key: "oil", per: 2.3 }],
  jowar_roti: [{ food_key: "jowar", per: 35 }],
  ragi_mudde: [{ food_key: "ragi", per: 50 }],
  tea_milk_sugar: [{ food_key: "milk_toned", per: 75 }, { food_key: "sugar", per: 5 }],
  tea_milk_half_sugar: [{ food_key: "milk_toned", per: 75 }, { food_key: "sugar", per: 2.5 }],
  coffee_milk_sugar: [{ food_key: "milk_toned", per: 100 }, { food_key: "sugar", per: 5 }],
  irani_chai: [{ food_key: "milk_full", per: 100 }, { food_key: "sugar", per: 10 }],
};

/** The buyable ingredients behind one plan ingredient, with whether the amount is a recipe estimate. */
export function shopParts(foodKey: string, amount: number): { food_key: string; amount: number; estimated: boolean }[] {
  const parts = SHOP_AS[foodKey];
  if (!parts) return [{ food_key: foodKey, amount, estimated: false }];
  return parts.map((p) => ({ food_key: p.food_key, amount: amount * p.per, estimated: true }));
}

// ---------------------------------------------------------------------------
// The list

export interface PlannedDay {
  date: string;
  plan: DayPlan;
  /** Meals whose ingredients you already confirmed as used (they no longer hold stock back). */
  usedSlots?: Iterable<MealSlot>;
}

export interface PantryEntry {
  food_key: string | null;
  name: string;
  /** In the food's base unit. Null means "we have it" without counting: it covers every need. */
  quantity: number | null;
  expires_on?: string | null;
  price_per_unit?: number | null;
}

export type ItemStatus = "open" | "in_cart" | "unavailable" | "removed";

/** A choice the person made about one ingredient, or an item they added themselves. */
export interface ItemRow {
  id: string;
  origin: "plan" | "manual";
  food_key: string | null;
  name: string;
  status: ItemStatus;
  /** Manual items: how much (base unit of the food, or of `unit` when there is no food). */
  quantity?: number | null;
  unit?: FoodUnit | null;
  /** Plan items: the buy quantity the person set instead of the suggested one. */
  qty_override?: number | null;
  cart_qty?: number | null;
  /** Manual items: the date the item is wanted for. Null = the next shop. */
  for_date?: string | null;
  /** "Move to next list": hidden until this date. */
  hold_until?: string | null;
  /** Plan items: the choice only applies to meals up to this date, so it doesn't stick forever. */
  applies_through?: string | null;
  section?: Section | null;
}

export interface MealRef { date: string; slot: MealSlot; title: string; dish: string }

export interface GroceryLine {
  key: string; // "f:<food_key>" or "m:<row id>"
  food_key: string | null;
  name: string;
  section: Section;
  unit: FoodUnit;
  /** Needed by the planned meals in the range (base unit). 0 for things you added. */
  needed: number;
  /** Covered by kitchen stock (base unit). */
  at_home: number;
  /** Still needed after stock (base unit). */
  short: number;
  /** What to buy: shop-rounded, or the quantity you set (base unit). */
  buy: number;
  buy_label: string;
  /** You set or added this quantity yourself (a confirmed number, not a calculated one). */
  by_you: boolean;
  /** Some of the quantity comes from a standard home recipe, so it's approximate. */
  estimated: boolean;
  status: ItemStatus;
  held: boolean;
  meals: MealRef[];
  plan_row_id: string | null;
  manual_row_id: string | null;
  manual_qty: number;
  price_per_unit: number | null;
}

export interface GroceryList {
  from: string;
  to: string;
  /** Lines to shop for, in section order. */
  lines: GroceryLine[];
  /** Ingredients the kitchen already covers. */
  at_home: GroceryLine[];
  /** Moved to the next list or removed. */
  set_aside: GroceryLine[];
  days_planned: string[];
  to_buy: number;
  in_cart: number;
  /** Sum of known prices for the lines to buy, and how many lines had a price. */
  budget: { amount: number; priced: number; of: number } | null;
}

export interface ListInput {
  from: string;
  to: string;
  today: string;
  days: PlannedDay[];
  pantry: PantryEntry[];
  rows: ItemRow[];
  foods: Map<string, FoodLike>;
}

const SLOT_ORDER: MealSlot[] = ["early", "breakfast", "mid_morning", "lunch", "evening", "dinner", "bedtime"];

/** Every ingredient need of the planned meals, in the order they'll be cooked. */
export function mealNeeds(days: PlannedDay[], fromDate: string, toDate: string) {
  const out: { date: string; time: string; slot: MealSlot; title: string; dish: string; food_key: string; amount: number; estimated: boolean }[] = [];
  for (const d of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
    if (d.date < fromDate || d.date > toDate) continue;
    const used = new Set(d.usedSlots ?? []);
    for (const m of d.plan.meals) {
      if (used.has(m.slot)) continue;
      for (const dish of m.dishes) for (const p of dish.portions) for (const i of p.ingredients) {
        if (!(i.amount > 0)) continue;
        for (const part of shopParts(i.food_key, i.amount)) {
          out.push({ date: d.date, time: m.time, slot: m.slot, title: m.title, dish: dish.name, food_key: part.food_key, amount: part.amount, estimated: part.estimated });
        }
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot));
}

const valid = (r: ItemRow, today: string) => !r.applies_through || r.applies_through >= today;

/**
 * The shopping list for meals from `from` to `to`.
 * Stock is used up in meal order starting today, so meals before `from` (today's dinner, say) get first
 * claim on what's at home and the list only asks for the real shortfall.
 */
export function buildList(input: ListInput): GroceryList {
  const { from, to, today, foods } = input;
  const stock = new Map<string, number>();
  const pantryByKey = new Map<string, PantryEntry>();
  for (const p of input.pantry) {
    if (!p.food_key) continue;
    pantryByKey.set(p.food_key, p);
    stock.set(p.food_key, p.quantity == null ? Infinity : Math.max(0, p.quantity));
  }

  const lines = new Map<string, GroceryLine>();
  const blank = (key: string, food_key: string | null, name: string, section: Section, unit: FoodUnit): GroceryLine => ({
    key, food_key, name, section, unit, needed: 0, at_home: 0, short: 0, buy: 0, buy_label: "", by_you: false, estimated: false,
    status: "open", held: false, meals: [], plan_row_id: null, manual_row_id: null, manual_qty: 0,
    price_per_unit: food_key ? pantryByKey.get(food_key)?.price_per_unit ?? null : null,
  });

  for (const n of mealNeeds(input.days, today, to)) {
    const have = stock.get(n.food_key) ?? 0;
    const covered = Math.min(have, n.amount);
    if (have !== Infinity) stock.set(n.food_key, have - covered);
    if (n.date < from) continue; // earlier meals only use up stock
    const f = foods.get(n.food_key);
    const key = `f:${n.food_key}`;
    const line = lines.get(key) ?? blank(key, n.food_key, f?.name ?? n.food_key, sectionFor(f, n.food_key), f?.unit ?? "g");
    line.needed += n.amount;
    line.at_home += covered;
    line.short += n.amount - covered;
    line.estimated ||= n.estimated;
    if (!line.meals.some((m) => m.date === n.date && m.slot === n.slot && m.dish === n.dish)) line.meals.push({ date: n.date, slot: n.slot, title: n.title, dish: n.dish });
    lines.set(key, line);
  }

  // Your choices about planned ingredients.
  for (const r of input.rows) {
    if (r.origin !== "plan" || !r.food_key || !valid(r, today)) continue;
    const line = lines.get(`f:${r.food_key}`);
    if (!line) continue;
    line.plan_row_id = r.id;
    line.status = r.status;
    line.held = !!r.hold_until && r.hold_until > today;
    if (r.qty_override != null) { line.buy = r.qty_override; line.by_you = true; }
  }

  // Things you added yourself. One with a food that's also planned joins that line instead of repeating it.
  for (const r of input.rows) {
    if (r.origin !== "manual") continue;
    if (r.for_date && (r.for_date < today || r.for_date > to)) continue;
    const f = r.food_key ? foods.get(r.food_key) : undefined;
    const planned = r.food_key ? lines.get(`f:${r.food_key}`) : undefined;
    const qty = r.quantity ?? 0;
    if (planned) {
      planned.manual_row_id = r.id;
      planned.manual_qty = qty;
      if (r.status !== "open" && planned.status === "open") planned.status = r.status;
      continue;
    }
    const line = blank(`m:${r.id}`, r.food_key, f?.name ?? r.name, r.section ?? sectionFor(f, r.name), f?.unit ?? r.unit ?? "pc");
    line.manual_row_id = r.id;
    line.manual_qty = qty;
    line.status = r.status;
    line.held = !!r.hold_until && r.hold_until > today;
    line.by_you = true;
    lines.set(line.key, line);
  }

  const shop: GroceryLine[] = [], home: GroceryLine[] = [], aside: GroceryLine[] = [];
  for (const line of lines.values()) {
    const f = line.food_key ? foods.get(line.food_key) : undefined;
    const planLine = line.key.startsWith("f:");
    if (!planLine) line.buy = line.manual_qty; // 0 = "some", no number given
    else if (!line.by_you) {
      // No quantity set by you: the shortfall rounded to shop sizes, plus anything you added on top.
      line.buy = (line.short > 1e-6 ? (f ? shopRound(line.short, f) : Math.ceil(line.short)) : 0) + line.manual_qty;
    }
    line.buy_label = line.buy > 0 ? formatQty(line.buy, f ?? null, line.unit) : "";
    if (line.status === "removed" || line.held) aside.push(line);
    else if (line.key.startsWith("f:") && line.short <= 1e-6 && line.manual_qty === 0 && line.status !== "in_cart") home.push(line);
    else shop.push(line);
  }

  const order = (a: GroceryLine, b: GroceryLine) =>
    SECTIONS.findIndex((s) => s.key === a.section) - SECTIONS.findIndex((s) => s.key === b.section) || a.name.localeCompare(b.name);
  shop.sort(order); home.sort(order); aside.sort(order);

  const priced = shop.filter((l) => l.price_per_unit != null && l.buy > 0 && l.status !== "unavailable");
  const budget = shop.length
    ? { amount: Math.round(priced.reduce((s, l) => s + priceFor(l.buy, l.price_per_unit!, l.unit), 0)), priced: priced.length, of: shop.filter((l) => l.status !== "unavailable").length }
    : null;

  return {
    from, to, lines: shop, at_home: home, set_aside: aside,
    days_planned: [...new Set(input.days.filter((d) => d.date >= from && d.date <= to).map((d) => d.date))].sort(),
    to_buy: shop.filter((l) => l.status !== "in_cart").length,
    in_cart: shop.filter((l) => l.status === "in_cart").length,
    budget: budget && budget.priced > 0 ? budget : null,
  };
}

/** Prices are kept per kg, per litre or per piece. */
export function priceFor(qtyBase: number, pricePerUnit: number, unit: FoodUnit): number {
  return unit === "pc" ? qtyBase * pricePerUnit : (qtyBase / 1000) * pricePerUnit;
}

// ---------------------------------------------------------------------------
// Kitchen stock changes (always confirmed by the person first)

export interface StockChange { food_key: string; delta: number }

/** Ingredients one meal uses (all portions, in buyable form), to take off the kitchen stock after cooking. */
export function mealUsage(plan: DayPlan, slot: MealSlot): StockChange[] {
  const acc = new Map<string, number>();
  for (const m of plan.meals) {
    if (m.slot !== slot) continue;
    for (const d of m.dishes) for (const p of d.portions) for (const i of p.ingredients) {
      for (const part of shopParts(i.food_key, i.amount)) acc.set(part.food_key, (acc.get(part.food_key) ?? 0) + part.amount);
    }
  }
  return [...acc.entries()].map(([food_key, amount]) => ({ food_key, delta: -Math.round(amount * 10) / 10 }));
}

/** New stock after a change. "Have it, uncounted" (null) stays null; counts never go below zero. */
export function applyStock(current: number | null | undefined, delta: number): number | null {
  if (current === null) return null;
  return Math.max(0, Math.round(((current ?? 0) + delta) * 10) / 10);
}

/** Days until a best-before date (negative once past). */
export function daysLeft(expires: string | null | undefined, today: string): number | null {
  if (!expires) return null;
  return Math.round((Date.parse(`${expires}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

// ---------------------------------------------------------------------------
// Understanding food names and simple commands (no AI needed)

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const singular = (w: string) => w.replace(/(oes|ies|es|s)$/, (m) => (m === "ies" ? "y" : m === "oes" ? "o" : m === "es" ? "e" : ""));

/** Finds the food someone means ("eggs", "rice", "toor dal"). Prefers ingredients over dishes. */
export function resolveFood<F extends FoodLike & { aliases?: string[]; kind?: string }>(text: string, foods: Iterable<F>): F | null {
  const q = norm(text);
  if (!q) return null;
  const qs = q.split(" ").map(singular).join(" ");
  let best: F | null = null, bestScore = 0;
  for (const f of foods) {
    const names = [f.key.replace(/_/g, " "), f.name.split(/[,(]/)[0], ...(f.aliases ?? [])].map(norm);
    const words = norm(f.name).split(" ").map(singular);
    let score = 0;
    if (names.some((n) => n === q || n === qs || n.split(" ").map(singular).join(" ") === qs)) score = 100;
    else if (names.some((n) => n.startsWith(`${qs} `) || n.startsWith(`${q} `))) score = 60;
    else if (qs.split(" ").every((w) => words.includes(w))) score = 40;
    if (!score) continue;
    // A dish only matches by its own name: "coriander" must not become "Mint-coriander chutney".
    if (f.kind === "dish" && score < 60) continue;
    if (f.kind === "dish") score -= 15;
    score -= Math.min(10, f.name.length / 10);
    if (score > bestScore) { best = f; bestScore = score; }
  }
  return best;
}

export interface SpokenItem { name: string; qty: number | null; unit: QtyUnit | null }
export type GroceryCommand = { kind: "add"; items: SpokenItem[] } | { kind: "have"; items: SpokenItem[] };

const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, dozen: 12, half: 0.5 };
const UNIT: Record<string, QtyUnit> = {
  g: "g", gm: "g", gms: "g", gram: "g", grams: "g", kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg",
  ml: "ml", millilitre: "ml", millilitres: "ml", milliliter: "ml", milliliters: "ml", l: "l", litre: "l", litres: "l", liter: "l", liters: "l",
  pc: "pc", pcs: "pc", piece: "pc", pieces: "pc", packet: "pc", packets: "pc", pack: "pc", packs: "pc", bunch: "pc", bunches: "pc",
};

function spoken(part: string): SpokenItem | null {
  const words = norm(part).split(" ").filter(Boolean);
  let qty: number | null = null, unit: QtyUnit | null = null;
  if (words[0] && (/^\d+(\.\d+)?$/.test(words[0]) || NUM[words[0]] != null)) {
    qty = /^\d/.test(words[0]) ? Number(words[0]) : NUM[words[0]];
    words.shift();
    if (words[0] === "dozen") { qty = (qty ?? 1) * 12; words.shift(); }
  }
  if (words[0] && UNIT[words[0]]) { unit = UNIT[words[0]]; words.shift(); }
  if (words[0] === "of") words.shift();
  // Written lists often put the amount last: "eggs 12", "onions 2 kg".
  if (qty == null && words.length > 1) {
    const n = words.length;
    if (UNIT[words[n - 1]] && /^\d+(\.\d+)?$/.test(words[n - 2] ?? "") && n > 2) { unit = UNIT[words[n - 1]]; qty = Number(words[n - 2]); words.splice(n - 2, 2); }
    else if (/^\d+(\.\d+)?$/.test(words[n - 1])) { qty = Number(words[n - 1]); words.pop(); }
  }
  const name = words.filter((w) => !["some", "more", "the", "my", "our", "also"].includes(w)).join(" ").trim();
  if (!name || name.length > 40) return null;
  return { name, qty, unit: qty != null && !unit ? "pc" : unit };
}

/** "2 kg rice, a dozen eggs and coriander" → items with optional quantities. */
export function splitItems(s: string): SpokenItem[] {
  return s.split(/,|\band\b|&|\bplus\b/).map((p) => spoken(p)).filter((x): x is SpokenItem => !!x);
}

/** "Add eggs to my grocery list", "I already have rice and eggs at home". Null when it's something else. */
export function parseGroceryCommand(text: string): GroceryCommand | null {
  if (text.length > 240) return null;
  // "I already have rice and eggs at home. Update my shopping list." – each sentence is tried on its own.
  const sentences = text.split(/[.!?\n]+/).map((x) => x.trim()).filter(Boolean);
  if (sentences.length > 1) {
    const found = sentences.map(parseOne).filter((c): c is GroceryCommand => !!c);
    return found.length === 1 ? found[0] : null;
  }
  return parseOne(text);
}

function parseOne(text: string): GroceryCommand | null {
  const s = ` ${text.toLowerCase().replace(/[’']/g, "'").replace(/[.!?]+/g, " ").replace(/\s+/g, " ").trim()} `;
  if (s.length > 200) return null;
  let m = s.match(/^ (?:please |can you |could you |ojas,? )?(?:add|put|include) (.+?) (?:to|on|in|into) (?:my |our |the )?(?:grocery|groceries|shopping) ?(?:list)? $/);
  if (m) { const items = splitItems(m[1]); return items.length ? { kind: "add", items } : null; }
  m = s.match(/^ (?:i|we) (?:already |still )?(?:have|got|bought) (.+?)(?: (?:at|in the) (?:home|house|kitchen|fridge))?(?: already)? $/) ??
    s.match(/^ (.+?) (?:is|are) (?:already )?(?:available )?(?:at|in the) (?:home|kitchen) $/) ??
    s.match(/^ (?:mark|set) (.+?) as (?:available|in stock|at home) $/);
  if (m) {
    if (/\b(question|doubt|headache|fever|pain|time|plan)\b/.test(m[1])) return null;
    const items = splitItems(m[1]);
    return items.length ? { kind: "have", items } : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Swapping an ingredient (unavailable, or "replace paneer with tofu")

const gramsOf = (f: FoodLike, amount: number) => (f.unit === "pc" ? amount * (f.grams_per_piece ?? 50) : amount);

/**
 * How much of `to` replaces `amount` of `from`: protein-for-protein when both are protein foods,
 * otherwise energy-for-energy, kept within half to double the original weight.
 */
export function substituteAmount(from: FoodLike, to: FoodLike, amount: number): number {
  const g = gramsOf(from, amount);
  const proteinFoods = from.protein_g >= 8 && to.protein_g >= 8;
  const kcal = (f: FoodLike) => f.protein_g * 4 + f.carbs_g * 4 + f.fat_g * 9;
  let toG = proteinFoods ? (g * from.protein_g) / to.protein_g : kcal(to) > 0 ? (g * kcal(from)) / kcal(to) : g;
  toG = Math.min(g * 2, Math.max(g * 0.5, toG));
  if (to.unit === "pc") return Math.max(1, Math.round(toG / (to.grams_per_piece ?? 50)));
  return Math.round(toG / 5) * 5 || 5;
}

/** Swaps one ingredient for another in a day's plan (every dish and portion). Returns a new plan and how many places changed. */
export function replaceInPlan(plan: DayPlan, fromKey: string, to: FoodLike, from: FoodLike): { plan: DayPlan; changed: number } {
  const next: DayPlan = structuredClone(plan);
  let changed = 0;
  for (const m of next.meals) for (const d of m.dishes) {
    let touched = false;
    for (const p of d.portions) {
      const merged = new Map<string, number>();
      for (const i of p.ingredients) {
        const key = i.food_key === fromKey ? to.key : i.food_key;
        const amount = i.food_key === fromKey ? substituteAmount(from, to, i.amount) : i.amount;
        if (i.food_key === fromKey) { changed++; touched = true; }
        merged.set(key, (merged.get(key) ?? 0) + amount);
      }
      p.ingredients = [...merged.entries()].map(([food_key, amount]) => ({ food_key, amount }));
    }
    if (touched) {
      const note = `${from.name.split(/[,(]/)[0].trim()} swapped for ${to.name.split(/[,(]/)[0].trim()}.`;
      d.notes = d.notes ? `${d.notes} ${note}` : note;
    }
  }
  return { plan: next, changed };
}

type Role = "protein" | "veg" | "fruit" | "grain" | "nut" | "fat" | "dairy" | "other";
function role(f: FoodLike): Role {
  if (["meat", "fish", "egg", "soy"].includes(f.category)) return "protein";
  if (f.category === "dairy") return f.protein_g >= 8 ? "protein" : "dairy";
  if (f.category === "pulse") return "protein";
  if (f.category === "vegetable" || f.category === "leafy") return "veg";
  if (f.category === "fruit") return "fruit";
  if (f.category === "grain" || f.category === "millet") return "grain";
  if (f.category === "nut_seed") return "nut";
  if (f.category === "fat") return "fat";
  return "other";
}

const DIET_RANK = { vegan: 0, veg: 1, egg: 2, nonveg: 3 } as const;
type Diet = keyof typeof DIET_RANK;

/**
 * Safe stand-ins for an ingredient: same kitchen role, allowed by everyone's diet and free of everyone's
 * allergens, ranked by how close their nutrition is. The AI may then pick and explain among these; it never
 * adds a food outside this list.
 */
export function alternativeCandidates<F extends FoodLike & { kind?: string; diet?: Diet; allergens?: string[] }>(
  from: F, foods: Iterable<F>, opts: { diets: (Diet | null | undefined)[]; allergies: string[]; exclude?: string[]; limit?: number },
): F[] {
  const maxDiet = Math.min(...opts.diets.map((d) => DIET_RANK[d ?? "nonveg"]));
  const allergy = opts.allergies.map((a) => a.toLowerCase().trim()).filter(Boolean);
  const exclude = new Set([from.key, ...(opts.exclude ?? [])]);
  const r = role(from);
  const dist = (f: F) => {
    const per = (x: F) => [x.protein_g, x.carbs_g, x.fat_g, x.fibre_g];
    const a = per(from), b = per(f);
    return a.reduce((s, v, i) => s + Math.abs(v - b[i]) / (Math.max(v, b[i]) + 5), 0);
  };
  return [...foods]
    .filter((f) => !exclude.has(f.key) && (f.kind ?? "ingredient") === "ingredient" && !SHOP_AS[f.key] && role(f) === r)
    .filter((f) => DIET_RANK[(f.diet ?? "vegan") as Diet] <= maxDiet)
    .filter((f) => !(f.allergens ?? []).some((al) => allergy.some((x) => x.includes(al) || al.includes(x))) &&
      !allergy.some((x) => norm(f.name).includes(x)))
    .sort((x, y) => dist(x) - dist(y))
    .slice(0, opts.limit ?? 6);
}

// ---------------------------------------------------------------------------
// The evening shopping reminder

/** What the evening reminder says, from tomorrow's list. Nothing is sent when there is nothing to buy. */
export function eveningReminder(l: GroceryList): { send: true; title: string; body: string; url: string } | { send: false; reason: string } {
  if (!l.days_planned.length && !l.lines.length) return { send: false, reason: "No meal plan for tomorrow yet" };
  const need = l.lines.filter((x) => x.status !== "in_cart").length;
  if (!need) return { send: false, reason: "Everything for tomorrow is already at home" };
  const bought = l.in_cart ? ` ${l.in_cart} already in your cart.` : "";
  return {
    send: true,
    title: "Your grocery list for tomorrow is ready",
    body: `You need to purchase ${need} ingredient${need === 1 ? "" : "s"} for your planned meals.${bought}`,
    url: "/food/grocery?when=tomorrow",
  };
}
