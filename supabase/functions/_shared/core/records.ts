// Records intelligence without AI: plausibility checks on values read from reports, test
// history and comparison, keyword search over the whole record, and a lifetime timeline.
// Every search hit and timeline event carries the id of the record it came from, so answers
// can cite their sources.

import { LAB_LABELS, normalizeUnit } from "./safety.ts";
import type { LabCode } from "./safety.ts";

// ---------- Checking values read from a report ----------

/** Values a living person can have, in the usual report units. Outside these, it's a misread. */
const PLAUSIBLE: Partial<Record<LabCode, { units: string[]; min: number; max: number }>> = {
  hba1c: { units: ["%"], min: 3, max: 20 },
  fasting_glucose: { units: ["mg/dl"], min: 20, max: 800 },
  pp_glucose: { units: ["mg/dl"], min: 20, max: 900 },
  random_glucose: { units: ["mg/dl"], min: 20, max: 900 },
  total_cholesterol: { units: ["mg/dl"], min: 50, max: 700 },
  ldl: { units: ["mg/dl"], min: 5, max: 500 },
  hdl: { units: ["mg/dl"], min: 5, max: 200 },
  triglycerides: { units: ["mg/dl"], min: 10, max: 5000 },
  tsh: { units: ["uiu/ml", "miu/l", "µiu/ml", "μiu/ml"], min: 0.001, max: 200 },
  hemoglobin: { units: ["g/dl"], min: 2, max: 25 },
  creatinine: { units: ["mg/dl"], min: 0.1, max: 25 },
  egfr: { units: ["ml/min/1.73m2", "ml/min/1.73 m2", "ml/min"], min: 1, max: 200 },
  uric_acid: { units: ["mg/dl"], min: 0.3, max: 25 },
  vitamin_d: { units: ["ng/ml"], min: 1, max: 250 },
  vitamin_b12: { units: ["pg/ml"], min: 30, max: 5000 },
  ferritin: { units: ["ng/ml", "µg/l", "μg/l", "ug/l"], min: 0.5, max: 10000 },
  sodium: { units: ["mmol/l", "meq/l"], min: 95, max: 190 },
  potassium: { units: ["mmol/l", "meq/l"], min: 1, max: 10 },
  alt: { units: ["u/l", "iu/l"], min: 1, max: 10000 },
  ast: { units: ["u/l", "iu/l"], min: 1, max: 10000 },
  platelets: { units: ["10^3/µl", "10^3/ul", "x10^3/ul", "10^9/l", "thou/µl"], min: 1, max: 2000 },
};

export interface LabReading {
  test_code: string;
  test_name: string;
  value: number | null;
  value_text?: string | null;
  unit: string | null;
  ref_low?: number | null;
  ref_high?: number | null;
}

/** Why a value read from a report should be checked against the paper, or null if it looks fine. */
export function checkReason(r: LabReading, aiUnsure?: string | null): string | null {
  if (r.value == null && !r.value_text?.trim()) return "No result was read for this test.";
  if (r.ref_low != null && r.ref_high != null && r.ref_low > r.ref_high) return "The reference range looks reversed.";
  if (r.value != null) {
    const p = PLAUSIBLE[r.test_code as LabCode];
    if (!r.unit?.trim() && p) return "The unit wasn't read.";
    if (p && p.units.includes(normalizeUnit(r.unit)) && (r.value < p.min || r.value > p.max)) {
      return "This value isn't possible for this test. Check the decimal point and the unit.";
    }
    // Ten times outside the report's own range is almost always a misplaced decimal.
    if (r.ref_high != null && r.ref_high > 0 && r.value > r.ref_high * 10) return "Far above the report's range. Check the decimal point.";
  }
  if (aiUnsure?.trim()) return aiUnsure.trim().slice(0, 300);
  return null;
}

// ---------- History and comparison ----------

export interface LabRow extends LabReading {
  id: string;
  document_id: string | null;
  collected_on: string;
  flag: string;
  verified_at?: string | null;
}

/** Display name for a test code, falling back to the name printed on the report. */
export const testLabel = (code: string, printed?: string) => LAB_LABELS[code as LabCode] ?? printed ?? code;

/** Numeric results for one test, oldest first, one per date (the latest-added wins). */
export function testHistory<T extends LabRow>(rows: T[], code: string): T[] {
  const byDate = new Map<string, T>();
  for (const r of rows) if (r.test_code === code && r.value != null) byDate.set(r.collected_on, r);
  return [...byDate.values()].sort((a, b) => a.collected_on.localeCompare(b.collected_on));
}

export interface Comparison {
  latest: number;
  previous: number | null;
  change: number | null; // latest − previous
  changePct: number | null;
  daysApart: number | null;
  direction: "up" | "down" | "same" | null;
}

export function compareLatest(history: { value: number | null; collected_on: string }[]): Comparison | null {
  const h = history.filter((r) => r.value != null);
  if (!h.length) return null;
  const last = h[h.length - 1], prev = h.length > 1 ? h[h.length - 2] : null;
  const latest = Number(last.value);
  if (!prev) return { latest, previous: null, change: null, changePct: null, daysApart: null, direction: null };
  const previous = Number(prev.value);
  const change = Math.round((latest - previous) * 100) / 100;
  return {
    latest, previous, change,
    changePct: previous !== 0 ? Math.round((change / previous) * 1000) / 10 : null,
    daysApart: Math.round((Date.parse(last.collected_on) - Date.parse(prev.collected_on)) / 86_400_000),
    // Within 2% is treated as the same: lab-to-lab variation is at least that.
    direction: Math.abs(change) <= Math.abs(previous) * 0.02 ? "same" : change > 0 ? "up" : "down",
  };
}

// ---------- Search ----------

const TOPICS: [RegExp, string[]][] = [
  [/\b(sugar|glucose|diabet\w*|hba1c|a1c)\b/, ["hba1c", "fasting_glucose", "pp_glucose", "random_glucose", "insulin_fasting"]],
  [/\b(cholesterol|lipid\w*|ldl|hdl|triglyceride\w*|tg|heart)\b/, ["total_cholesterol", "ldl", "hdl", "triglycerides", "vldl", "non_hdl"]],
  [/\b(thyroid|tsh|t3|t4)\b/, ["tsh", "t3", "t4", "free_t3", "free_t4"]],
  [/\b(kidney\w*|renal|creatinine|egfr|urea|bun|uric)\b/, ["creatinine", "egfr", "urea", "bun", "uric_acid", "urine_albumin"]],
  [/\b(liver|lft|alt|ast|sgpt|sgot|bilirubin|ggt|alp)\b/, ["alt", "ast", "alp", "bilirubin_total", "albumin", "ggt"]],
  [/\b(an(a)?emia|ha?emoglobin|hb|iron|ferritin|blood count|cbc)\b/, ["hemoglobin", "hematocrit", "rbc", "wbc", "platelets", "mcv", "ferritin", "iron"]],
  [/\b(vitamin|vit)\s*d\b|\bd3\b/, ["vitamin_d"]],
  [/\b(b12|vitamin b12|cobalamin)\b/, ["vitamin_b12"]],
  [/\b(electrolyte\w*|sodium|potassium|calcium|magnesium)\b/, ["sodium", "potassium", "chloride", "calcium", "magnesium", "phosphorus"]],
  [/\b(hormone\w*|testosterone|prolactin|lh|fsh|pcos)\b/, ["testosterone", "lh", "fsh", "prolactin"]],
  [/\b(inflammation|crp)\b/, ["crp"]],
];
const DOC_TYPES: [RegExp, string][] = [
  [/\bprescription\w*|\bmedicine list\b/, "prescription"],
  [/\b(scan|x-?ray|ultrasound|mri|ct|imaging|echo)\b/, "imaging"],
  [/\bdischarge\b/, "discharge_summary"],
  [/\b(blood test|lab|report)\b/, "lab_report"],
];
const STOP = new Set(["the", "my", "a", "an", "of", "in", "on", "and", "or", "what", "when", "was", "is", "were", "did", "do", "show", "find", "me", "last", "latest", "all", "for", "to", "with", "from", "have", "has", "had", "how", "test", "tests", "result", "results", "report", "reports", "level", "levels", "value", "values", "above", "below", "over", "under", "high", "low", "time", "times", "ever", "year", "years"]);

export interface SearchData {
  labs: LabRow[];
  documents: { id: string; file_name: string; doc_type: string; report_date: string | null; lab_name: string | null; created_at: string }[];
  analyses: { document_id: string; summary: string; findings: { title: string; explanation: string }[] }[];
  conditions: { id: string; name: string; status: string; notes: string | null; created_at: string; source_document_id: string | null }[];
  medications: { id: string; name: string; dose: string | null; frequency: string | null; active: boolean; start_date: string | null; created_at: string; source_document_id: string | null }[];
}

export type SourceKind = "lab" | "document" | "condition" | "medication";
export interface Source {
  id: string; // "lab:<uuid>", "document:<uuid>" ...
  kind: SourceKind;
  date: string | null;
  title: string;
  detail: string;
  document_id: string | null;
  score: number;
}

export interface ParsedQuery {
  codes: string[];
  docType: string | null;
  years: string[];
  words: string[];
  threshold: { op: ">" | "<"; value: number } | null;
}

export function parseQuery(q: string): ParsedQuery {
  const t = q.toLowerCase();
  const codes = [...new Set(TOPICS.filter(([re]) => re.test(t)).flatMap(([, c]) => c))];
  const docType = DOC_TYPES.find(([re]) => re.test(t))?.[1] ?? null;
  const years = [...t.matchAll(/\b(19[5-9]\d|20\d\d)\b/g)].map((m) => m[1]);
  const th = t.match(/\b(above|over|more than|greater than|>|below|under|less than|<)\s*(\d+(?:\.\d+)?)/);
  const words = t.replace(/[^a-z0-9.\s-]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d/.test(w));
  return {
    codes, docType, years, words,
    threshold: th ? { op: /above|over|more|greater|>/.test(th[1]) ? ">" : "<", value: Number(th[2]) } : null,
  };
}

const hasWord = (text: string, words: string[]) => words.filter((w) => text.toLowerCase().includes(w)).length;

/** Records matching a plain-language question, best first. Deterministic; used with or without AI. */
export function searchRecords(q: string, d: SearchData, max = 12): Source[] {
  const p = parseQuery(q);
  const inYears = (date: string | null) => !p.years.length || (date != null && p.years.includes(date.slice(0, 4)));
  const out: Source[] = [];
  const docName = new Map(d.documents.map((x) => [x.id, x.lab_name || x.file_name]));

  for (const l of d.labs) {
    if (!inYears(l.collected_on)) continue;
    let score = p.codes.includes(l.test_code) ? 5 : 0;
    score += 2 * hasWord(`${l.test_name} ${testLabel(l.test_code)}`, p.words);
    if (!score) continue;
    if (p.threshold && l.value != null) {
      const ok = p.threshold.op === ">" ? l.value > p.threshold.value : l.value < p.threshold.value;
      if (!ok) continue;
      score += 2;
    }
    if (l.flag === "high" || l.flag === "low") score += 0.5;
    out.push({
      id: `lab:${l.id}`, kind: "lab", date: l.collected_on, document_id: l.document_id, score,
      title: `${testLabel(l.test_code, l.test_name)}: ${l.value ?? l.value_text ?? "?"}${l.unit ? ` ${l.unit}` : ""}`,
      detail: [l.flag === "high" ? "above range" : l.flag === "low" ? "below range" : l.flag === "normal" ? "in range" : null,
        l.ref_low != null || l.ref_high != null ? `range ${l.ref_low ?? ""}–${l.ref_high ?? ""}` : null,
        l.document_id ? docName.get(l.document_id) : null].filter(Boolean).join(" · "),
    });
  }
  const analysis = new Map(d.analyses.map((a) => [a.document_id, a]));
  for (const doc of d.documents) {
    const date = doc.report_date ?? doc.created_at.slice(0, 10);
    if (!inYears(date)) continue;
    const a = analysis.get(doc.id);
    const text = `${doc.file_name} ${doc.lab_name ?? ""} ${doc.doc_type.replace("_", " ")} ${a?.summary ?? ""} ${(a?.findings ?? []).map((f) => `${f.title} ${f.explanation}`).join(" ")}`;
    let score = hasWord(text, p.words) + (p.docType === doc.doc_type ? 3 : 0);
    if (p.codes.length && d.labs.some((l) => l.document_id === doc.id && p.codes.includes(l.test_code))) score += 1;
    if (!score && !(p.years.length && !p.words.length && !p.codes.length)) continue;
    out.push({ id: `document:${doc.id}`, kind: "document", date, document_id: doc.id, score: score || 1, title: doc.lab_name || doc.file_name, detail: a?.summary.slice(0, 160) ?? doc.doc_type.replace("_", " ") });
  }
  for (const c of d.conditions) {
    const score = 2 * hasWord(`${c.name} ${c.notes ?? ""}`, p.words) + (p.codes.length && TOPICS.some(([re, codes]) => re.test(c.name.toLowerCase()) && codes.some((x) => p.codes.includes(x))) ? 3 : 0);
    if (!score || !inYears(c.created_at.slice(0, 10))) continue;
    out.push({ id: `condition:${c.id}`, kind: "condition", date: c.created_at.slice(0, 10), document_id: c.source_document_id, score, title: c.name, detail: c.status });
  }
  for (const m of d.medications) {
    const score = 2 * hasWord(`${m.name} ${m.dose ?? ""}`, p.words) + (p.docType === "prescription" ? 1 : 0);
    if (!score || !inYears((m.start_date ?? m.created_at).slice(0, 10))) continue;
    out.push({ id: `medication:${m.id}`, kind: "medication", date: m.start_date ?? m.created_at.slice(0, 10), document_id: m.source_document_id, score, title: m.name, detail: [m.dose, m.frequency, m.active ? "taking" : "stopped"].filter(Boolean).join(" · ") });
  }
  return out.sort((a, b) => b.score - a.score || (b.date ?? "").localeCompare(a.date ?? "")).slice(0, max);
}

// ---------- Timeline ----------

export interface TimelineEvent {
  date: string;
  kind: "report" | "result" | "condition" | "condition_resolved" | "medicine_started" | "medicine_stopped";
  title: string;
  detail: string | null;
  source: string; // "document:<id>" etc.
  document_id: string | null;
}

/** A lifetime health timeline, newest first. Results appear only when outside the range. */
export function timeline(d: SearchData & { conditions: (SearchData["conditions"][number] & { updated_at?: string })[]; medications: (SearchData["medications"][number] & { end_date?: string | null })[] }): TimelineEvent[] {
  const ev: TimelineEvent[] = [];
  for (const doc of d.documents) {
    ev.push({ date: doc.report_date ?? doc.created_at.slice(0, 10), kind: "report", title: doc.lab_name || doc.file_name, detail: doc.doc_type.replace("_", " "), source: `document:${doc.id}`, document_id: doc.id });
  }
  for (const l of d.labs) {
    if (l.flag !== "high" && l.flag !== "low") continue;
    ev.push({ date: l.collected_on, kind: "result", title: `${testLabel(l.test_code, l.test_name)} ${l.flag === "high" ? "above" : "below"} range`, detail: `${l.value ?? l.value_text}${l.unit ? ` ${l.unit}` : ""}`, source: `lab:${l.id}`, document_id: l.document_id });
  }
  for (const c of d.conditions) {
    ev.push({ date: c.created_at.slice(0, 10), kind: "condition", title: c.name, detail: c.status === "suspected" ? "suspected" : null, source: `condition:${c.id}`, document_id: c.source_document_id });
    if (c.status === "resolved" && c.updated_at) ev.push({ date: c.updated_at.slice(0, 10), kind: "condition_resolved", title: c.name, detail: "resolved", source: `condition:${c.id}`, document_id: null });
  }
  for (const m of d.medications) {
    ev.push({ date: m.start_date ?? m.created_at.slice(0, 10), kind: "medicine_started", title: m.name, detail: [m.dose, m.frequency].filter(Boolean).join(", ") || null, source: `medication:${m.id}`, document_id: m.source_document_id });
    if (m.end_date) ev.push({ date: m.end_date, kind: "medicine_stopped", title: m.name, detail: null, source: `medication:${m.id}`, document_id: null });
  }
  return ev.sort((a, b) => b.date.localeCompare(a.date));
}
