// Real-world automation, deterministic first. Shared by Edge Functions (Deno) and the web app.
// AI is only used to word messages; whether something happens is always decided here.

export type PlaceKind = "home" | "office" | "gym" | "supermarket" | "custom";
export type Mode = "none" | "home" | "office" | "gym" | "away";
export type Priority = "low" | "normal" | "high";

export const EVENT_TYPES = ["place.arrive", "place.leave", "camera.person", "schedule", "still.long", "workout.done"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface ContextEvent {
  type: EventType;
  at: string; // ISO time the event happened
  placeKind?: PlaceKind;
  placeId?: string;
  placeName?: string;
  zone?: string; // camera zone, e.g. living_room
  person?: string; // a consenting household member the hub recognised (camera events only)
  minutes?: number; // visit length on leave, or minutes still
  time?: string; // HH:MM for schedule events
}

export interface Trigger {
  event: EventType;
  place_kind?: PlaceKind;
  place_id?: string;
  zone?: string;
  at?: string; // schedule: HH:MM local
}

export type Condition =
  | { type: "time_between"; from: string; to: string }
  | { type: "weekday_in"; days: number[] } // 0 = Sunday
  | { type: "mode_is"; mode: Mode }
  | { type: "partner_home"; value: boolean }
  | { type: "steps_below"; value: number }
  | { type: "water_below_pct"; value: number };

export type Action =
  | { type: "announce"; purpose: Purpose; text?: string }
  | { type: "notify"; purpose: Purpose; text?: string }
  | { type: "log_water"; ml: number };

export type Purpose =
  | "welcome_home" | "morning_greeting" | "office_start" | "office_end" | "movement_break" | "hydration"
  | "gym_start" | "gym_end" | "evening_walk" | "dinner_ready" | "tomorrow_ready" | "custom";

export interface Rule {
  id?: string;
  name: string;
  enabled: boolean;
  trigger: Trigger;
  conditions: Condition[];
  actions: Action[];
  priority: Priority;
  cooldown_minutes: number;
  last_run_at?: string | null;
}

export interface Facts {
  localTime: string; // HH:MM in the person's time zone
  weekday: number; // 0 = Sunday
  mode: Mode;
  partnerHome: boolean | null; // null when unknown
  stepsToday: number | null;
  waterPct: number | null; // 0..100 of today's goal
}

const hhmm = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const minutesOf = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

/** Inclusive start, exclusive end; wraps past midnight (e.g. 22:00–07:00). */
export function timeBetween(t: string, from: string, to: string): boolean {
  const x = minutesOf(t), a = minutesOf(from), b = minutesOf(to);
  return a <= b ? x >= a && x < b : x >= a || x < b;
}

export function matchesTrigger(t: Trigger, e: ContextEvent): boolean {
  if (t.event !== e.type) return false;
  if (t.place_id && t.place_id !== e.placeId) return false;
  if (t.place_kind && t.place_kind !== e.placeKind) return false;
  if (t.zone && t.zone !== e.zone) return false;
  if (t.event === "schedule" && t.at !== e.time) return false;
  return true;
}

/** Every condition must hold. Unknown facts (null) never satisfy a condition. */
export function conditionsHold(conds: Condition[], f: Facts): { ok: boolean; failed?: string } {
  for (const c of conds) {
    switch (c.type) {
      case "time_between":
        if (!timeBetween(f.localTime, c.from, c.to)) return { ok: false, failed: `outside ${c.from}–${c.to}` };
        break;
      case "weekday_in":
        if (!c.days.includes(f.weekday)) return { ok: false, failed: "not on a chosen day" };
        break;
      case "mode_is":
        if (f.mode !== c.mode) return { ok: false, failed: `mode is ${f.mode}, not ${c.mode}` };
        break;
      case "partner_home":
        if (f.partnerHome === null || f.partnerHome !== c.value) return { ok: false, failed: c.value ? "partner not home" : "partner is home" };
        break;
      case "steps_below":
        if (f.stepsToday === null || f.stepsToday >= c.value) return { ok: false, failed: "steps already reached" };
        break;
      case "water_below_pct":
        if (f.waterPct === null || f.waterPct >= c.value) return { ok: false, failed: "water already on track" };
        break;
    }
  }
  return { ok: true };
}

export function validateRule(r: unknown): { ok: true; rule: Rule } | { ok: false; error: string } {
  const x = r as Rule;
  if (!x || typeof x.name !== "string" || !x.name.trim() || x.name.length > 60) return { ok: false, error: "Give the rule a short name." };
  if (!x.trigger || !EVENT_TYPES.includes(x.trigger.event)) return { ok: false, error: "Choose what starts the rule." };
  if (x.trigger.event === "schedule" && !hhmm(x.trigger.at ?? "")) return { ok: false, error: "Choose a time for a scheduled rule." };
  if (!Array.isArray(x.conditions) || x.conditions.length > 6) return { ok: false, error: "Up to six conditions." };
  for (const c of x.conditions) {
    if (c.type === "time_between" && (!hhmm(c.from) || !hhmm(c.to))) return { ok: false, error: "Times must be HH:MM." };
  }
  if (!Array.isArray(x.actions) || x.actions.length < 1 || x.actions.length > 4) return { ok: false, error: "Add one to four actions." };
  for (const a of x.actions) {
    if ((a.type === "announce" || a.type === "notify") && a.text && a.text.length > 200) return { ok: false, error: "Keep messages under 200 characters." };
    if ((a.type === "announce" || a.type === "notify") && a.purpose === "custom" && !a.text?.trim()) return { ok: false, error: "Write the message for a custom announcement." };
    if (a.type === "announce" && a.text && !speakerSafe(a.text).ok) return { ok: false, error: "That message mentions personal health details, which are never spoken on shared speakers." };
    if (a.type === "log_water" && !(a.ml >= 50 && a.ml <= 1000)) return { ok: false, error: "Water must be 50–1000 ml." };
  }
  return { ok: true, rule: { ...x, cooldown_minutes: Math.max(0, Math.min(10080, Math.round(x.cooldown_minutes ?? 60))) } };
}

/** Mode changes are built in: arriving somewhere sets that mode; leaving it sets "away". */
export function nextMode(current: Mode, e: ContextEvent): Mode {
  const kindMode: Partial<Record<PlaceKind, Mode>> = { home: "home", office: "office", gym: "gym" };
  if (e.type === "place.arrive" && e.placeKind) return kindMode[e.placeKind] ?? current;
  if (e.type === "place.leave" && e.placeKind && kindMode[e.placeKind] === current) return "away";
  return current;
}

export interface Gate {
  paused: boolean; // person or hub paused announcements
  quiet: boolean; // inside quiet hours
  lastRunAt: string | null; // this rule's last run
  cooldownMinutes: number;
  sentLastHour: number; // announcements to this household in the last hour
  now: string;
  priority: Priority;
}

/** Whether a rule should act now. High priority may break quiet hours but never a pause. */
export function gate(g: Gate): { ok: boolean; reason?: string } {
  if (g.paused) return { ok: false, reason: "paused" };
  if (g.quiet && g.priority !== "high") return { ok: false, reason: "quiet hours" };
  if (g.lastRunAt && Date.parse(g.now) - Date.parse(g.lastRunAt) < g.cooldownMinutes * 60_000) return { ok: false, reason: "cooling down" };
  if (g.sentLastHour >= 6 && g.priority !== "high") return { ok: false, reason: "too many announcements this hour" };
  return { ok: true };
}

/** Stable key so the same moment is never announced twice (retries, duplicate geofence events). */
export function dedupeKey(ruleId: string, e: ContextEvent): string {
  const minute = e.at.slice(0, 16);
  return `${ruleId}:${e.type}:${e.placeId ?? e.zone ?? e.time ?? ""}:${minute}`.slice(0, 160);
}

// ---------- Shared speakers: never say anything sensitive ----------
const SENSITIVE = [
  /\b\d+(\.\d+)?\s?(kg|kilo|kilos|kilograms|lbs?)\b/i, /\bbmi\b/i, /\bweigh(t|s|ed)?\b/i,
  /\b(hba1c|a1c|glucose|sugar level|cholesterol|ldl|hdl|triglyceride|thyroid|tsh|haemoglobin|hemoglobin|vitamin d|b12|creatinine|uric)\b/i,
  /\b(lab|report|test result|diagnos\w*|disease|condition|prescription|medicine|medication|tablet|pill|dose|insulin|metformin)\b/i,
  /\b(pregnan\w*|period|menstrua\w*|blood pressure|bp)\b/i, /\b\d{3,4}\s?k?cal(ories)?\b/i, /\bcalorie(s)?\b/i,
];

export function speakerSafe(text: string): { ok: boolean; reason?: string } {
  if (!text.trim()) return { ok: false, reason: "empty" };
  if (text.length > 300) return { ok: false, reason: "too long" };
  for (const r of SENSITIVE) if (r.test(text)) return { ok: false, reason: "mentions personal health details" };
  return { ok: true };
}

/** Plain, warm fallbacks used when AI wording is unavailable or not speaker-safe. */
export const TEMPLATES: Record<Purpose, Record<"en" | "hi", string>> = {
  welcome_home: { en: "Welcome home, {name}! Your evening plan is ready in Ojas.", hi: "घर में स्वागत है, {name}! आपकी शाम की योजना Ojas में तैयार है।" },
  morning_greeting: { en: "Good morning, {name}! Your breakfast plan is ready.", hi: "सुप्रभात, {name}! आपका नाश्ते का प्लान तैयार है।" },
  office_start: { en: "Workday started. I'll keep reminders light.", hi: "काम का दिन शुरू हुआ। मैं रिमाइंडर कम रखूँगा।" },
  office_end: { en: "Heading out after {duration} at work. Your evening suggestions are ready.", hi: "{duration} काम के बाद निकल रहे हैं। शाम के सुझाव तैयार हैं।" },
  movement_break: { en: "You've been still for a while. A two-minute stretch or a short walk would help.", hi: "आप काफ़ी देर से बैठे हैं। दो मिनट स्ट्रेच या छोटी सैर कर लें।" },
  hydration: { en: "Time for a glass of water.", hi: "एक गिलास पानी पीने का समय है।" },
  gym_start: { en: "Gym mode on. Your workout suggestion is ready in Ojas.", hi: "जिम मोड चालू। आपका वर्कआउट सुझाव Ojas में तैयार है।" },
  gym_end: { en: "Great workout! Your recovery meal suggestion is ready.", hi: "बढ़िया वर्कआउट! आपका रिकवरी भोजन सुझाव तैयार है।" },
  evening_walk: { en: "It's time for your evening walk together.", hi: "साथ में शाम की सैर का समय है।" },
  dinner_ready: { en: "Your dinner plan is ready. Shall we start cooking?", hi: "आपका डिनर प्लान तैयार है। खाना बनाना शुरू करें?" },
  tomorrow_ready: { en: "Tomorrow's meal plan has been prepared.", hi: "कल का भोजन प्लान तैयार है।" },
  custom: { en: "{text}", hi: "{text}" },
};

export function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "").replace(/,\s*([!.?])/g, "$1").replace(/\s+([,!.?])/g, "$1").replace(/\s{2,}/g, " ").trim();
}

/** Camera greetings must be instant, so they are fixed sentences (no AI call) and use no name (the
 *  camera can't tell who it saw). A few variants, picked by the minute, so it doesn't sound robotic. */
const CAMERA_LINES: Partial<Record<Purpose, Record<"en" | "hi", string[]>>> = {
  morning_greeting: {
    en: ["Good morning everyone!", "Good morning! Hope you slept well.", "Good morning, have a lovely day!"],
    hi: ["सभी को सुप्रभात!", "सुप्रभात! आशा है नींद अच्छी आई।", "सुप्रभात, आपका दिन शुभ हो!"],
  },
  welcome_home: {
    en: ["Welcome home!", "Welcome back home!", "Hello, welcome home!"],
    hi: ["घर में स्वागत है!", "वापस घर में स्वागत है!", "नमस्ते, घर में स्वागत है!"],
  },
};
export function cameraGreeting(purpose: Purpose, lang: "en" | "hi", extra: Record<string, string>, at: string): string {
  const lines = CAMERA_LINES[purpose]?.[lang];
  if (!lines) return fill(TEMPLATES[purpose][lang], { name: "", ...extra });
  const minute = Math.floor(Date.parse(at) / 60_000);
  let text = lines[((minute % lines.length) + lines.length) % lines.length];
  if (purpose === "morning_greeting" && extra.breakfast) text += lang === "hi" ? ` आज नाश्ते में ${extra.breakfast} है।` : ` Breakfast today is ${extra.breakfast}.`;
  if (purpose === "welcome_home" && extra.dinner) text += lang === "hi" ? ` आज रात खाने में ${extra.dinner} है।` : ` Tonight's dinner is ${extra.dinner}.`;
  return text;
}

export function durationText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  return h ? `${h} hour${h === 1 ? "" : "s"}${m % 60 ? ` ${m % 60} minutes` : ""}` : `${m} minutes`;
}

// ---------- Built-in rules (seeded once, editable and switchable) ----------
export function defaultRules(): Rule[] {
  const r = (name: string, trigger: Trigger, actions: Action[], extra: Partial<Rule> = {}): Rule =>
    ({ name, enabled: true, trigger, conditions: [], actions, priority: "normal", cooldown_minutes: 120, ...extra });
  return [
    r("Welcome home", { event: "place.arrive", place_kind: "home" }, [{ type: "announce", purpose: "welcome_home" }],
      { conditions: [{ type: "time_between", from: "15:00", to: "22:00" }], cooldown_minutes: 240 }),
    r("Workday start", { event: "place.arrive", place_kind: "office" }, [{ type: "notify", purpose: "office_start" }], { cooldown_minutes: 600 }),
    r("Workday wrap-up", { event: "place.leave", place_kind: "office" }, [{ type: "notify", purpose: "office_end" }], { cooldown_minutes: 600 }),
    r("Movement break at work", { event: "still.long" }, [{ type: "notify", purpose: "movement_break" }],
      { conditions: [{ type: "mode_is", mode: "office" }], cooldown_minutes: 90 }),
    r("Gym mode", { event: "place.arrive", place_kind: "gym" }, [{ type: "notify", purpose: "gym_start" }], { cooldown_minutes: 180 }),
    r("After the gym", { event: "place.leave", place_kind: "gym" }, [{ type: "notify", purpose: "gym_end" }], { cooldown_minutes: 180 }),
    r("Morning greeting", { event: "camera.person", zone: "living_room" }, [{ type: "announce", purpose: "morning_greeting" }],
      { conditions: [{ type: "time_between", from: "06:00", to: "10:00" }], cooldown_minutes: 1200 }),
    r("Evening walk together", { event: "schedule", at: "18:30" }, [{ type: "announce", purpose: "evening_walk" }],
      { conditions: [{ type: "partner_home", value: true }, { type: "steps_below", value: 8000 }], cooldown_minutes: 1200 }),
  ];
}

// ---------- Questions people ask by voice or in the app ----------
export type Intent = "today" | "week" | "office_time" | "gym_visits" | "tomorrow_plan" | "wellness_week" | "unknown";

export function parseQuestion(q: string): { intent: Intent; range: "today" | "week" | "month" } {
  const s = q.toLowerCase();
  const range = /\bmonth\b/.test(s) ? "month" : /\bweek|weekly|7 days\b/.test(s) ? "week" : "today";
  if (/\btomorrow\b/.test(s)) return { intent: "tomorrow_plan", range: "today" };
  if (/\b(office|work)\b/.test(s)) return { intent: "office_time", range };
  if (/\bgym|workout|exercise\b/.test(s)) return { intent: "gym_visits", range: range === "today" ? "week" : range };
  if (/\bwellness|habit|ritual|together\b/.test(s)) return { intent: "wellness_week", range: range === "today" ? "week" : range };
  if (/\bweek\b/.test(s)) return { intent: "week", range: "week" };
  if (/\b(today|happen|summary|summarise|summarize|day)\b/.test(s)) return { intent: "today", range: "today" };
  return { intent: "unknown", range };
}

// ---------- Camera arrivals ----------
/** Minutes without anyone seen in a room before the next sighting counts as someone arriving. */
export const ARRIVAL_GAP_MIN = 30;

/**
 * A camera sighting is an arrival (and may trigger a greeting) only when nobody was seen in that
 * room for ARRIVAL_GAP_MIN minutes. People staying in the room are re-seen every few minutes, so
 * they are never greeted twice, however long they stay or whatever the clock says.
 */
export function isArrival(lastSeenAt: string | null, at: string, gapMin = ARRIVAL_GAP_MIN): boolean {
  if (!lastSeenAt) return true;
  const gap = Date.parse(at) - Date.parse(lastSeenAt);
  return gap >= gapMin * 60_000 || gap < 0;
}
