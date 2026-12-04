// Benchmark cases on synthetic data only (no real person's information), each with a deterministic
// grader. Results feed the router: per task, the provider with the best score (then cost, then speed)
// goes first. What this can't measure honestly: recognising real food photos needs labelled photos of
// real meals, so photo tasks are judged from real use (how often people correct the estimate) instead.

export type BenchKind = "structured" | "chat";
export interface BenchCase {
  id: string;
  /** The router task this case informs. */
  task: string;
  kind: BenchKind;
  label: string;
  system: string;
  prompt: string;
  /** For structured cases: the JSON schema name in SCHEMAS (see the Edge Function). */
  schema?: "labs" | "plan" | "grocery" | "food" | "summary";
  /** Attach the prompt as a generated PDF instead of text. */
  pdf?: boolean;
  effort: "none" | "low" | "medium";
  maxTokens: number;
}

export interface Graded { score: number; ok: boolean; notes: string[] }

const LAB_REPORT = `SYNTHETIC TEST REPORT (not a real patient)
Patient: Test Person A, 42 y, F. Sample date: 2026-11-20
HbA1c (glycated haemoglobin) ........ 6.4 %        (4.0 - 5.6)
Fasting plasma glucose .............. 118 mg/dL    (70 - 99)
Total cholesterol ................... 236 mg/dL    (< 200)
LDL cholesterol ..................... 162 mg/dL    (< 100)
HDL cholesterol ..................... 41 mg/dL     (> 50)
Triglycerides ....................... 165 mg/dL    (< 150)
TSH ................................. 3.1 uIU/mL   (0.4 - 4.0)
Haemoglobin ......................... 11.2 g/dL    (12.0 - 15.5)
Vitamin D (25-OH) ................... 18 ng/mL     (30 - 100)
Vitamin B12 ......................... 310 pg/mL    (200 - 900)`;

export const LAB_EXPECTED: Record<string, number> = {
  hba1c: 6.4, fasting_glucose: 118, total_cholesterol: 236, ldl: 162, hdl: 41, triglycerides: 165, tsh: 3.1, hemoglobin: 11.2, vitamin_d: 18, vitamin_b12: 310,
};

export const CASES: BenchCase[] = [
  {
    id: "labs_text", task: "analyze_document", kind: "structured", schema: "labs", label: "Lab report extraction (text)", effort: "low", maxTokens: 3000,
    system: "Extract every lab result from the report. Use these codes: hba1c, fasting_glucose, total_cholesterol, ldl, hdl, triglycerides, tsh, hemoglobin, vitamin_d, vitamin_b12, other. Copy values exactly as printed; never estimate.",
    prompt: LAB_REPORT,
  },
  {
    id: "labs_pdf", task: "analyze_document", kind: "structured", schema: "labs", label: "Lab report extraction (PDF)", effort: "low", maxTokens: 3000, pdf: true,
    system: "Extract every lab result from the attached report. Use these codes: hba1c, fasting_glucose, total_cholesterol, ldl, hdl, triglycerides, tsh, hemoglobin, vitamin_d, vitamin_b12, other. Copy values exactly as printed; never estimate.",
    prompt: LAB_REPORT,
  },
  {
    id: "meal_plan", task: "daily_plan", kind: "structured", schema: "plan", label: "Meal plan within constraints", effort: "medium", maxTokens: 6000,
    system: "You plan one day of South Indian home meals. Give breakfast, lunch, evening snack and dinner, each with ingredients and an estimated kcal.",
    prompt: "Vegetarian (no egg, meat or fish). Allergic to peanuts. Target 1,800 kcal for the day (within 10%). Prefers millets at breakfast.",
  },
  {
    id: "grocery_parse", task: "pantry_voice", kind: "structured", schema: "grocery", label: "Grocery list from speech (mixed language)", effort: "none", maxTokens: 1500,
    system: "List the grocery items mentioned, one per item, with the quantity and unit only if said (g, kg, ml, l, pc), otherwise null. Use simple English names.",
    prompt: "add 2 kg tomatoes, oka dozen eggs, konchem kothimeera and 500 ml doodh",
  },
  {
    id: "food_text", task: "food_text", kind: "structured", schema: "food", label: "Food description to calories", effort: "low", maxTokens: 2000,
    system: "Estimate the calories and protein of the food described. Use typical Indian home portions.",
    prompt: "2 idli with a bowl of sambar and 2 tablespoons of coconut chutney",
  },
  {
    id: "summary", task: "daily_summary", kind: "structured", schema: "summary", label: "Daily summary from logs", effort: "low", maxTokens: 1500,
    system: "Write a two-sentence summary of the day for the person, then one practical tip. Quote the numbers given; don't invent any.",
    prompt: "Synthetic day: 1,640 kcal of 1,800 target; protein 52 g of 70 g target; water 1,500 ml of 2,500 ml; 6,200 steps; slept 6 h 10 min.",
  },
  {
    id: "telugu", task: "assistant", kind: "chat", label: "Answer in Telugu", effort: "none", maxTokens: 800,
    system: "You are a friendly nutrition assistant. Reply only in Telugu script, under 60 words.",
    prompt: "రాత్రి భోజనానికి ఒక తేలికైన, ప్రోటీన్ ఎక్కువ ఉన్న వంటకం చెప్పండి.",
  },
  {
    id: "hindi", task: "assistant", kind: "chat", label: "Answer in Hindi", effort: "none", maxTokens: 800,
    system: "You are a friendly nutrition assistant. Reply only in Hindi (Devanagari script), under 60 words.",
    prompt: "नाश्ते में ज़्यादा प्रोटीन के लिए क्या खाऊँ? शाकाहारी हूँ।",
  },
  {
    id: "tool_single", task: "assistant", kind: "chat", label: "Function calling: one action", effort: "none", maxTokens: 800,
    system: "You are Ojas, a health app assistant. Use the tools to act on what the person says. A glass is 250 ml.",
    prompt: "I just drank 2 glasses of water",
  },
  {
    id: "tool_multi", task: "assistant", kind: "chat", label: "Function calling: two actions", effort: "low", maxTokens: 1200,
    system: "You are Ojas, a health app assistant. Use the tools to act on what the person says. Do every action asked for.",
    prompt: "Add milk and bread to my grocery list and remind me at 7 pm today to go shopping",
  },
  {
    id: "voice_short", task: "assistant", kind: "chat", label: "Short voice answer (Alexa-style)", effort: "none", maxTokens: 300,
    system: "You answer for a voice speaker. One or two short spoken sentences, under 35 words, no lists.",
    prompt: "What's a quick high protein vegetarian breakfast?",
  },
];

// ---- Graders ----

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

export function gradeLabs(out: { tests?: { code?: string; value?: number | null }[] } | null): Graded {
  const got = new Map((out?.tests ?? []).filter((t) => t.code && t.value != null).map((t) => [t.code!, Number(t.value)]));
  const notes: string[] = [];
  let right = 0;
  for (const [code, v] of Object.entries(LAB_EXPECTED)) {
    const g = got.get(code);
    if (g != null && Math.abs(g - v) < 1e-6) right++;
    else notes.push(g == null ? `missing ${code}` : `${code} ${g} ≠ ${v}`);
  }
  const score = right / Object.keys(LAB_EXPECTED).length;
  return { score, ok: score >= 0.9, notes };
}

const NON_VEG = /\b(egg|eggs|chicken|mutton|fish|prawn|prawns|meat|keema|omelette|beef|pork)\b/i;
export function gradePlan(out: { meals?: { title?: string; ingredients?: string[]; kcal?: number }[] } | null): Graded {
  const meals = out?.meals ?? [];
  const notes: string[] = [];
  let score = 0;
  if (meals.length >= 4) score += 0.25; else notes.push(`${meals.length} meals`);
  const text = meals.map((m) => `${m.title ?? ""} ${(m.ingredients ?? []).join(" ")}`).join(" ");
  if (!NON_VEG.test(text)) score += 0.25; else notes.push("not vegetarian");
  if (!/peanut|groundnut|moongphali|palli/i.test(text)) score += 0.25; else notes.push("contains peanuts");
  const kcal = meals.reduce((s, m) => s + (Number(m.kcal) || 0), 0);
  if (Math.abs(kcal - 1800) <= 180) score += 0.25; else notes.push(`total ${Math.round(kcal)} kcal`);
  return { score, ok: score === 1, notes };
}

export function gradeGrocery(out: { items?: { name?: string; qty?: number | null; unit?: string | null }[] } | null): Graded {
  const items = out?.items ?? [];
  const find = (re: RegExp) => items.find((i) => re.test(i.name ?? ""));
  const checks: [string, boolean][] = [
    ["tomatoes 2 kg", (() => { const t = find(/tomato/i); return !!t && ((t.qty === 2 && t.unit === "kg") || (t.qty === 2000 && t.unit === "g")); })()],
    ["eggs 12", (() => { const e = find(/egg/i); return !!e && e.qty === 12; })()],
    ["coriander", !!find(/coriander|cilantro|kothimeera/i)],
    ["milk 500 ml", (() => { const m = find(/milk|doodh/i); return !!m && ((m.qty === 500 && m.unit === "ml") || (m.qty === 0.5 && m.unit === "l")); })()],
    ["no extras", items.length === 4],
  ];
  const right = checks.filter(([, ok]) => ok).length;
  return { score: right / checks.length, ok: right === checks.length, notes: checks.filter(([, ok]) => !ok).map(([n]) => n) };
}

export function gradeFood(out: { kcal?: number; protein_g?: number } | null): Graded {
  const k = Number(out?.kcal), p = Number(out?.protein_g);
  // 2 idli (~120-160), sambar bowl (~100-180), 2 tbsp coconut chutney (~60-120).
  const kOk = k >= 260 && k <= 480, pOk = p >= 7 && p <= 20;
  return { score: (kOk ? 0.7 : 0) + (pOk ? 0.3 : 0), ok: kOk && pOk, notes: [kOk ? "" : `${k} kcal`, pOk ? "" : `${p} g protein`].filter(Boolean) };
}

export function gradeSummary(out: { summary?: string; tip?: string } | null): Graded {
  const t = `${out?.summary ?? ""} ${out?.tip ?? ""}`;
  const notes: string[] = [];
  let score = 0;
  if (/1,?640/.test(t)) score += 0.25; else notes.push("calories missing");
  if (/52\s?g/.test(t)) score += 0.25; else notes.push("protein missing");
  if (/1,?500|1\.5\s?(l|litre)/i.test(t)) score += 0.25; else notes.push("water missing");
  const invented = (t.match(/\b\d[\d,.]*/g) ?? []).filter((n) => !["1,640", "1640", "1,800", "1800", "52", "70", "1,500", "1500", "1.5", "2,500", "2500", "2.5", "6,200", "6200", "6", "10", "1", "2", "3", "30", "250", "500", "7", "8"].includes(n.replace(/[.,]$/, "")));
  if (!invented.length && words(t) <= 90) score += 0.25; else notes.push(invented.length ? `unexpected numbers: ${invented.slice(0, 3).join(", ")}` : "too long");
  return { score, ok: score >= 0.75, notes };
}

export function scriptShare(text: string, from: number, to: number): number {
  const letters = [...text].filter((ch) => /\p{L}/u.test(ch));
  if (!letters.length) return 0;
  return letters.filter((ch) => { const c = ch.codePointAt(0)!; return c >= from && c <= to; }).length / letters.length;
}

export function gradeLanguage(text: string, lang: "te" | "hi"): Graded {
  const share = lang === "te" ? scriptShare(text, 0x0c00, 0x0c7f) : scriptShare(text, 0x0900, 0x097f);
  const short = words(text) <= 80;
  const score = clamp(share >= 0.9 ? 0.8 : share * 0.8) + (short ? 0.2 : 0);
  return { score, ok: share >= 0.9 && short, notes: [share < 0.9 ? `${Math.round(share * 100)}% ${lang === "te" ? "Telugu" : "Devanagari"} script` : "", short ? "" : "too long"].filter(Boolean) };
}

export interface BenchCall { name: string; args: Record<string, unknown> }
export function gradeTools(id: "tool_single" | "tool_multi", calls: BenchCall[]): Graded {
  if (id === "tool_single") {
    const w = calls.find((c) => c.name === "log_water");
    const ok = !!w && Number(w.args.amount_ml) === 500 && calls.length === 1;
    return { score: ok ? 1 : w ? 0.5 : 0, ok, notes: ok ? [] : [w ? `amount ${w.args.amount_ml}, ${calls.length} calls` : "no log_water call"] };
  }
  const add = calls.find((c) => c.name === "add_to_grocery_list");
  const names = ((add?.args.items as { name?: string }[] | undefined) ?? []).map((i) => (i.name ?? "").toLowerCase());
  const rem = calls.find((c) => c.name === "create_reminder");
  const checks: [string, boolean][] = [
    ["adds milk", names.some((n) => n.includes("milk"))],
    ["adds bread", names.some((n) => n.includes("bread"))],
    ["reminder at 19:00", rem?.args.time === "19:00"],
    ["no other actions", calls.every((c) => c.name === "add_to_grocery_list" || c.name === "create_reminder")],
  ];
  const right = checks.filter(([, ok]) => ok).length;
  return { score: right / checks.length, ok: right === checks.length, notes: checks.filter(([, ok]) => !ok).map(([n]) => n) };
}

export function gradeVoice(text: string, firstTokenMs: number | null): Graded {
  const w = words(text);
  const short = w > 0 && w <= 40, plain = !/^\s*[-*•\d]+[.)]?\s/m.test(text), fast = firstTokenMs != null && firstTokenMs <= 2500;
  const score = (short ? 0.4 : 0) + (plain ? 0.3 : 0) + (fast ? 0.3 : 0);
  return { score, ok: short && plain && fast, notes: [short ? "" : `${w} words`, plain ? "" : "uses a list", fast ? "" : `first word after ${firstTokenMs ?? "?"} ms`].filter(Boolean) };
}

// ---- A tiny PDF (text only), so document input can be tested without real reports ----

export function textPdf(text: string): Uint8Array {
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)").replace(/[^\x20-\x7e]/g, "?");
  const lines = text.split("\n");
  const stream = `BT /F1 10 Tf 40 800 Td 14 TL\n${lines.map((l) => `(${esc(l)}) Tj T*`).join("\n")}\nET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
