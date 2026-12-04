// Weight trend, rate, plateau detection and roadmap. Daily weight swings of
// 0.5-1.5 kg are mostly water, so everything works on a smoothed trend.

import { addDays, daysBetween } from "./time.ts";

export interface WeightPoint {
  date: string; // local YYYY-MM-DD
  kg: number;
}

export interface TrendPoint extends WeightPoint {
  trend: number;
}

/** Exponentially smoothed trend (alpha per day), gap-aware. One reading per day (latest wins). */
export function trendSeries(points: WeightPoint[], alpha = 0.1): TrendPoint[] {
  const byDay = new Map<string, number>();
  for (const p of [...points].sort((a, b) => a.date.localeCompare(b.date))) byDay.set(p.date, p.kg);
  const days = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const out: TrendPoint[] = [];
  let trend: number | null = null;
  let prev: string | null = null;
  for (const [date, kg] of days) {
    if (trend == null || prev == null) {
      trend = kg;
    } else {
      const gap = Math.max(1, daysBetween(prev, date));
      const a = 1 - Math.pow(1 - alpha, gap);
      trend = trend + a * (kg - trend);
    }
    out.push({ date, kg, trend: Math.round(trend * 100) / 100 });
    prev = date;
  }
  return out;
}

/** Least-squares slope of the trend over the last `windowDays`, in kg/week. Negative = losing. */
export function weeklyRate(series: TrendPoint[], windowDays = 21): number | null {
  if (series.length < 4) return null;
  const end = series[series.length - 1].date;
  const start = addDays(end, -windowDays);
  const pts = series.filter((p) => p.date >= start);
  if (pts.length < 4 || daysBetween(pts[0].date, end) < 7) return null;
  const xs = pts.map((p) => daysBetween(pts[0].date, p.date));
  const ys = pts.map((p) => p.trend);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  if (den === 0) return null;
  return Math.round((num / den) * 7 * 100) / 100;
}

export interface PlateauResult {
  plateau: boolean;
  rateKgPerWeek: number | null;
  message: string;
}

/**
 * A plateau is a trend moving less than 0.1 kg/week over at least 14 days
 * while the goal is weight loss. Short stalls are normal and not flagged.
 */
export function detectPlateau(series: TrendPoint[], goalIsLoss: boolean, windowDays = 14): PlateauResult {
  const rate = weeklyRate(series, windowDays);
  if (!goalIsLoss || rate == null) {
    return { plateau: false, rateKgPerWeek: rate, message: rate == null ? "Not enough weigh-ins yet." : "On track." };
  }
  if (rate > -0.1) {
    return {
      plateau: true,
      rateKgPerWeek: rate,
      message: `Your trend has moved ${rate >= 0 ? "+" : ""}${rate} kg/week over ${windowDays} days.`,
    };
  }
  return { plateau: false, rateKgPerWeek: rate, message: `Losing about ${Math.abs(rate)} kg/week.` };
}

export function bmi(weightKg: number, heightCm: number): number {
  const h = heightCm / 100;
  return Math.round((weightKg / (h * h)) * 10) / 10;
}

export type BmiCategory = "underweight" | "healthy" | "overweight" | "obese";

/** Asian / Indian cut-offs (Misra et al., JAPI 2009): 18.5 / 23 / 25. */
export function bmiCategoryAsian(value: number): BmiCategory {
  if (value < 18.5) return "underweight";
  if (value < 23) return "healthy";
  if (value < 25) return "overweight";
  return "obese";
}

export interface TargetCheck {
  ok: boolean;
  minHealthyKg: number;
  maxHealthyKg: number;
  message: string;
}

/** Rejects targets below a BMI of 18.5 and suggests the healthy range. */
export function checkTargetWeight(heightCm: number, targetKg: number): TargetCheck {
  const h2 = (heightCm / 100) ** 2;
  const min = Math.round(18.5 * h2 * 10) / 10;
  const max = Math.round(22.9 * h2 * 10) / 10;
  if (targetKg < min) {
    return { ok: false, minHealthyKg: min, maxHealthyKg: max, message: `A target below ${min} kg would be underweight for your height. A healthy range is ${min}-${max} kg.` };
  }
  return { ok: true, minHealthyKg: min, maxHealthyKg: max, message: `Healthy range for your height: ${min}-${max} kg.` };
}

export interface Milestone {
  label: string;
  kg: number;
  earliest: string | null;
  likely: string | null;
  reached: boolean;
}

/**
 * Roadmap from the starting weight to the target with 5% and 10% milestones.
 * "earliest" assumes the planned rate holds; "likely" adds 30% for plateaus
 * and the fall in energy needs as weight drops. Uses the observed rate when
 * there is a real trend in the right direction.
 */
export function roadmap(input: {
  startKg: number;
  currentKg: number;
  targetKg: number;
  plannedRateKgPerWeek: number;
  observedRateKgPerWeek?: number | null;
  today: string;
}): Milestone[] {
  const losing = input.targetKg < input.startKg;
  const dir = losing ? -1 : 1;
  const observed = input.observedRateKgPerWeek;
  const rate =
    observed != null && Math.sign(observed) === dir && Math.abs(observed) >= 0.1
      ? Math.min(Math.abs(observed), Math.abs(input.plannedRateKgPerWeek) * 1.5)
      : Math.abs(input.plannedRateKgPerWeek);
  const points: { label: string; kg: number }[] = [];
  if (losing) {
    for (const pct of [5, 10]) {
      const kg = Math.round(input.startKg * (1 - pct / 100) * 10) / 10;
      if (kg > input.targetKg) points.push({ label: `−${pct}%`, kg });
    }
  }
  points.push({ label: "Target", kg: input.targetKg });
  return points.map(({ label, kg }) => {
    const remaining = (input.currentKg - kg) * -dir;
    const reached = remaining <= 0;
    if (reached || rate <= 0) {
      return { label, kg, earliest: reached ? input.today : null, likely: reached ? input.today : null, reached };
    }
    const weeks = remaining / rate;
    return {
      label,
      kg,
      earliest: addDays(input.today, Math.round(weeks * 7)),
      likely: addDays(input.today, Math.round(weeks * 7 * 1.3)),
      reached,
    };
  });
}

/** How far along the journey the trend weight is (0–100), and how much is done and left. */
export function journeyProgress(startKg: number, trendKg: number, targetKg: number): { pct: number; doneKg: number; leftKg: number } {
  const total = Math.abs(targetKg - startKg);
  const dir = targetKg < startKg ? -1 : 1;
  const done = (trendKg - startKg) * dir;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  if (total === 0) return { pct: 100, doneKg: 0, leftKg: 0 };
  return { pct: Math.max(0, Math.min(100, Math.round((done / total) * 100))), doneKg: r1(Math.max(0, done)), leftKg: r1(Math.max(0, total - Math.max(0, done))) };
}

/** The first date the trend weight reached `kg` (at or below when losing, at or above when gaining). */
export function firstReached(series: TrendPoint[], kg: number, losing: boolean): string | null {
  return series.find((p) => (losing ? p.trend <= kg : p.trend >= kg))?.date ?? null;
}
