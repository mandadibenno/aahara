// Output checks that run on every AI answer, whichever provider wrote it. They don't rewrite the
// answer; they add a short safety note when it drifts into medicine changes or diagnosis, which the
// prompts already forbid. Emergencies in the person's own words are caught before any AI call
// (vitals.ts symptomAlert); lab values extracted from reports are checked in safety.ts.

const MED_CHANGE = /\b(stop|start|increase|decrease|reduce|double|halve|skip|discontinue|switch|change|adjust|taper)\w*\s+(taking\s+|your\s+|the\s+)*(dose|dosage|insulin|metformin|medicine|medication|tablets?|pills?|statin|thyroxine|levothyroxine|thyronorm|eltroxin|telmisartan|amlodipine|glimepiride|bp\s+medicine)\b/i;
const DOSE = /\b\d+(\.\d+)?\s?(mg|mcg|µg|iu|units?)\b(?!\s*(of\s+)?(protein|fibre|fiber|sodium|potassium|calcium|iron|magnesium|caffeine|vitamin|omega))/i;
const DIAGNOSIS = /\b(you (definitely |clearly |certainly )?(have|are suffering from)|this (is|means you have)|you('ve| have) got|diagnos(is|ed) (is|with))\s+(diabetes|prediabetes|hypothyroidism|hyperthyroidism|pcos|pcod|anaemia|anemia|fatty liver|kidney disease|ckd|hypertension|cancer|heart disease|an infection)\b/i;
const ADVISE_DOCTOR = /\b(doctor|physician|endocrinologist|cardiologist|clinician|gp)\b/i;

export interface OutputCheck { flags: ("medicine_change" | "dose" | "diagnosis")[]; note: string | null }

export const MEDICINE_NOTE = "Ojas can't advise starting, stopping or changing medicines or doses. Please check with your doctor before changing anything you take.";
export const DIAGNOSIS_NOTE = "This isn't a diagnosis. Only a doctor can diagnose a condition, using your full history and tests.";

export function checkOutput(text: string): OutputCheck {
  const flags: OutputCheck["flags"] = [];
  if (MED_CHANGE.test(text)) flags.push("medicine_change");
  if (DOSE.test(text)) flags.push("dose");
  if (DIAGNOSIS.test(text)) flags.push("diagnosis");
  const notes: string[] = [];
  if ((flags.includes("medicine_change") || flags.includes("dose")) && !/can't advise (starting|changing)/i.test(text)) notes.push(MEDICINE_NOTE);
  if (flags.includes("diagnosis") && !ADVISE_DOCTOR.test(text.slice(-300))) notes.push(DIAGNOSIS_NOTE);
  return { flags, note: notes.length ? notes.join(" ") : null };
}
