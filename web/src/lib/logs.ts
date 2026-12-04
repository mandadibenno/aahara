// Daily logs: home readings (vitals) and the private journal, shown as one timeline.
import { SOURCE_LABEL } from "@core/wearables.ts";
import type { SourceId } from "@core/wearables.ts";
import { assessReading, cToF, fToC, mgToMmol, mmolToMg, VITAL_META, type Assessment, type VitalKind } from "@core/vitals.ts";

export type JournalKind = "symptom" | "mood" | "digestion" | "cycle" | "note";
export type LogKind = VitalKind | JournalKind;

export interface Vital {
  id: string;
  user_id: string;
  kind: VitalKind;
  measured_at: string;
  value: number;
  value2: number | null;
  context: string | null;
  note: string | null;
  provenance: "self_reported" | "wearable";
  source: string;
  external_id: string | null;
}

export interface JournalEntry {
  id: string;
  user_id: string;
  kind: JournalKind;
  logged_at: string;
  name: string | null;
  severity: number | null;
  mood: number | null;
  stress: number | null;
  energy: number | null;
  stool: number | null;
  flow: string | null;
  tags: string[];
  note: string | null;
  provenance: "self_reported";
  source: string;
}

export type LogEntry =
  | { type: "vital"; at: string; kind: VitalKind; row: Vital }
  | { type: "journal"; at: string; kind: JournalKind; row: JournalEntry };

export const LOG_LABEL: Record<LogKind, string> = {
  bp: "Blood pressure", glucose: "Glucose", heart_rate: "Heart rate", spo2: "Oxygen", temperature: "Temperature",
  symptom: "Symptom", mood: "Mood", digestion: "Digestion", cycle: "Cycle", note: "Note",
};

export const VITAL_KINDS: VitalKind[] = ["bp", "glucose", "heart_rate", "spo2", "temperature"];
export const JOURNAL_KINDS: JournalKind[] = ["symptom", "mood", "digestion", "cycle", "note"];

export const CONTEXT_LABEL: Record<string, string> = {
  fasting: "Fasting", before_meal: "Before a meal", after_meal: "1-2 h after a meal", random: "Any time", bedtime: "Bedtime",
  resting: "Resting", after_exercise: "After exercise",
};
export const SEVERITY_LABEL = ["", "Mild", "Moderate", "Severe"];
export const SCALE_LABEL = ["", "Very low", "Low", "Okay", "Good", "Very good"];
export const STRESS_LABEL = ["", "Calm", "A little", "Some", "High", "Very high"];
export const FLOW_LABEL: Record<string, string> = { none: "No bleeding", spotting: "Spotting", light: "Light", medium: "Medium", heavy: "Heavy" };
/** Bristol stool scale, in plain words. */
export const STOOL_LABEL = ["", "Hard lumps", "Lumpy, sausage-shaped", "Sausage with cracks", "Smooth and soft", "Soft blobs", "Mushy", "Watery"];
export const DIGESTION_TAGS = ["Bloating", "Acidity", "Gas", "Cramps", "Nausea", "Constipation", "Loose motion"];

/** Display units the person can type in; storage stays canonical (mg/dL, °C). */
export type GlucoseUnit = "mg" | "mmol";
export type TempUnit = "c" | "f";
export const toStoredGlucose = (v: number, unit: GlucoseUnit) => (unit === "mmol" ? mmolToMg(v) : v);
export const toStoredTemp = (v: number, unit: TempUnit) => (unit === "f" ? fToC(v) : v);
export const showGlucose = (mg: number, unit: GlucoseUnit) => (unit === "mmol" ? `${mgToMmol(mg)} mmol/L` : `${Math.round(mg)} mg/dL`);
export const showTemp = (c: number, unit: TempUnit) => (unit === "f" ? `${cToF(c)} °F` : `${c} °C`);

/** "128/84 mmHg", "104 mg/dL", "37.2 °C". */
export function vitalText(v: Pick<Vital, "kind" | "value" | "value2">, units: { glucose: GlucoseUnit; temp: TempUnit } = { glucose: "mg", temp: "c" }): string {
  const value = Number(v.value);
  switch (v.kind) {
    case "bp": return `${Math.round(value)}/${Math.round(Number(v.value2))} mmHg`;
    case "glucose": return showGlucose(value, units.glucose);
    case "temperature": return showTemp(value, units.temp);
    default: return `${Math.round(value)} ${VITAL_META[v.kind].unit}`;
  }
}

export const assess = (v: Vital): Assessment => assessReading({ kind: v.kind, value: Number(v.value), value2: v.value2 == null ? null : Number(v.value2), context: v.context });

/** One line describing a journal entry. */
export function journalText(j: JournalEntry): string {
  switch (j.kind) {
    case "symptom": return `${j.name} · ${SEVERITY_LABEL[j.severity ?? 0] ?? ""}`.trim();
    case "mood": return [`Mood ${SCALE_LABEL[j.mood ?? 0]?.toLowerCase()}`, j.stress ? `stress ${STRESS_LABEL[j.stress].toLowerCase()}` : null, j.energy ? `energy ${SCALE_LABEL[j.energy].toLowerCase()}` : null].filter(Boolean).join(" · ");
    case "digestion": return [j.stool ? `Type ${j.stool}: ${STOOL_LABEL[j.stool].toLowerCase()}` : null, ...j.tags].filter(Boolean).join(" · ");
    case "cycle": return FLOW_LABEL[j.flow ?? ""] ?? "Cycle";
    case "note": return j.note ?? "";
  }
}

/** Where an entry came from, shown on every row. */
export function sourceLabel(e: LogEntry): string {
  if (e.row.provenance === "wearable") return e.row.source && e.row.source !== "app" ? SOURCE_LABEL[e.row.source as SourceId] ?? e.row.source : "Device";
  return "You entered";
}

export function mergeEntries(vitals: Vital[], journal: JournalEntry[]): LogEntry[] {
  return [
    ...vitals.map((row): LogEntry => ({ type: "vital", at: row.measured_at, kind: row.kind, row })),
    ...journal.map((row): LogEntry => ({ type: "journal", at: row.logged_at, kind: row.kind, row })),
  ].sort((a, b) => b.at.localeCompare(a.at));
}

/** Local calendar date (YYYY-MM-DD) of a timestamp in a time zone. */
export const localDate = (iso: string, tz?: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: tz });

export function groupByDay(entries: LogEntry[], tz?: string): { date: string; entries: LogEntry[] }[] {
  const out: { date: string; entries: LogEntry[] }[] = [];
  for (const e of entries) {
    const date = localDate(e.at, tz);
    const last = out[out.length - 1];
    if (last?.date === date) last.entries.push(e);
    else out.push({ date, entries: [e] });
  }
  return out;
}

const csvCell = (v: unknown) => {
  const s = v == null ? "" : Array.isArray(v) ? v.join("; ") : String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : "") + s.replace(/"/g, '""')}"` : s;
};

/** CSV of the entries, in canonical units, oldest first. Cells that a spreadsheet would run as a formula are neutralised. */
export function toCsv(entries: LogEntry[], tz?: string): string {
  const head = ["date", "time", "type", "value", "value2", "unit", "context", "assessment", "name", "severity", "mood", "stress", "energy", "stool", "flow", "tags", "note", "source"];
  const lines = [head.join(",")];
  for (const e of [...entries].reverse()) {
    const d = new Date(e.at);
    const date = localDate(e.at, tz);
    const time = d.toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" });
    const src = sourceLabel(e);
    if (e.type === "vital") {
      const v = e.row;
      lines.push([date, time, e.kind, Number(v.value), v.value2 == null ? "" : Number(v.value2), VITAL_META[v.kind].unit, v.context, assess(v).label, "", "", "", "", "", "", "", "", v.note, src].map(csvCell).join(","));
    } else {
      const j = e.row;
      lines.push([date, time, e.kind, "", "", "", "", "", j.name, j.severity, j.mood, j.stress, j.energy, j.stool, j.flow, j.tags, j.note, src].map(csvCell).join(","));
    }
  }
  return lines.join("\r\n") + "\r\n";
}

/** "YYYY-MM-DDTHH:MM" for a datetime-local input, in the device's time zone. */
export function toLocalInput(iso: string | Date = new Date()): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Display units chosen on this device (stored locally, not in the account). */
export function savedUnits(): { glucose: GlucoseUnit; temp: TempUnit } {
  const get = (k: string) => (typeof localStorage === "undefined" ? null : localStorage.getItem(k));
  return { glucose: get("ojas.unit.glucose") === "mmol" ? "mmol" : "mg", temp: get("ojas.unit.temp") === "f" ? "f" : "c" };
}
