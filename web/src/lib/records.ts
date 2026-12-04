// Pure helpers for the records screens: results per test, home-reading averages, symptom counts,
// and splitting a cited answer into text and citation parts. Nothing here uses AI.
import { compareLatest, testLabel } from "@core/records.ts";
import type { Comparison } from "@core/records.ts";
import { usableLab } from "./health.ts";
import type { LabResult } from "./types.ts";
import type { JournalEntry, Vital } from "./logs.ts";

/** One key per test: its code, or its printed name for tests without a code. */
export const labKey = (l: Pick<LabResult, "test_code" | "test_name">) => (l.test_code !== "other" ? l.test_code : `other:${l.test_name.trim().toLowerCase()}`);

export interface TestSummary {
  key: string;
  label: string;
  latest: LabResult;
  /** Numeric results, oldest first, one per date. */
  history: LabResult[];
  cmp: Comparison | null;
  /** True when results were recorded in more than one unit, so changes can't be compared. */
  mixedUnits: boolean;
}

/** Usable results for one test key, oldest first, one per date. */
export function historyFor(labs: LabResult[], key: string): LabResult[] {
  const byDate = new Map<string, LabResult>();
  for (const l of [...labs].filter(usableLab).sort((a, b) => a.collected_on.localeCompare(b.collected_on))) {
    if (labKey(l) === key) byDate.set(l.collected_on, l);
  }
  return [...byDate.values()];
}

const unitOf = (u: string | null) => (u ?? "").toLowerCase().replace(/\s+/g, "");

/** Latest result per test with the change since the one before, newest tests first. */
export function resultsByTest(labs: LabResult[]): TestSummary[] {
  const keys = new Set(labs.filter(usableLab).map(labKey));
  const out: TestSummary[] = [];
  for (const key of keys) {
    const all = historyFor(labs, key);
    const latest = all[all.length - 1];
    if (!latest) continue;
    const numeric = all.filter((l) => l.value != null);
    const mixedUnits = new Set(numeric.map((l) => unitOf(l.unit))).size > 1;
    out.push({ key, label: testLabel(latest.test_code, latest.test_name), latest, history: numeric, cmp: mixedUnits ? null : compareLatest(numeric), mixedUnits });
  }
  return out.sort((a, b) => b.latest.collected_on.localeCompare(a.latest.collected_on) || a.label.localeCompare(b.label));
}

export interface VitalAverage { kind: Vital["kind"]; context: string | null; count: number; avg: number; avg2: number | null; from: string; to: string }

/** Average of each kind of home reading, for readings already limited to a window. Glucose is
 *  averaged per context, since fasting and after-meal readings mean different things. */
export function vitalAverages(vitals: Vital[]): VitalAverage[] {
  const by = new Map<string, Vital[]>();
  for (const v of vitals) {
    const k = v.kind === "glucose" ? `glucose:${v.context ?? "random"}` : v.kind;
    by.set(k, [...(by.get(k) ?? []), v]);
  }
  return [...by.entries()].map(([k, list]) => {
    const kind = list[0].kind;
    const context = kind === "glucose" ? k.slice(8) : null;
    const twos = list.filter((v) => v.value2 != null);
    const mean = (xs: number[]) => Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10;
    const dates = list.map((v) => v.measured_at.slice(0, 10)).sort();
    return { kind, context, count: list.length, avg: mean(list.map((v) => Number(v.value))), avg2: twos.length ? mean(twos.map((v) => Number(v.value2))) : null, from: dates[0], to: dates[dates.length - 1] };
  });
}

/** Symptoms by name: how many times, and the worst severity recorded. Most frequent first. */
export function symptomCounts(entries: JournalEntry[]): { name: string; count: number; worst: number | null; last: string }[] {
  const by = new Map<string, { name: string; count: number; worst: number | null; last: string }>();
  for (const e of entries) {
    if (e.kind !== "symptom" || !e.name) continue;
    const k = e.name.trim().toLowerCase();
    const cur = by.get(k) ?? { name: e.name.trim(), count: 0, worst: null, last: e.logged_at };
    cur.count++;
    if (e.severity != null) cur.worst = Math.max(cur.worst ?? 0, e.severity);
    if (e.logged_at > cur.last) cur.last = e.logged_at;
    by.set(k, cur);
  }
  return [...by.values()].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last));
}

/** "Sugar improved [1] and is now 6.4 [2]." → text and citation parts. */
export function citedParts(text: string): ({ text: string } | { cite: number })[] {
  const parts: ({ text: string } | { cite: number })[] = [];
  let last = 0;
  for (const m of text.matchAll(/\[(\d+)\]/g)) {
    if (m.index! > last) parts.push({ text: text.slice(last, m.index) });
    parts.push({ cite: Number(m[1]) });
    last = m.index! + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
