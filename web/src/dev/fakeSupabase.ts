// DEV-ONLY design preview: an in-memory stand-in for the Supabase client with
// sample data, so every signed-in screen can be reviewed without a real account.
// Used only by `npm run dev:preview` (Vite mode "design-preview"); production
// builds never include this file. The sample data is clearly fictional.
import { addDays } from "@core/time.ts";

const ME = "00000000-0000-4000-8000-00000000000a";
const PARTNER = "00000000-0000-4000-8000-00000000000b";
const HOUSE = "00000000-0000-4000-8000-0000000000aa";
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const d = (n: number) => addDays(today, n);
const iso = (date: string, hhmm = "08:00") => new Date(`${date}T${hhmm}:00+05:30`).toISOString();

const plan = (date: string) => ({
  id: `plan-${date}`, plan_date: date, household_id: HOUSE, owner_id: ME, member_ids: [ME, PARTNER], origin: "agent", status: "ready",
  rationale: "Protein-forward breakfasts and a lighter dinner keep you both on track, with ragi for fibre and curd for calcium.",
  content: {
    rationale: "Protein-forward breakfasts and a lighter dinner keep you both on track.",
    meals: [
      { slot: "breakfast", time: "08:00", title: "Ragi dosa with peanut chutney", dishes: [{ name: "Ragi dosa", portions: [{ member_id: ME, ingredients: [{ food_key: "ragi", amount: 60 }], serving_hint: "2 dosas" }, { member_id: PARTNER, ingredients: [{ food_key: "ragi", amount: 45 }], serving_hint: "1½ dosas" }] }] },
      { slot: "lunch", time: "13:00", title: "Rice, dal and beans poriyal", dishes: [{ name: "Toor dal", portions: [{ member_id: ME, ingredients: [{ food_key: "toor_dal", amount: 40 }], serving_hint: "1 katori" }] }, { name: "Rice", portions: [{ member_id: ME, ingredients: [{ food_key: "rice_raw", amount: 60 }], serving_hint: "1 cup cooked" }] }] },
      { slot: "evening", time: "17:00", title: "Roasted chana and buttermilk", dishes: [{ name: "Roasted chana", portions: [{ member_id: ME, ingredients: [{ food_key: "chana_dal", amount: 30 }], serving_hint: "a handful" }] }] },
      { slot: "dinner", time: "20:00", title: "Chicken curry with jowar roti", dishes: [{ name: "Jowar roti", portions: [{ member_id: ME, ingredients: [{ food_key: "jowar", amount: 60 }], serving_hint: "2 rotis" }] }] },
    ],
  },
  member_totals: {}, created_at: iso(d(-1), "21:00"),
});

const weights = Array.from({ length: 40 }, (_, i) => ({ id: `w${i}`, user_id: ME, measured_at: iso(d(-39 + i), "07:00"), weight_kg: +(86 - i * 0.06 + Math.sin(i) * 0.4).toFixed(1), body_fat_pct: null, provenance: "self_reported", source_app: null }))
  .filter((_, i) => i % 3 === 0);

const habits = ["hydration", "walk_after_meal", "half_plate_veg", "quiz", "logged_meals", "home_cooked", "breathing"];
const checkins = Array.from({ length: 16 }, (_, i) => ({ id: `c${i}`, user_id: ME, checkin_date: d(-[1, 1, 2, 3, 3, 4, 6, 7, 8, 9, 11, 12, 13, 15, 16, 18][i]), habit: habits[i % habits.length] }));

const store: Record<string, Record<string, unknown>[]> = {
  profiles: [{ id: ME, display_name: "Asha Rao", sex: "female", date_of_birth: "1999-04-02", height_cm: 163, timezone: "Asia/Kolkata", activity_level: "light", diet_type: "nonveg", likes: [], dislikes: [], allergies: [], wake_time: "06:30", sleep_time: "22:30", lunch_at_work: true, steps_target: 8000, onboarded_at: iso(d(-30)) }],
  user_settings: [{ user_id: ME, auto_plan: true, plan_prep_time: "21:00", daily_summary: true, weekly_report: true, quiet_start: "22:30", quiet_end: "06:30", ai_monthly_budget_usd: 15, gamification: true }],
  goals: [{ id: "g1", user_id: ME, goal_type: "lose", start_weight_kg: 86, target_weight_kg: 72, preferred_rate_kg_week: 0.5, started_on: d(-40), active: true }],
  consents: ["terms", "health_data", "ai_processing", "partner_sharing", "wearable_sync"].map((kind) => ({ user_id: ME, kind, granted: true, created_at: iso(d(-30)) })),
  food_logs: [
    { id: "f1", user_id: ME, log_date: today, meal_slot: "breakfast", description: "Ragi dosa, peanut chutney", kcal: 410, protein_g: 14, carbs_g: 58, fat_g: 13, fibre_g: 8, provenance: "self_reported", items: [], created_at: iso(today, "08:20") },
    { id: "f2", user_id: ME, log_date: today, meal_slot: "lunch", description: "Rice, dal, beans poriyal, curd", kcal: 620, protein_g: 24, carbs_g: 92, fat_g: 15, fibre_g: 10, provenance: "self_reported", items: [], created_at: iso(today, "13:15") },
  ],
  water_logs: [1, 2, 3, 4, 5].map((i) => ({ id: `wa${i}`, user_id: ME, amount_ml: 250, log_date: today })),
  meal_plans: [plan(today), plan(d(1))],
  weight_logs: weights,
  wearable_daily: [
    ...Array.from({ length: 8 }, (_, i) => ({ user_id: ME, date: d(-7 + i), metric: "steps", value: 5200 + i * 410, source_apps: ["com.sec.android.app.shealth"], synced_at: iso(today) })),
    { user_id: ME, date: today, metric: "resting_hr", value: 64, source_apps: [], synced_at: iso(today) },
  ],
  sleep_sessions: [{ id: "s1", user_id: ME, sleep_date: today, asleep_minutes: 432, start_at: iso(d(-1), "23:00"), end_at: iso(today, "06:40"), stages: null }],
  exercise_sessions: [],
  wearable_sync_status: [{ user_id: ME, last_sync_at: iso(today, "07:45"), denied: [] }],
  reminders: [
    { id: "r1", user_id: ME, kind: "water", title: "Water break", enabled: true, schedule: { times: ["15:00"] }, next_fire_at: iso(today, "15:00") },
    { id: "r2", user_id: ME, kind: "walk", title: "Evening walk together", enabled: true, schedule: { times: ["18:30"] }, next_fire_at: iso(today, "18:30") },
    { id: "r3", user_id: ME, kind: "meal", title: "Dinner", enabled: true, schedule: { times: ["20:00"] }, next_fire_at: iso(today, "20:00") },
  ],
  notifications: [{ id: "n1", user_id: ME, kind: "plan", title: "Tomorrow's plan is ready", body: "Ragi dosa, rice and dal, chicken curry.", url: "/plan", status: "sent", read_at: null, created_at: iso(d(-1), "21:00"), skip_reason: null }],
  daily_summaries: [{ user_id: ME, summary_date: d(-1), content: { note: { headline: "Yesterday you hit your protein target and walked 7,800 steps.", went_well: [], to_improve: [], tomorrow_focus: ["Add a glass of water before lunch", "Keep dinner before 8:30 pm"] } } }],
  weekly_reports: [],
  medical_documents: [],
  document_analyses: [],
  lab_results: [],
  health_conditions: [],
  medications: [],
  ai_memories: [{ id: "m1", user_id: ME, kind: "preference", content: "Prefers ragi dosa to oats for breakfast.", source: "assistant", created_at: iso(d(-5)), active: true }],
  ai_usage: [],
  ai_conversations: [],
  ai_messages: [],
  device_links: [],
  saved_meals: [],
  foods: [],
  habit_checkins: checkins,
  mindful_sessions: [{ id: "ms1", user_id: ME, seconds: 120 }, { id: "ms2", user_id: ME, seconds: 180 }],
  achievements: [{ user_id: ME, badge: "first_step", earned_at: iso(d(-18)) }, { user_id: ME, badge: "hydrated_3", earned_at: iso(d(-9)) }, { user_id: ME, badge: "together", earned_at: iso(d(-3)) }],
  couple_challenges: [{ id: "cc1", household_id: HOUSE, kind: "walk_together", title: "Walk together", target: 5, starts_on: d(-3), ends_on: d(3), created_by: ME }],
  couple_challenge_entries: [
    { id: "e1", challenge_id: "cc1", user_id: ME, entry_date: d(-3), note: null },
    { id: "e2", challenge_id: "cc1", user_id: PARTNER, entry_date: d(-2), note: null },
    { id: "e3", challenge_id: "cc1", user_id: ME, entry_date: d(-1), note: null },
  ],
  encouragements: [{ id: "en1", household_id: HOUSE, from_user: PARTNER, to_user: ME, emoji: "🚶", message: "Walk with me this evening?", read_at: null, created_at: iso(today, "09:10") }],
};

const RPC: Record<string, unknown> = {
  my_household: [
    { household_id: HOUSE, household_name: "Our home", shared_planning: true, member_id: ME, display_name: "Asha Rao", role: "owner", is_me: true, shared_with_me: ["summary"], shared_by_me: ["summary"] },
    { household_id: HOUSE, household_name: "Our home", shared_planning: true, member_id: PARTNER, display_name: "Ravi Rao", role: "member", is_me: false, shared_with_me: ["summary", "activity"], shared_by_me: ["summary"] },
  ],
  ai_spend_this_month: 0,
};

const TARGETS = {
  date: today, targets: { kcal: 1650, protein_g: 95, carbs_g: 190, fat_g: 52, fibre_g: 30, water_ml: 2500 }, source: "adaptive",
  bmr: { value: 1420, methods: [{ name: "Mifflin-St Jeor", value: 1420 }] },
  tdee: { formula: 2100, withWearable: 2150, adaptive: { tdee: 2120, observed: 2120, confidence: 0.7, reason: "" }, used: 2120 },
  calorie: { kcal: 1650, deficit: 470, ratePerWeekKg: 0.43, floorApplied: false, notes: [] }, floor: 1200,
  weight: { latestKg: 83.7, trendKg: 83.9, ratePerWeek: -0.4, bmi: 31.5, plateau: false },
  goal: { goal_type: "lose", target_weight_kg: 72, start_weight_kg: 86, started_on: d(-40) },
};

type Filter = (r: Record<string, unknown>) => boolean;

class Query implements PromiseLike<{ data: unknown; error: null; count?: number }> {
  private filters: Filter[] = [];
  private mode: "select" | "insert" | "update" | "delete" | "upsert" = "select";
  private payload: Record<string, unknown>[] = [];
  private patch: Record<string, unknown> = {};
  private one: "single" | "maybe" | null = null;
  private max: number | null = null;
  constructor(private table: string) {}
  select() { return this; }
  insert(v: Record<string, unknown> | Record<string, unknown>[]) { this.mode = "insert"; this.payload = (Array.isArray(v) ? v : [v]).map((r) => ({ id: `new-${Math.random().toString(36).slice(2)}`, created_at: new Date().toISOString(), ...r })); return this; }
  upsert(v: Record<string, unknown> | Record<string, unknown>[]) { return this.insert(v); }
  update(v: Record<string, unknown>) { this.mode = "update"; this.patch = v; return this; }
  delete() { this.mode = "delete"; return this; }
  eq(k: string, v: unknown) { this.filters.push((r) => r[k] === v); return this; }
  neq(k: string, v: unknown) { this.filters.push((r) => r[k] !== v); return this; }
  gte(k: string, v: string) { this.filters.push((r) => String(r[k]) >= v); return this; }
  lte(k: string, v: string) { this.filters.push((r) => String(r[k]) <= v); return this; }
  in(k: string, v: unknown[]) { this.filters.push((r) => v.includes(r[k])); return this; }
  contains(k: string, v: unknown[]) { this.filters.push((r) => Array.isArray(r[k]) && v.every((x) => (r[k] as unknown[]).includes(x))); return this; }
  or() { return this; }
  is() { return this; }
  not() { return this; }
  ilike() { return this; }
  order() { return this; }
  range() { return this; }
  limit(n: number) { this.max = n; return this; }
  single() { this.one = "single"; return this; }
  maybeSingle() { this.one = "maybe"; return this; }
  private run() {
    const rows = (store[this.table] ??= []);
    if (this.mode === "insert") { rows.push(...this.payload); return this.shape(this.payload); }
    const hit = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.mode === "update") { hit.forEach((r) => Object.assign(r, this.patch)); return this.shape(hit); }
    if (this.mode === "delete") { store[this.table] = rows.filter((r) => !hit.includes(r)); return this.shape(hit); }
    return this.shape(this.max != null ? hit.slice(0, this.max) : hit);
  }
  private shape(rows: Record<string, unknown>[]) {
    const data = this.one ? rows[0] ?? null : rows;
    return { data, error: null, count: rows.length };
  }
  then<A, B>(ok?: ((v: { data: unknown; error: null; count?: number }) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return new Promise<{ data: unknown; error: null; count?: number }>((res) => setTimeout(() => res(this.run()), 120)).then(ok, bad);
  }
}

const session = { access_token: "preview", user: { id: ME, email: "asha@example.com" } };
const channel = { on() { return channel; }, subscribe() { return channel; } };

export const supabase = {
  auth: {
    getSession: async () => ({ data: { session } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => ({ error: null }),
    signInWithPassword: async () => ({ data: { session }, error: null }),
    signUp: async () => ({ data: {}, error: null }),
    resetPasswordForEmail: async () => ({ error: null }),
    updateUser: async () => ({ error: null }),
  },
  from: (t: string) => new Query(t),
  rpc: async (name: string) => ({ data: RPC[name] ?? null, error: null }),
  functions: {
    invoke: async (name: string) => (name === "targets" ? { data: TARGETS, error: null } : { data: null, error: new Error("Not available in the design preview") }),
  },
  storage: { from: () => ({ upload: async () => ({ error: null }), createSignedUrl: async () => ({ data: { signedUrl: "#" } }), download: async () => ({ data: null }) }) },
  channel: () => channel,
  removeChannel: async () => undefined,
};
