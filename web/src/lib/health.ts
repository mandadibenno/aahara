// Pure helpers for the Health overview. No AI: everything here is computed from saved records.
import type { LabResult } from "./types.ts";

/** False for a value marked for checking that the person hasn't confirmed or corrected yet. */
export const usableLab = (l: Pick<LabResult, "needs_check" | "verified_at">) => !l.needs_check || !!l.verified_at;

/** The most recent result for each test (by test code, falling back to its name). */
export function latestByTest(labs: LabResult[]): LabResult[] {
  const seen = new Map<string, LabResult>();
  for (const l of labs) {
    const key = (l.test_code || l.test_name).toLowerCase();
    const prev = seen.get(key);
    if (!prev || l.collected_on > prev.collected_on) seen.set(key, l);
  }
  return [...seen.values()];
}

const SEVERITY_ORDER: Record<string, number> = { urgent: 0, see_doctor: 1, watch: 2, info: 3 };

/** Latest results outside the range printed on the report, most important first. */
export function needsALook(labs: LabResult[]): LabResult[] {
  return latestByTest(labs.filter(usableLab))
    .filter((l) => l.flag === "high" || l.flag === "low")
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9) || b.collected_on.localeCompare(a.collected_on));
}

/** Change in kg between the first and last weigh-in inside the window, or null if there aren't two. */
export function weightChange(weights: { measured_at: string; weight_kg: number }[], days: number, now = Date.now()): number | null {
  const from = now - days * 86_400_000;
  const inWindow = weights.filter((w) => Date.parse(w.measured_at) >= from).sort((a, b) => a.measured_at.localeCompare(b.measured_at));
  if (inWindow.length < 2) return null;
  return Math.round((Number(inWindow[inWindow.length - 1].weight_kg) - Number(inWindow[0].weight_kg)) * 10) / 10;
}

/** "120 mg/dL (range 70–100)" in the units printed on the report. */
export function resultText(l: Pick<LabResult, "value" | "value_text" | "unit" | "ref_low" | "ref_high" | "ref_text">): { value: string; range: string | null } {
  const value = l.value != null ? `${l.value}${l.unit ? ` ${l.unit}` : ""}` : (l.value_text ?? "—");
  const range = l.ref_text ?? (l.ref_low != null && l.ref_high != null ? `${l.ref_low}–${l.ref_high}` : l.ref_low != null ? `above ${l.ref_low}` : l.ref_high != null ? `below ${l.ref_high}` : null);
  return { value, range };
}
