// Spoken answers (Alexa, shared speakers) and the plain questions people ask by voice or in the app.
// Shared by Edge Functions (Deno) and the web app. Deterministic: no AI decides what is safe to say.

// ---------- Shared speakers: never say anything sensitive ----------
const SENSITIVE = [
  /\b\d+(\.\d+)?\s?(kg|kilo|kilos|kilograms|lbs?)\b/i, /\bbmi\b/i, /\bweigh(t|s|ed)?\b/i,
  /\b(hba1c|a1c|glucose|sugar level|cholesterol|ldl|hdl|triglyceride|thyroid|tsh|haemoglobin|hemoglobin|vitamin d|b12|creatinine|uric)\b/i,
  /\b(lab|report|test result|diagnos\w*|disease|condition|prescription|medicine|medication|tablet|pill|dose|insulin|metformin)\b/i,
  /\b(pregnan\w*|period|menstrua\w*|blood pressure|bp|symptom\w*|pain|heart rate|oxygen|spo2|temperature|fever)\b/i,
  /\b\d{3,4}\s?k?cal(ories)?\b/i, /\bcalorie(s)?\b/i,
];

/** True when a sentence is fine to say out loud on a speaker other people may hear. */
export function speakerSafe(text: string): { ok: boolean; reason?: string } {
  if (!text.trim()) return { ok: false, reason: "empty" };
  if (text.length > 300) return { ok: false, reason: "too long" };
  for (const r of SENSITIVE) if (r.test(text)) return { ok: false, reason: "mentions personal health details" };
  return { ok: true };
}

export function durationText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  return h ? `${h} hour${h === 1 ? "" : "s"}${m % 60 ? ` ${m % 60} minutes` : ""}` : `${m} minutes`;
}

// ---------- Summary questions ----------
export type Intent = "today" | "week" | "activity" | "tomorrow_plan" | "wellness_week" | "unknown";

export function parseQuestion(q: string): { intent: Intent; range: "today" | "week" | "month" } {
  const s = q.toLowerCase();
  const range = /\bmonth\b/.test(s) ? "month" : /\bweek|weekly|7 days\b/.test(s) ? "week" : "today";
  if (/\btomorrow\b/.test(s)) return { intent: "tomorrow_plan", range: "today" };
  if (/\b(gym|workout|exercise|steps|walk|active|activity)\b/.test(s)) return { intent: "activity", range };
  if (/\bwellness|habit|ritual\b/.test(s)) return { intent: "wellness_week", range: range === "today" ? "week" : range };
  if (/\bweek\b/.test(s)) return { intent: "week", range: "week" };
  if (/\b(today|happen|summary|summarise|summarize|day)\b/.test(s)) return { intent: "today", range: "today" };
  return { intent: "unknown", range };
}
