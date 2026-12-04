// What the assistant may do in the app. The AI never touches the database: it asks for one of these
// tools, the arguments are validated, and the code below acts only on the signed-in person's own data.
// - Numbers are calculated here (nutrition, grocery quantities, reading checks), never by the AI.
// - Every change is recorded in ai_actions under an idempotency key, so a retried request can't log
//   the same water, food or reminder twice, and most changes can be undone from the chat.
// - Food estimates and replacing an existing meal plan need the person's confirmation first.
// - Medicines are never created, changed or removed here.
import { z } from "zod";
import { sha256Hex } from "./http.ts";
import { assessReading, VITAL_META } from "./core/vitals.ts";
import type { VitalKind } from "./core/vitals.ts";
import { addDays, localTime, zonedToUtc } from "./core/time.ts";
import { FOODS } from "./core/foods-data.ts";
import { formatQty } from "./core/grocery.ts";
import { nextFireAt } from "./core/reminders.ts";
import { addToList, groceryList, kitchenScope, listSentence, markAtHome } from "./grocery.ts";
import { estimateFood } from "./food.ts";
import { currentPlan } from "./plans.ts";
import { queuePlan, waitForPlan } from "./planQueue.ts";
import type { ToolCall, ToolDef } from "./llm.ts";
import type { Admin } from "./supabase.ts";

export interface ToolContext {
  a: Admin;
  userId: string;
  tz: string;
  today: string;
  now: Date;
  conversationId: string;
  requestId: string;
  signal?: AbortSignal;
  status: (text: string) => void;
}

export interface ActionCard { id: string; tool: string; summary: string; undoable: boolean }
export interface ToolOutcome { output: unknown; action?: ActionCard; urgent?: string }

type UndoRef = { table: UndoTable; id: string };
const UNDO_TABLES = ["water_logs", "weight_logs", "food_logs", "vitals", "workout_logs", "reminders", "ai_memories"] as const;
type UndoTable = (typeof UNDO_TABLES)[number];

const Slot = z.enum(["early", "breakfast", "mid_morning", "lunch", "evening", "dinner", "bedtime"]);
const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD in the person's local time zone");
const Item = z.object({
  name: z.string().min(1).max(60).describe('Simple English name, e.g. "toor dal", "eggs"'),
  qty: z.number().positive().max(50000).optional().describe("Only if the person said an amount"),
  unit: z.enum(["g", "kg", "ml", "l", "pc"]).optional(),
});

const Schemas = {
  get_kitchen: z.object({ range: z.enum(["today", "tomorrow", "week"]).describe("Which plans the shopping list covers") }),
  get_recent_health: z.object({ days: z.number().int().min(1).max(14).describe("How many days back") }),
  get_meal_plan: z.object({ date: DateStr }),
  remember: z.object({
    kind: z.enum(["preference", "habit", "fact", "goal", "feedback", "health"]),
    content: z.string().min(3).max(300).describe('One short third-person sentence, e.g. "Prefers ragi dosa to oats for breakfast."'),
  }),
  log_water: z.object({ amount_ml: z.number().int().min(50).max(3000), date: DateStr.optional() }),
  log_weight: z.object({ weight_kg: z.number().min(25).max(300) }),
  log_food: z.object({
    description: z.string().min(2).max(500).describe("What they ate, in their words, with amounts if given"),
    meal_slot: Slot,
    date: DateStr.optional(),
    confirm: z.boolean().describe("false: only estimate and show it. true: the person has seen the estimate and said to log it"),
  }),
  log_vital: z.object({
    kind: z.enum(["bp", "glucose", "heart_rate", "spo2", "temperature"]),
    value: z.number().describe("Systolic for bp; mg/dL for glucose; bpm; %; °C"),
    value2: z.number().optional().describe("Diastolic, for bp only"),
    context: z.enum(["fasting", "before_meal", "after_meal", "random", "bedtime", "resting", "after_exercise"]).optional(),
  }),
  log_workout: z.object({
    title: z.string().min(1).max(80),
    kind: z.enum(["strength", "cardio", "mobility", "other"]),
    duration_min: z.number().int().min(1).max(600),
    rpe: z.number().int().min(1).max(10).optional().describe("How hard it felt, 1-10, only if said"),
  }),
  add_to_grocery_list: z.object({ items: z.array(Item).min(1).max(10) }),
  mark_at_home: z.object({ items: z.array(Item).min(1).max(10) }),
  create_reminder: z.object({
    title: z.string().min(2).max(80),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).describe("HH:MM, 24-hour, local time"),
    repeat: z.enum(["once", "daily"]),
    date: DateStr.optional().describe("For a one-off reminder; defaults to the next time that time comes round"),
    kind: z.enum(["water", "walk", "meal", "grocery", "meal_prep", "food_log", "weigh_in", "sleep", "checkup", "custom"]),
  }),
  create_meal_plan: z.object({
    date: DateStr,
    days: z.number().int().min(1).max(7),
    notes: z.string().max(400).optional().describe("Requests for this plan, in the person's words"),
    use_whats_at_home: z.boolean().describe("Build the meals around the kitchen stock"),
    replace_existing: z.boolean().describe("true only after the person confirmed replacing a plan that already exists"),
  }),
} as const;
export type ToolName = keyof typeof Schemas;

const DESCRIPTIONS: Record<ToolName, string> = {
  get_kitchen: "What's in the kitchen stock and still to buy for the planned meals. Use for cooking-from-what's-at-home and shopping questions.",
  get_recent_health: "The person's own recent journal (symptoms, mood, digestion), weight trend, home readings and water today.",
  get_meal_plan: "The saved meal plan for a date.",
  remember: "Save a lasting preference, routine, dislike, goal or feedback for future chats and plans. Not for one-off details, and never something they asked you to forget.",
  log_water: "Log water they drank. Use their amount; a glass is 250 ml.",
  log_weight: "Log a weigh-in in kg (convert lb).",
  log_food: "Log food they ate. First call with confirm=false to get the calculated estimate, show it briefly and ask to confirm; call again with confirm=true only after they agree.",
  log_vital: "Log a home reading they took (blood pressure, glucose, pulse, oxygen, temperature). The result tells you how it compares with normal ranges; repeat its advice exactly.",
  log_workout: "Log exercise they did.",
  add_to_grocery_list: "Add items to the shared grocery list.",
  mark_at_home: "Record items as already at home in the kitchen stock, so the list stops asking for them.",
  create_reminder: "Create a reminder notification. Never for medicines: those are set up in Medications.",
  create_meal_plan: "Make and save a meal plan (it takes up to a minute). Planned ingredients that aren't at home go on the grocery list automatically; the result says which. If a plan already exists for that date, ask before replacing it.",
};

export const TOOLS: ToolDef[] = (Object.keys(Schemas) as ToolName[]).map((name) => ({ name, description: DESCRIPTIONS[name], schema: Schemas[name] }));
const WRITES = new Set<ToolName>(["remember", "log_water", "log_weight", "log_food", "log_vital", "log_workout", "add_to_grocery_list", "mark_at_home", "create_reminder", "create_meal_plan"]);

const firstWord = (n: string) => n.split(/[,(]/)[0].trim();
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));

export async function runTool(ctx: ToolContext, call: ToolCall): Promise<ToolOutcome> {
  const name = call.name as ToolName;
  const schema = Schemas[name];
  if (!schema) return { output: { error: `Unknown tool ${call.name}.` } };
  const parsed = schema.safeParse(call.args);
  if (!parsed.success) return { output: { error: "Invalid arguments: " + parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") } };
  const args = parsed.data as never;

  if (!WRITES.has(name)) {
    try {
      return { output: await READERS[name as Exclude<ToolName, WriteTool>](ctx, args) };
    } catch (e) {
      console.error("tool failed", name, e);
      return { output: { error: "Couldn't read that right now." } };
    }
  }

  // The same request asking for the same change twice (a retry, or the model repeating itself) acts once.
  const key = `ai:${(await sha256Hex(`${ctx.userId}|${ctx.requestId}|${name}|${canon(args)}`)).slice(0, 48)}`;
  const { data: prior } = await ctx.a.from("ai_actions").select("id, summary, result, undo, status").eq("idempotency_key", key).maybeSingle();
  if (prior) {
    return { output: { ...(prior.result as object), note: "Already done for this message; not repeated." }, action: { id: prior.id, tool: name, summary: prior.summary, undoable: (prior.undo as unknown[]).length > 0 && prior.status === "done" } };
  }
  let r: WriteResult;
  try {
    r = await WRITERS[name as WriteTool](ctx, args);
  } catch (e) {
    console.error("tool failed", name, e instanceof Error ? e.message : e);
    const msg = e instanceof Error && "status" in e && (e as { status: number }).status < 500 ? e.message : "That didn't work on our side.";
    return { output: { error: msg } };
  }
  if (r.pending) return { output: r.output }; // nothing changed yet (needs confirmation)
  const { data: row, error } = await ctx.a.from("ai_actions").insert({
    user_id: ctx.userId, conversation_id: ctx.conversationId, tool: name, args, status: "done", summary: r.summary.slice(0, 300),
    result: r.output, undo: r.undo ?? [], idempotency_key: key,
  }).select("id").single();
  if (error) console.error("ai_actions insert failed", error.message);
  return { output: r.output, action: { id: row?.id ?? key, tool: name, summary: r.summary, undoable: !!r.undo?.length && !!row }, urgent: r.urgent };
}

type WriteTool = "remember" | "log_water" | "log_weight" | "log_food" | "log_vital" | "log_workout" | "add_to_grocery_list" | "mark_at_home" | "create_reminder" | "create_meal_plan";
interface WriteResult { output: unknown; summary: string; undo?: UndoRef[]; pending?: boolean; urgent?: string }
type Args<N extends ToolName> = z.infer<(typeof Schemas)[N]>;

function check(res: { data: unknown; error: { message: string } | null }): { id: string } {
  const row = res.data as { id?: string } | null;
  if (res.error || !row?.id) throw new Error(res.error?.message ?? "nothing saved");
  return { id: row.id };
}

// ---- Reading ----

const READERS: { [N in Exclude<ToolName, WriteTool>]: (ctx: ToolContext, args: Args<N>) => Promise<unknown> } = {
  async get_kitchen(ctx, { range }) {
    const scope = await kitchenScope(ctx.a, ctx.userId);
    const [{ data: pantry }, list] = await Promise.all([
      ctx.a.from("pantry_items").select("name, quantity, unit, expires_on, food_key").eq("scope_id", scope).limit(80),
      groceryList(ctx.a, ctx.userId, ctx.today, range),
    ]);
    const foods = new Map(FOODS.map((f) => [f.key, f]));
    const home = (pantry ?? []).filter((p) => p.quantity == null || Number(p.quantity) > 0).map((p) => {
      const f = p.food_key ? foods.get(p.food_key) : undefined;
      const q = p.quantity == null ? "" : ` ${f ? formatQty(Number(p.quantity), f) : `${p.quantity} ${p.unit}`}`;
      return `${firstWord(p.name)}${q}${p.expires_on ? ` (use by ${p.expires_on})` : ""}`;
    });
    return {
      at_home: home.join(", ") || "nothing recorded",
      still_to_buy: listSentence(list, 30) || "nothing",
      estimated_cost: list.budget ? `₹${list.budget.amount} for the ${list.budget.priced} items with a price they entered` : "no prices entered",
    };
  },

  async get_recent_health(ctx, { days }) {
    const since = new Date(ctx.now.getTime() - days * 86_400_000).toISOString();
    const [journal, weights, vitals, water] = await Promise.all([
      ctx.a.from("journal_entries").select("kind, logged_at, name, severity, mood, stress, energy, tags").eq("user_id", ctx.userId)
        .in("kind", ["symptom", "mood", "digestion"]).gte("logged_at", since).order("logged_at", { ascending: false }).limit(30),
      ctx.a.from("weight_logs").select("measured_at, weight_kg").eq("user_id", ctx.userId).gte("measured_at", since).order("measured_at").limit(30),
      ctx.a.from("vitals").select("kind, measured_at, value, value2, context").eq("user_id", ctx.userId).gte("measured_at", since).order("measured_at", { ascending: false }).limit(20),
      ctx.a.from("water_logs").select("amount_ml").eq("user_id", ctx.userId).eq("log_date", ctx.today),
    ]);
    const sev = ["", "mild", "moderate", "severe"];
    return {
      symptoms: (journal.data ?? []).filter((e) => e.kind === "symptom").map((e) => `${e.name} (${sev[e.severity ?? 0]}, ${e.logged_at.slice(0, 10)})`),
      moods: (journal.data ?? []).filter((e) => e.kind === "mood").map((e) => `${e.logged_at.slice(0, 10)}: mood ${e.mood}/5${e.stress ? `, stress ${e.stress}/5` : ""}${e.energy ? `, energy ${e.energy}/5` : ""}`),
      digestion: [...new Set((journal.data ?? []).filter((e) => e.kind === "digestion").flatMap((e) => e.tags ?? []))],
      weights: (weights.data ?? []).map((w) => `${w.measured_at.slice(0, 10)}: ${Number(w.weight_kg)} kg`),
      readings: (vitals.data ?? []).map((v) => `${v.measured_at.slice(0, 10)} ${VITAL_META[v.kind as VitalKind].name}: ${Number(v.value)}${v.value2 != null ? `/${Number(v.value2)}` : ""} ${VITAL_META[v.kind as VitalKind].unit}${v.context ? ` (${v.context})` : ""}`),
      water_today_ml: (water.data ?? []).reduce((s, w) => s + w.amount_ml, 0),
      source_note: "Self-reported and device readings; not clinically confirmed.",
    };
  },

  async get_meal_plan(ctx, { date }) {
    const plan = await currentPlan(ctx.a, ctx.userId, date);
    if (!plan) return { date, plan: null, note: "No plan saved for this date." };
    return { date, meals: plan.content.meals.map((m) => ({ slot: m.slot, time: m.time, title: m.title, dishes: m.dishes.map((d) => d.name) })) };
  },
};

// ---- Changing things ----

const WRITERS: { [N in WriteTool]: (ctx: ToolContext, args: Args<N>) => Promise<WriteResult> } = {
  async remember(ctx, { kind, content }) {
    const row = check(await ctx.a.from("ai_memories").insert({ user_id: ctx.userId, kind, content, source: "assistant", confidence: 0.8 }).select("id").single());
    return { output: { saved: true }, summary: `Remembered: ${content}`, undo: [{ table: "ai_memories", id: row.id }] };
  },

  async log_water(ctx, { amount_ml, date }) {
    const day = date && date <= ctx.today && date >= addDays(ctx.today, -2) ? date : ctx.today;
    const row = check(await ctx.a.from("water_logs").insert({ user_id: ctx.userId, amount_ml, log_date: day }).select("id").single());
    const { data } = await ctx.a.from("water_logs").select("amount_ml").eq("user_id", ctx.userId).eq("log_date", day);
    const total = (data ?? []).reduce((s, w) => s + w.amount_ml, 0);
    return { output: { logged_ml: amount_ml, total_today_ml: total }, summary: `Logged ${amount_ml} ml of water (${total} ml ${day === ctx.today ? "today" : `on ${day}`})`, undo: [{ table: "water_logs", id: row.id }] };
  },

  async log_weight(ctx, { weight_kg }) {
    const kg = Math.round(weight_kg * 10) / 10;
    const { data: last } = await ctx.a.from("weight_logs").select("weight_kg, measured_at").eq("user_id", ctx.userId).order("measured_at", { ascending: false }).limit(1).maybeSingle();
    const row = check(await ctx.a.from("weight_logs").insert({ user_id: ctx.userId, weight_kg: kg, provenance: "self_reported", source_app: "assistant" }).select("id").single());
    const change = last ? Math.round((kg - Number(last.weight_kg)) * 10) / 10 : null;
    return {
      output: { logged_kg: kg, change_since_last_kg: change, last_date: last?.measured_at?.slice(0, 10) ?? null, note: "Daily weight varies by 1-2 kg with water and food; the trend matters." },
      summary: `Logged weight ${kg} kg`,
      undo: [{ table: "weight_logs", id: row.id }],
    };
  },

  async log_food(ctx, { description, meal_slot, date, confirm }) {
    ctx.status("Working out the nutrition…");
    const est = await estimateFood(ctx.a, ctx.userId, { text: description, mealSlot: meal_slot });
    if (!est.items.length) return { output: { error: "Couldn't recognise that food. Ask them to describe it differently or log it in the Log tab." }, summary: "", pending: true };
    const lines = est.items.map((i) => `${firstWord(i.name)} ${i.household_measure || `${i.amount} ${i.unit}`}: ${Math.round(i.nutrients.kcal)} kcal`);
    const totals = { kcal: Math.round(est.totals.kcal), protein_g: Math.round(est.totals.protein_g), carbs_g: Math.round(est.totals.carbs_g), fat_g: Math.round(est.totals.fat_g) };
    if (!confirm) {
      return {
        pending: true, summary: "",
        output: { estimate: lines, totals, confidence: est.overall_confidence, question: est.clarifying_question, next: "Show this briefly and ask whether to log it. Log only after they agree (confirm=true)." },
      };
    }
    const day = date && date <= ctx.today && date >= addDays(ctx.today, -2) ? date : ctx.today;
    const row = check(await ctx.a.from("food_logs").insert({
      user_id: ctx.userId, log_date: day, meal_slot, input_method: "text", description: description.slice(0, 300),
      items: est.items, kcal: est.totals.kcal, protein_g: est.totals.protein_g, carbs_g: est.totals.carbs_g, fat_g: est.totals.fat_g, fibre_g: est.totals.fibre_g,
      provenance: "ai_estimate", ai_confidence: est.overall_confidence, corrected: false,
    }).select("id").single());
    return { output: { logged: true, totals }, summary: `Logged ${meal_slot.replace("_", " ")}: ${description.slice(0, 60)} (${totals.kcal} kcal)`, undo: [{ table: "food_logs", id: row.id }] };
  },

  async log_vital(ctx, { kind, value, value2, context }) {
    // Unit slips the model might pass through: Fahrenheit and mmol/L.
    let v = value;
    if (kind === "temperature" && v > 50) v = Math.round(((v - 32) * 5) / 9 * 10) / 10;
    if (kind === "glucose" && v < 35) v = Math.round(v * 18.016);
    const ctxOk = kind === "glucose" ? ["fasting", "before_meal", "after_meal", "random", "bedtime"] : kind === "heart_rate" ? ["resting", "after_exercise"] : [];
    const c = context && ctxOk.includes(context) ? context : null;
    if (kind === "bp" && value2 == null) return { output: { error: "Blood pressure needs both numbers, like 128/82." }, summary: "", pending: true };
    const res = await ctx.a.from("vitals").insert({
      user_id: ctx.userId, kind, measured_at: ctx.now.toISOString(), value: v, value2: kind === "bp" ? value2 : null, context: c, provenance: "self_reported", source: "assistant",
    }).select("id").single();
    if (res.error) return { output: { error: "That reading is outside the possible range. Ask them to check the number." }, summary: "", pending: true };
    const a = assessReading({ kind, value: v, value2: kind === "bp" ? value2 : undefined, context: c ?? undefined } as never);
    const meta = VITAL_META[kind];
    const shown = `${v}${kind === "bp" ? `/${value2}` : ""} ${meta.unit}`;
    return {
      output: { logged: `${meta.name} ${shown}`, assessment: a.label, advice: a.message, level: a.level, note: "Repeat the advice exactly. Don't diagnose." },
      summary: `Logged ${meta.name.toLowerCase()} ${shown}${a.level !== "normal" ? ` (${a.label.toLowerCase()})` : ""}`,
      undo: [{ table: "vitals", id: res.data.id }],
      urgent: a.level === "urgent" && a.message ? `${meta.name} ${shown}: ${a.message}` : undefined,
    };
  },

  async log_workout(ctx, { title, kind, duration_min, rpe }) {
    const row = check(await ctx.a.from("workout_logs").insert({ user_id: ctx.userId, performed_on: ctx.today, kind, title, duration_min, rpe: rpe ?? null, items: [] }).select("id").single());
    return { output: { logged: true }, summary: `Logged ${title} (${duration_min} min)`, undo: [{ table: "workout_logs", id: row.id }] };
  },

  async add_to_grocery_list(ctx, { items }) {
    const added = await addToList(ctx.a, ctx.userId, items.map((i) => ({ name: i.name, qty: i.qty ?? null, unit: i.unit ?? null })), "assistant");
    return { output: { added }, summary: `Added to the grocery list: ${added.join(", ")}` };
  },

  async mark_at_home(ctx, { items }) {
    const r = await markAtHome(ctx.a, ctx.userId, items.map((i) => ({ name: i.name, qty: i.qty ?? null, unit: i.unit ?? null })), "assistant");
    return { output: r, summary: r.done.length ? `Marked at home: ${r.done.join(", ")}` : "Nothing marked at home" };
  },

  async create_reminder(ctx, { title, time, repeat, date, kind }) {
    let day: string | null = null;
    if (repeat === "once") {
      day = date ?? (zonedToUtc(ctx.today, time, ctx.tz) > ctx.now ? ctx.today : addDays(ctx.today, 1));
      if (day < ctx.today || day > addDays(ctx.today, 365)) return { output: { error: "Pick a date within the next year." }, summary: "", pending: true };
    }
    const schedule = { times: [time], ...(day ? { date: day } : {}) };
    const next = nextFireAt(schedule, ctx.tz, ctx.now);
    if (!next) return { output: { error: "That time has already passed." }, summary: "", pending: true };
    const { count } = await ctx.a.from("reminders").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId).eq("enabled", true);
    if ((count ?? 0) >= 40) return { output: { error: "They already have 40 reminders. Ask them to tidy up in Reminders first." }, summary: "", pending: true };
    const row = check(await ctx.a.from("reminders").insert({ user_id: ctx.userId, kind, title, schedule, enabled: true, next_fire_at: next.toISOString() }).select("id").single());
    const when = `${day ? (day === ctx.today ? "today" : day === addDays(ctx.today, 1) ? "tomorrow" : day) : "every day"} at ${time}`;
    return { output: { created: true, when }, summary: `Reminder "${title}" ${when}`, undo: [{ table: "reminders", id: row.id }] };
  },

  async create_meal_plan(ctx, { date, days, notes, use_whats_at_home, replace_existing }) {
    const existing = await currentPlan(ctx.a, ctx.userId, date);
    if (existing && !replace_existing) {
      return { pending: true, summary: "", output: { needs_confirmation: true, existing: existing.content.meals.map((m) => m.title), next: "A plan already exists for this date. Ask whether to replace it." } };
    }
    let atHome: string | null = null;
    if (use_whats_at_home) {
      const k = await READERS.get_kitchen(ctx, { range: "today" }) as { at_home: string };
      atHome = k.at_home;
    }
    ctx.status("Making your meal plan…");
    const q = await queuePlan(ctx.a, ctx.userId, { date, today: ctx.today, days, notes: notes ?? null, available_ingredients: atHome, origin: "assistant" });
    const state = await waitForPlan(ctx.a, q.task_id, 80_000, ctx.signal);
    if (state === "failed") return { output: { error: "The plan couldn't be made this time. They can try again from Plan." }, summary: "Meal plan failed" };
    if (state === "pending") return { output: { queued: true, note: "Still being made; it will appear in Plan within a few minutes." }, summary: `Meal plan for ${date} is being made` };
    const plan = await currentPlan(ctx.a, ctx.userId, date);
    ctx.status("Checking what's at home…");
    const range = date === ctx.today ? "today" : date === addDays(ctx.today, 1) ? "tomorrow" : "week";
    const list = await groceryList(ctx.a, ctx.userId, ctx.today, range);
    return {
      output: {
        saved: true, date, days, shared_with_household: q.shared,
        meals: plan?.content.meals.map((m) => `${m.time} ${m.title}`) ?? [],
        to_buy: listSentence(list, 25) || "nothing: everything is at home",
        note: "The grocery list updates from the plan automatically, minus what's at home.",
      },
      summary: `Meal plan saved for ${date}${days > 1 ? ` and ${days - 1} more day${days > 2 ? "s" : ""}` : ""}`,
    };
  },
};

/** Undoes an action from the chat: deletes only rows it created, only the person's own. */
export async function undoAction(a: Admin, userId: string, actionId: string): Promise<{ undone: boolean; message: string }> {
  const { data: act } = await a.from("ai_actions").select("id, status, undo, summary, created_at").eq("id", actionId).eq("user_id", userId).maybeSingle();
  if (!act) return { undone: false, message: "That action wasn't found." };
  if (act.status === "undone") return { undone: true, message: "Already undone." };
  const refs = (act.undo as UndoRef[]).filter((r) => (UNDO_TABLES as readonly string[]).includes(r.table));
  if (!refs.length) return { undone: false, message: "This one can't be undone from the chat." };
  if (Date.now() - new Date(act.created_at).getTime() > 7 * 86_400_000) return { undone: false, message: "Actions can be undone for 7 days. Change it in the app instead." };
  for (const r of refs) {
    const { error } = await a.from(r.table).delete().eq("id", r.id).eq("user_id", userId);
    if (error) return { undone: false, message: "Couldn't undo that. Try again." };
  }
  await a.from("ai_actions").update({ status: "undone", undone_at: new Date().toISOString() }).eq("id", act.id);
  return { undone: true, message: `Undone: ${act.summary}` };
}

export const nowLabel = (now: Date, tz: string) => localTime(now, tz);
