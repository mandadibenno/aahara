// Wellness activities: deterministic rules, no AI and no invented numbers.
// Principles: gentle habits, never punish missed days, no calorie or weight competitions.
import { addDays } from "@core/time.ts";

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

/** Rituals that complete automatically from real data or activities. */
export const RITUALS = ["hydration", "logged_meals", "breathing", "quiz"] as const;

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

/** Consecutive active days ending today, or yesterday if today is not done yet (so a morning never shows a broken streak). */
export function streak(activeDates: Iterable<string>, today: string): number {
  const set = new Set(activeDates);
  let d = set.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (set.has(d)) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

export interface GardenState {
  activeDays: number; // in the last 28 days
  plants: { stage: number; key: number }[]; // stage 1..4
  nextIn: number; // active days until the next plant appears
}

/** The garden only grows: every four active days in the last four weeks grows one plant to full bloom. Missed days never wilt anything. */
export function garden(activeDates: Iterable<string>, today: string): GardenState {
  const since = addDays(today, -27);
  const days = [...new Set(activeDates)].filter((d) => d >= since && d <= today).length;
  const full = Math.floor(days / 4);
  const partial = days % 4;
  const plants = Array.from({ length: Math.min(7, full) }, (_, i) => ({ stage: 4, key: i }));
  if (plants.length < 7) plants.push({ stage: Math.max(1, partial), key: plants.length });
  return { activeDays: days, plants, nextIn: 4 - partial };
}

export interface BadgeDef {
  key: string;
  name: string;
  how: string;
  color: string;
}

export const BADGES: BadgeDef[] = [
  { key: "first_step", name: "First step", how: "Complete your first habit", color: "var(--c-fibre)" },
  { key: "hydrated_3", name: "Well watered", how: "Reach your water goal on 3 days", color: "var(--c-water)" },
  { key: "streak_7", name: "Steady week", how: "Be active 7 days in a row", color: "var(--accent)" },
  { key: "mindful_5", name: "Calm mind", how: "Finish 5 breathing sessions", color: "var(--c-mind)" },
  { key: "curious_5", name: "Curious cook", how: "Play the food quiz on 5 days", color: "var(--c-energy)" },
  { key: "home_chef_5", name: "Home chef", how: "Cook at home on 5 days", color: "var(--accent)" },
  { key: "walker_10", name: "Happy feet", how: "Ten strolls or walks together", color: "var(--c-move)" },
  { key: "together", name: "Better together", how: "Join a couple challenge", color: "var(--c-heart)" },
  { key: "garden_bloom", name: "Full bloom", how: "Be active on 28 days in four weeks", color: "var(--c-protein)" },
];

export interface BadgeInput {
  checkins: { habit: string; checkin_date: string }[];
  mindfulCount: number;
  coupleEntries: number;
  today: string;
}

export function earnedBadges(i: BadgeInput): Set<string> {
  const count = (habits: string[]) => i.checkins.filter((c) => habits.includes(c.habit)).length;
  const days = new Set(i.checkins.map((c) => c.checkin_date));
  const earned = new Set<string>();
  if (i.checkins.length > 0) earned.add("first_step");
  if (count(["hydration"]) >= 3) earned.add("hydrated_3");
  if (streak(days, i.today) >= 7) earned.add("streak_7");
  if (i.mindfulCount >= 5) earned.add("mindful_5");
  if (count(["quiz"]) >= 5) earned.add("curious_5");
  if (count(["home_cooked"]) >= 5) earned.add("home_chef_5");
  if (count(["walk_after_meal"]) + i.coupleEntries >= 10) earned.add("walker_10");
  if (i.coupleEntries > 0) earned.add("together");
  if (garden(days, i.today).activeDays >= 28) earned.add("garden_bloom");
  return earned;
}

// ---------- Couple challenges ----------
export const COUPLE_TEMPLATES = [
  { kind: "walk_together", title: "Walk together", detail: "An evening walk side by side, any length.", target: 5, days: 7, color: "var(--c-move)" },
  { kind: "cook_together", title: "Cook together", detail: "Make a meal from your plan as a team.", target: 3, days: 7, color: "var(--accent)" },
  { kind: "hydration", title: "Hydration buddies", detail: "Both reach your water goal on the same day.", target: 5, days: 7, color: "var(--c-water)" },
  { kind: "screen_free_dinner", title: "Screen-free dinners", detail: "Phones away, talk over dinner.", target: 4, days: 7, color: "var(--c-heart)" },
] as const;

export const CHEERS = [
  { emoji: "💚", message: "Proud of you today" },
  { emoji: "💧", message: "Water break? Let's both have a glass" },
  { emoji: "🚶", message: "Walk with me this evening?" },
  { emoji: "🍲", message: "Let's cook dinner together" },
  { emoji: "🌙", message: "Early night tonight? Sleep well" },
  { emoji: "✨", message: "You're doing great, keep going" },
];

/** Time-of-day context used to order the home screen. */
export type DayPart = "morning" | "midday" | "evening" | "night";
export function dayPart(hour: number): DayPart {
  if (hour >= 5 && hour < 11) return "morning";
  if (hour >= 11 && hour < 17) return "midday";
  if (hour >= 17 && hour < 22) return "evening";
  return "night";
}
