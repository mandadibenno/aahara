import { addDays, weekStart } from "@core/time.ts";

export interface RingInput {
  key: string;
  label: string;
  value: number;
  /** The target. Rings without a real target are left out rather than guessed. */
  max: number | null | undefined;
  color: string;
  unit: string;
  /** Decimal places to show (litres need one). */
  digits?: number;
}

export interface RingState extends RingInput {
  max: number;
  /** 0..1 for drawing; the ring stops at a full circle. */
  progress: number;
  closed: boolean;
}

/** Keeps only rings that have a real target and works out how far along each one is. */
export function ringStates(rings: RingInput[]): RingState[] {
  return rings
    .filter((r): r is RingInput & { max: number } => typeof r.max === "number" && r.max > 0 && Number.isFinite(r.value))
    .map((r) => {
      const ratio = Math.max(0, r.value) / r.max;
      return { ...r, progress: Math.min(1, ratio), closed: ratio >= 1 };
    });
}

/** True only when there is something to close and every ring is closed. */
export function allClosed(rings: RingState[]): boolean {
  return rings.length > 0 && rings.every((r) => r.closed);
}

/** Monday to Sunday of the week containing `today`, each marked if it had activity. */
export function weekStrip(activeDates: Iterable<string>, today: string): { date: string; letter: string; active: boolean; isToday: boolean; future: boolean }[] {
  const set = new Set(activeDates);
  const start = weekStart(today);
  return ["M", "T", "W", "T", "F", "S", "S"].map((letter, i) => {
    const date = addDays(start, i);
    return { date, letter, active: set.has(date), isToday: date === today, future: date > today };
  });
}
