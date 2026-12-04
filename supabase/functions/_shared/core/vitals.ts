// Home readings and journal entries: units, deterministic safety checks and emergency guidance.
//
// Thresholds follow AHA/ACC 2017 (blood pressure), ADA Standards of Care 2025 (glucose), WHO and
// NHS guidance (fever, oxygen saturation, heart rate). A single home reading is never a diagnosis;
// messages say what to do next, and emergencies always point to 112 (India's emergency number).

import { addDays } from "./time.ts";

export type VitalKind = "bp" | "glucose" | "heart_rate" | "spo2" | "temperature";
export type GlucoseContext = "fasting" | "before_meal" | "after_meal" | "random" | "bedtime";
export type Level = "normal" | "watch" | "see_doctor" | "urgent";

export interface Reading {
  kind: VitalKind;
  value: number; // systolic, mg/dL, bpm, %, °C
  value2?: number | null; // diastolic
  context?: string | null;
}

export interface Assessment {
  level: Level;
  label: string; // short: "High", "Very low"
  message: string | null; // what to do; null when normal
}

export const EMERGENCY_NUMBER = "112";
export const MENTAL_HEALTH_LINE = { name: "Tele-MANAS", number: "14416" };

export const VITAL_META: Record<VitalKind, { name: string; unit: string }> = {
  bp: { name: "Blood pressure", unit: "mmHg" },
  glucose: { name: "Blood glucose", unit: "mg/dL" },
  heart_rate: { name: "Heart rate", unit: "bpm" },
  spo2: { name: "Oxygen (SpO₂)", unit: "%" },
  temperature: { name: "Temperature", unit: "°C" },
};

/** mmol/L → mg/dL (glucose molar mass 180.16 g/mol). */
export const mmolToMg = (mmol: number) => Math.round(mmol * 18.016);
export const mgToMmol = (mg: number) => Math.round((mg / 18.016) * 10) / 10;
export const fToC = (f: number) => Math.round(((f - 32) * 5) / 9 * 10) / 10;
export const cToF = (c: number) => Math.round((c * 9 / 5 + 32) * 10) / 10;

const ok = (label = "In range"): Assessment => ({ level: "normal", label, message: null });

/** How a single reading compares with standard adult ranges, and what to do about it. */
export function assessReading(r: Reading): Assessment {
  const v = r.value;
  switch (r.kind) {
    case "bp": {
      const s = v, d = r.value2 ?? 0;
      if (s >= 180 || d >= 120) {
        return { level: "urgent", label: "Very high", message: `Sit quietly for 5 minutes and measure again. If it stays this high, or you have chest pain, breathlessness, weakness, numbness, or changes in vision or speech, call ${EMERGENCY_NUMBER} now. Otherwise contact your doctor today.` };
      }
      if (s >= 140 || d >= 90) return { level: "see_doctor", label: "High", message: "If your home readings stay at this level, see a doctor. Measure seated after 5 minutes' rest, arm at heart level." };
      if (s >= 130 || d >= 80) return { level: "watch", label: "Raised", message: "Above the healthy range. Keep measuring at the same times of day to see the trend." };
      if (s < 90 || d < 60) return { level: "watch", label: "Low", message: "If you feel dizzy or faint, sit or lie down and contact a doctor." };
      if (s < 120) return ok("Healthy");
      return { level: "watch", label: "Elevated", message: "Slightly above ideal. The trend over several days matters more than one reading." };
    }
    case "glucose": {
      if (v < 54) return { level: "urgent", label: "Very low", message: `Take fast-acting sugar now (glucose tablets, juice or 3 teaspoons of sugar in water). If you are confused, drowsy or can't swallow safely, someone should call ${EMERGENCY_NUMBER}.` };
      if (v < 70) return { level: "see_doctor", label: "Low", message: "Take 15 g of fast-acting sugar, check again in 15 minutes, and tell your doctor about low readings." };
      if (v >= 400) return { level: "urgent", label: "Very high", message: `Contact your doctor now. If you are vomiting, very thirsty, breathing fast or drowsy, call ${EMERGENCY_NUMBER}.` };
      if (v >= 300) return { level: "see_doctor", label: "Very high", message: "Contact your doctor today, sooner if you feel unwell." };
      if (r.context === "fasting") {
        if (v >= 126) return { level: "watch", label: "High for fasting", message: "In the diabetes range for a fasting reading. Repeat readings and an HbA1c test with your doctor confirm what it means." };
        if (v >= 100) return { level: "watch", label: "Raised for fasting", message: "Above the normal fasting range (prediabetes range)." };
        return ok("Normal fasting");
      }
      if (v >= 200) return { level: "watch", label: "High", message: "High for any time of day. If it happens often, talk to your doctor." };
      if (r.context === "after_meal" && v >= 180) return { level: "watch", label: "High after a meal", message: "Above the usual target 1-2 hours after a meal." };
      return ok();
    }
    case "heart_rate": {
      if (r.context === "after_exercise") return v > 200 ? { level: "see_doctor", label: "Very high", message: "Very high even for exercise. Stop, rest, and contact a doctor if it doesn't settle." } : ok();
      if (v > 120) return { level: "see_doctor", label: "Fast", message: `A resting pulse over 120 needs a doctor's check. Call ${EMERGENCY_NUMBER} if you also have chest pain, fainting or breathlessness.` };
      if (v < 40) return { level: "see_doctor", label: "Slow", message: `A resting pulse under 40 needs a doctor's check. Call ${EMERGENCY_NUMBER} if you feel faint or breathless.` };
      if (v > 100) return { level: "watch", label: "Fast", message: "Faster than a usual resting pulse. Rest for 5 minutes and measure again." };
      return ok();
    }
    case "spo2": {
      if (v < 88) return { level: "urgent", label: "Very low", message: `If you are breathless, confused or your lips look blue, call ${EMERGENCY_NUMBER} now. Check that the sensor is on a warm finger without nail polish.` };
      if (v < 92) return { level: "see_doctor", label: "Low", message: "Contact a doctor today. Check that the sensor is on a warm finger without nail polish and measure again." };
      if (v < 95) return { level: "watch", label: "Slightly low", message: "Slightly below the usual range. Measure again at rest." };
      return ok();
    }
    case "temperature": {
      if (v < 35) return { level: "urgent", label: "Very low", message: `A body temperature under 35 °C is dangerous. Warm up and call ${EMERGENCY_NUMBER} if the person is confused or drowsy.` };
      if (v >= 41) return { level: "urgent", label: "Very high", message: `Call ${EMERGENCY_NUMBER} or go to an emergency department now.` };
      if (v >= 39.5) return { level: "see_doctor", label: "High fever", message: "Contact a doctor today. Drink fluids and rest." };
      if (v >= 38) return { level: "watch", label: "Fever", message: "Rest and drink fluids. See a doctor if it lasts more than 3 days or you get worse." };
      return ok();
    }
  }
}

export interface SymptomAlert {
  level: "emergency" | "crisis";
  title: string;
  message: string;
  call: { label: string; number: string };
}

const RED_FLAGS: [RegExp, string][] = [
  [/chest (pain|pressure|tight)|heart attack|pain (in|spreading to) (the )?(left )?arm|jaw pain/, "Chest pain or pressure can be a heart attack."],
  [/(can'?t|cannot|difficult(y)?|hard to|trouble) breath|breathless|short(ness)? of breath|choking/, "Serious trouble breathing needs help now."],
  [/faint|passed out|unconscious|collapse|black ?out/, "Fainting or collapsing needs checking straight away."],
  [/stroke|face (droop|drop)|slurred|(weak|numb)w* (on|in) one side|sudden (weakness|confusion|numbness)|can'?t speak/, "Sudden weakness on one side, a drooping face or slurred speech can be a stroke. Every minute counts."],
  [/seizure|fit\b|convulsion/, "A seizure needs emergency help."],
  [/vomit(ing)? blood|blood in (vomit|stool)|black (stool|tarry)|heavy bleeding|bleeding (won'?t|does ?n'?t) stop/, "Heavy bleeding or blood in vomit or stool needs urgent care."],
  [/swollen (face|lips|tongue|throat)|throat (closing|swelling)|anaphyla/, "Swelling of the face, lips or throat can be a severe allergic reaction."],
  [/worst headache|thunderclap|sudden severe headache/, "A sudden, severe headache needs urgent checking."],
];
const SELF_HARM = /suicid|kill myself|end (my|it all)|self.?harm|hurt myself|don'?t want to (live|be alive)/;

/** Emergency guidance for a symptom or note, decided by rules, not AI. Null when nothing urgent matches. */
export function symptomAlert(text: string): SymptomAlert | null {
  const t = text.toLowerCase();
  if (SELF_HARM.test(t)) {
    return {
      level: "crisis",
      title: "You don't have to face this alone",
      message: `If you might act on these thoughts, call ${EMERGENCY_NUMBER} now. To talk to someone, ${MENTAL_HEALTH_LINE.name} is free, confidential and open 24 hours.`,
      call: { label: `Call ${MENTAL_HEALTH_LINE.name}`, number: MENTAL_HEALTH_LINE.number },
    };
  }
  for (const [re, why] of RED_FLAGS) {
    if (re.test(t)) return { level: "emergency", title: "This could be an emergency", message: `${why} Call ${EMERGENCY_NUMBER} or go to the nearest emergency department. Don't drive yourself.`, call: { label: `Call ${EMERGENCY_NUMBER}`, number: EMERGENCY_NUMBER } };
  }
  return null;
}

export interface DatedReading extends Reading { date: string } // local YYYY-MM-DD

/** Average of home readings within the last `days` days, or null with fewer than `min` readings. */
export function homeAverage(readings: DatedReading[], kind: VitalKind, today: string, days: number, min = 3, context?: string) {
  const since = addDays(today, -days);
  const rows = readings.filter((r) => r.kind === kind && r.date > since && r.date <= today && (!context || r.context === context));
  if (rows.length < min) return null;
  const avg = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) / xs.length);
  return { value: avg(rows.map((r) => r.value)), value2: kind === "bp" ? avg(rows.map((r) => r.value2 ?? 0)) : null, count: rows.length };
}

