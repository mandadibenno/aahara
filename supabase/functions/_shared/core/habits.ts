// Daily habit rotation, shared by the web app and Alexa ("what are today's habits?").

export interface HabitDef {
  key: string;
  title: string;
  detail: string;
  icon: "salad" | "footprints" | "egg" | "glass" | "utensils" | "chef" | "stretch" | "moon" | "apple" | "sun";
  color: string;
}

/** A pool of small, sustainable habits. Three rotate in each day. */
export const DAILY_HABITS: HabitDef[] = [
  { key: "half_plate_veg", title: "Half-plate vegetables", detail: "Fill half your plate with vegetables at one meal.", icon: "salad", color: "var(--c-fibre)" },
  { key: "walk_after_meal", title: "Ten-minute stroll", detail: "A short, easy walk after lunch or dinner helps blood sugar settle.", icon: "footprints", color: "var(--c-move)" },
  { key: "protein_breakfast", title: "Protein at breakfast", detail: "Add egg, dal, curd, paneer or sprouts to your first meal.", icon: "egg", color: "var(--c-protein)" },
  { key: "water_before_meals", title: "A glass before meals", detail: "Drink a glass of water before lunch and dinner.", icon: "glass", color: "var(--c-water)" },
  { key: "mindful_meal", title: "One screen-free meal", detail: "Eat one meal slowly, without your phone or TV.", icon: "utensils", color: "var(--c-mind)" },
  { key: "home_cooked", title: "Home-cooked meal", detail: "Cook one meal at home today, however simple.", icon: "chef", color: "var(--accent)" },
  { key: "stretch", title: "Five-minute stretch", detail: "Loosen your neck, shoulders and back after desk time.", icon: "stretch", color: "var(--c-sleep)" },
  { key: "wind_down", title: "Gentle wind-down", detail: "Screens off 30 minutes before bed.", icon: "moon", color: "var(--c-sleep)" },
  { key: "fruit_swap", title: "Smart snack swap", detail: "Swap a packaged snack for fruit, roasted chana or makhana.", icon: "apple", color: "var(--c-energy)" },
  { key: "sunlight", title: "Morning light", detail: "Ten minutes of daylight in the morning, ideally outdoors.", icon: "sun", color: "var(--accent)" },
];

export const HABIT_INDEX = new Map(DAILY_HABITS.map((h) => [h.key, h]));

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Three habits for a date, the same for both partners so you can do them together. */
export function habitsForDate(date: string): HabitDef[] {
  const pool = [...DAILY_HABITS];
  const out: HabitDef[] = [];
  let seed = hash(date);
  while (out.length < 3 && pool.length) {
    seed = Math.imul(seed ^ (seed >>> 15), 2246822507) >>> 0;
    out.push(pool.splice(seed % pool.length, 1)[0]);
  }
  return out;
}
