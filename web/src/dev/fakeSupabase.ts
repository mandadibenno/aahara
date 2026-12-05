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
      { slot: "lunch", time: "13:00", title: "Rice, dal and beans poriyal", dishes: [{ name: "Toor dal", portions: [{ member_id: ME, ingredients: [{ food_key: "toor_dal", amount: 40 }], serving_hint: "1 katori" }] }, { name: "Rice", portions: [{ member_id: ME, ingredients: [{ food_key: "rice_raw", amount: 60 }], serving_hint: "1 cup cooked" }] }, { name: "Beans poriyal", portions: [{ member_id: ME, ingredients: [{ food_key: "beans", amount: 100 }, { food_key: "curd", amount: 100 }], serving_hint: "1 katori" }] }] },
      { slot: "evening", time: "17:00", title: "Roasted chana and buttermilk", dishes: [{ name: "Roasted chana", portions: [{ member_id: ME, ingredients: [{ food_key: "chana_dal", amount: 30 }], serving_hint: "a handful" }] }] },
      { slot: "dinner", time: "20:00", title: "Chicken curry with jowar roti", dishes: [{ name: "Jowar roti", portions: [{ member_id: ME, ingredients: [{ food_key: "jowar", amount: 60 }], serving_hint: "2 rotis" }] }, { name: "Chicken curry", portions: [{ member_id: ME, ingredients: [{ food_key: "chicken", amount: 150 }, { food_key: "onion", amount: 60 }, { food_key: "tomato", amount: 60 }, { food_key: "oil", amount: 8 }], serving_hint: "1 bowl" }, { member_id: PARTNER, ingredients: [{ food_key: "chicken", amount: 120 }, { food_key: "onion", amount: 50 }, { food_key: "tomato", amount: 50 }, { food_key: "oil", amount: 6 }], serving_hint: "1 bowl" }] }] },
    ],
  },
  member_totals: {}, created_at: iso(d(-1), "21:00"),
});

const weights = Array.from({ length: 40 }, (_, i) => ({ id: `w${i}`, user_id: ME, measured_at: iso(d(-39 + i), "07:00"), weight_kg: +(86 - i * 0.06 + Math.sin(i) * 0.4).toFixed(1), body_fat_pct: null, provenance: "self_reported", source_app: null }))
  .filter((_, i) => i % 3 === 0);

const habits = ["hydration", "walk_after_meal", "half_plate_veg", "quiz", "logged_meals", "home_cooked", "breathing"];
const checkins = Array.from({ length: 16 }, (_, i) => ({ id: `c${i}`, user_id: ME, checkin_date: d(-[1, 1, 2, 3, 3, 4, 6, 7, 8, 9, 11, 12, 13, 15, 16, 18][i]), habit: habits[i % habits.length] }));

const store: Record<string, Record<string, unknown>[]> = {
  profiles: [{ id: ME, display_name: "Asha Rao", sex: "female", date_of_birth: "1999-04-02", height_cm: 163, timezone: "Asia/Kolkata", language: "en", life_stage: "none", health_focus: [], sleep_quality: null, stress_level: null, smoking: null, alcohol: null, work_pattern: null, health_profile_at: null, activity_level: "light", diet_type: "nonveg", likes: [], dislikes: [], allergies: [], wake_time: "06:30", sleep_time: "22:30", lunch_at_work: true, steps_target: 8000, onboarded_at: iso(d(-30)) }],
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
  pantry_items: [
    { id: "p1", scope_id: HOUSE, food_key: "rice_raw", name: "Rice, white (sona masoori), raw", quantity: 4000, unit: "g", expires_on: null, price_per_unit: 62, price_updated_at: iso(d(-6)), source: "purchase", updated_at: iso(d(-6)) },
    { id: "p2", scope_id: HOUSE, food_key: "toor_dal", name: "Toor dal (kandi pappu)", quantity: 120, unit: "g", expires_on: null, price_per_unit: 160, price_updated_at: iso(d(-6)), source: "purchase", updated_at: iso(d(-6)) },
    { id: "p3", scope_id: HOUSE, food_key: "curd", name: "Curd (perugu), from toned milk", quantity: 400, unit: "g", expires_on: d(1), price_per_unit: null, price_updated_at: null, source: "manual", updated_at: iso(d(-1)) },
    { id: "p4", scope_id: HOUSE, food_key: "oil", name: "Cooking oil", quantity: null, unit: "ml", expires_on: null, price_per_unit: null, price_updated_at: null, source: "manual", updated_at: iso(d(-9)) },
    { id: "p5", scope_id: HOUSE, food_key: null, name: "Garam masala", quantity: null, unit: "g", expires_on: null, price_per_unit: null, price_updated_at: null, source: "manual", updated_at: iso(d(-9)) },
  ],
  grocery_items: [
    { id: "gi1", scope_id: HOUSE, origin: "manual", food_key: null, name: "Dish soap", section: "other", status: "open", quantity: 1, unit: "pc", source: "app", created_at: iso(d(-1)) },
    { id: "gi2", scope_id: HOUSE, origin: "manual", food_key: "banana", name: "Banana", section: "fruits", status: "open", quantity: 720, unit: "g", source: "alexa", created_at: iso(d(-1)) },
  ],
  kitchen_events: [],
  daily_summaries: [{ user_id: ME, summary_date: d(-1), content: { note: { headline: "Yesterday you hit your protein target and walked 7,800 steps.", went_well: [], to_improve: [], tomorrow_focus: ["Add a glass of water before lunch", "Keep dinner before 8:30 pm"] } } }],
  weekly_reports: [],
  vitals: [
    ...[[-6, 138, 88], [-5, 134, 86], [-4, 141, 90], [-3, 132, 84], [-2, 136, 87], [-1, 129, 83], [0, 127, 82]].map(([n, sys, dia]) => ({ id: `bp${n}`, user_id: ME, kind: "bp", measured_at: iso(d(n), "07:15"), value: sys, value2: dia, context: null, note: n === -4 ? "After a rushed morning" : null, provenance: "self_reported", source: "app", external_id: null })),
    ...[[-5, 108], [-3, 102], [-1, 97]].map(([n, v]) => ({ id: `gl${n}`, user_id: ME, kind: "glucose", measured_at: iso(d(n), "06:50"), value: v, value2: null, context: "fasting", note: null, provenance: "self_reported", source: "app", external_id: null })),
    { id: "spo-1", user_id: ME, kind: "spo2", measured_at: iso(d(-1), "22:10"), value: 97, value2: null, context: null, note: null, provenance: "wearable", source: "Health Connect", external_id: "hc-demo-1" },
  ],
  journal_entries: [
    { id: "je1", user_id: ME, kind: "symptom", logged_at: iso(d(-2), "15:30"), name: "Headache", severity: 2, mood: null, stress: null, energy: null, stool: null, flow: null, tags: [], note: "Skipped lunch", provenance: "self_reported", source: "app" },
    { id: "je2", user_id: ME, kind: "mood", logged_at: iso(d(-1), "21:00"), name: null, severity: null, mood: 4, stress: 2, energy: 3, stool: null, flow: null, tags: [], note: null, provenance: "self_reported", source: "app" },
    { id: "je3", user_id: ME, kind: "digestion", logged_at: iso(today, "07:40"), name: null, severity: null, mood: null, stress: null, energy: null, stool: 4, flow: null, tags: ["Bloating"], note: null, provenance: "self_reported", source: "app" },
  ],
  medical_documents: [
    { id: "doc3", user_id: ME, file_name: "thyroid-recheck.jpg", mime_type: "image/jpeg", doc_type: "other", report_date: null, lab_name: null, name_on_report: null, status: "processing", progress: "checking", error: null, created_at: iso(today, "09:10"), storage_path: `${ME}/doc3.jpg` },
    { id: "doc2", user_id: ME, file_name: "annual-checkup.pdf", mime_type: "application/pdf", doc_type: "lab_report", report_date: d(-30), lab_name: "Sample Diagnostics (fictional)", name_on_report: "Demo User", status: "analyzed", progress: null, error: null, created_at: iso(d(-29)), storage_path: `${ME}/doc2.pdf` },
    { id: "doc1", user_id: ME, file_name: "last-year.pdf", mime_type: "application/pdf", doc_type: "lab_report", report_date: d(-395), lab_name: "Sample Diagnostics (fictional)", name_on_report: "Demo User", status: "analyzed", progress: null, error: null, created_at: iso(d(-394)), storage_path: `${ME}/doc1.pdf` },
  ],
  document_analyses: [
    { id: "an2", document_id: "doc2", user_id: ME, model: "sample", summary: "Sample report for the design preview. Sugar control has improved since last year but HbA1c is still a little above range. Uric acid is high. Thyroid and cholesterol are within range.", findings: [{ title: "HbA1c slightly high", explanation: "5.9% is in the prediabetes range.", severity: "watch" }, { title: "Uric acid high", explanation: "7.8 mg/dL is above the range on the report.", severity: "watch" }], dietary_implications: [{ finding: "HbA1c", suggestion: "Choose millets and dal over white rice at dinner." }], questions_for_doctor: ["Should I repeat HbA1c in 3 months?", "Is my uric acid level a concern given no joint pain?"], trends: [{ code: "hba1c", label: "HbA1c", previous: 6.3, current: 5.9, change: -0.4, changePct: -6.3 }], extracted: { conditions: [], medications: [], allergies: [] }, max_severity: "watch", name_mismatch: false, created_at: iso(d(-29)) },
  ],
  lab_results: [
    { id: "l1", user_id: ME, document_id: "doc2", test_code: "uric_acid", test_name: "Uric acid", value: 7.8, value_text: null, unit: "mg/dL", ref_low: 3.4, ref_high: 7, ref_text: null, flag: "high", severity: "watch", note: null, collected_on: d(-30), provenance: "clinical_extracted", verified_at: iso(d(-30)) },
    { id: "l2", user_id: ME, document_id: "doc2", test_code: "hba1c", test_name: "HbA1c", value: 5.9, value_text: null, unit: "%", ref_low: null, ref_high: 5.6, ref_text: null, flag: "high", severity: "watch", note: null, collected_on: d(-30), provenance: "clinical_extracted", verified_at: iso(d(-30)) },
    { id: "l3", user_id: ME, document_id: "doc2", test_code: "ldl", test_name: "LDL cholesterol", value: 112, value_text: null, unit: "mg/dL", ref_low: null, ref_high: 130, ref_text: null, flag: "normal", severity: "info", note: null, collected_on: d(-30), provenance: "clinical_extracted", verified_at: iso(d(-30)), corrected: true, original_value: 1.12, original_unit: "mg/dL", original_value_text: null },
    { id: "l4", user_id: ME, document_id: "doc2", test_code: "tsh", test_name: "TSH", value: 2.4, value_text: null, unit: "uIU/mL", ref_low: 0.4, ref_high: 4.5, ref_text: null, flag: "normal", severity: "info", note: null, collected_on: d(-30), provenance: "clinical_extracted", verified_at: iso(d(-30)) },
    { id: "l5", user_id: ME, document_id: "doc2", test_code: "vitamin_d", test_name: "Vitamin D (25-OH)", value: 1.8, value_text: null, unit: "ng/mL", ref_low: 30, ref_high: 100, ref_text: null, flag: "low", severity: "see_doctor", note: null, collected_on: d(-30), provenance: "clinical_extracted", verified_at: null, needs_check: true, check_reason: "1.8 ng/mL is far outside the usual reported values. Check the decimal point." },
    { id: "l6", user_id: ME, document_id: "doc1", test_code: "hba1c", test_name: "HbA1c", value: 6.3, value_text: null, unit: "%", ref_low: null, ref_high: 5.6, ref_text: null, flag: "high", severity: "watch", note: null, collected_on: d(-395), provenance: "clinical_extracted", verified_at: iso(d(-395)) },
    { id: "l7", user_id: ME, document_id: "doc1", test_code: "uric_acid", test_name: "Uric acid", value: 7.1, value_text: null, unit: "mg/dL", ref_low: 3.4, ref_high: 7, ref_text: null, flag: "high", severity: "watch", note: null, collected_on: d(-395), provenance: "clinical_extracted", verified_at: iso(d(-395)) },
    { id: "l8", user_id: ME, document_id: "doc1", test_code: "ldl", test_name: "LDL cholesterol", value: 138, value_text: null, unit: "mg/dL", ref_low: null, ref_high: 130, ref_text: null, flag: "high", severity: "watch", note: null, collected_on: d(-395), provenance: "clinical_extracted", verified_at: iso(d(-395)) },
    { id: "l9", user_id: ME, document_id: "doc1", test_code: "tsh", test_name: "TSH", value: 5.6, value_text: null, unit: "uIU/mL", ref_low: 0.4, ref_high: 4.5, ref_text: null, flag: "high", severity: "watch", note: null, collected_on: d(-395), provenance: "clinical_extracted", verified_at: iso(d(-395)) },
  ],
  fitness_profiles: [{ user_id: ME, goal: "general", experience: "beginner", days_per_week: 3, session_min: 30, equipment: ["dumbbells"], restrictions: [], notes: null, updated_at: iso(d(-10)) }],
  workout_plans: [],
  workout_logs: [
    { id: "wl1", user_id: ME, performed_on: d(-3), plan_id: null, day_key: null, kind: "strength", title: "Full body A", duration_min: 32, rpe: 7, pain: false, pain_area: null, notes: null, created_at: iso(d(-3), "19:00"),
      items: [{ key: "goblet_squat", name: "Goblet squat", sets: [{ reps: 12, weight_kg: 8 }, { reps: 12, weight_kg: 8 }] }, { key: "incline_push_up", name: "Incline push-up", sets: [{ reps: 10 }, { reps: 9 }] }] },
    { id: "wl2", user_id: ME, performed_on: d(-5), plan_id: null, day_key: null, kind: "cardio", title: "Evening walk", duration_min: 40, rpe: 4, pain: false, pain_area: null, notes: null, created_at: iso(d(-5), "19:00"), items: [] },
  ],
  health_conditions: [{ id: "hc1", user_id: ME, name: "Hypothyroidism", status: "active", provenance: "self_reported", notes: null, created_at: iso(d(-380)), updated_at: iso(d(-380)), source_document_id: "doc1" }],
  medications: [{ id: "med1", user_id: ME, name: "Thyronorm", dose: "50 mcg", frequency: "Before breakfast", times: ["07:00:00"], instructions: null, active: true, provenance: "self_reported", start_date: d(-378), end_date: null, source_document_id: null, created_at: iso(d(-20)) }],
  ai_memories: [{ id: "m1", user_id: ME, kind: "preference", content: "Prefers ragi dosa to oats for breakfast.", source: "assistant", created_at: iso(d(-5)), active: true }],
  ai_usage: [],
  app_admins: [{ user_id: ME }],
  ai_routes: ["assistant", "daily_plan", "daily_summary", "weekly_report", "context_summary", "records_search", "analyze_document", "food_photo", "food_text", "food_label", "pantry_photo", "pantry_voice", "grocery_alternatives"]
    .map((task) => ({ task, primary_provider: null, fallback_providers: [], allow_fallback: true, effort: null, enabled: true })),
  ai_prices: [
    { model: "gpt-6-luna", provider: "openai", effective_from: "2026-01-01", input_per_m: 0.1, cached_input_per_m: 0.01, cache_write_per_m: 0.125, output_per_m: 0.5, source: null },
    { model: "gemini-3.8-flash", provider: "gemini", effective_from: "2026-01-01", input_per_m: 0.75, cached_input_per_m: 0.075, cache_write_per_m: 0, output_per_m: 3.75, source: null },
    { model: "gemini-3.8-flash", provider: "gemini", effective_from: "2027-01-01", input_per_m: 1.5, cached_input_per_m: 0.15, cache_write_per_m: 0, output_per_m: 7.5, source: null },
  ],
  ai_alerts: [],
  ai_benchmark_results: [
    ...[["labs_text", "analyze_document"], ["labs_pdf", "analyze_document"], ["meal_plan", "daily_plan"], ["tool_multi", "assistant"], ["telugu", "assistant"]].flatMap(([case_id, task], i) => [
      { id: `bo${i}`, run_id: "run1", case_id, task, provider: "openai", model: "gpt-6-luna", ok: i !== 1, score: i === 1 ? 0.8 : 1, latency_ms: 1400 + i * 300, first_token_ms: case_id === "telugu" ? 620 : null, input_tokens: 900, output_tokens: 400, reasoning_tokens: 120, cost_usd: 0.0003, error: null, details: { notes: i === 1 ? ["vitamin_d missing", "vitamin_b12 missing"] : [] } },
      { id: `bg${i}`, run_id: "run1", case_id, task, provider: "gemini", model: "gemini-3.8-flash", ok: true, score: 1, latency_ms: 2100 + i * 250, first_token_ms: case_id === "telugu" ? 980 : null, input_tokens: 950, output_tokens: 420, reasoning_tokens: 300, cost_usd: 0.0034, error: null, details: { notes: [] } },
    ]),
  ],
  ai_conversations: [],
  ai_messages: [],
  device_links: [{ id: "dev1", user_id: ME, label: "Galaxy S24", created_at: iso(d(-40)), last_seen_at: iso(today, "07:45"), revoked_at: null, app_version: "0.2.0" }],
  connections: [{ id: "cn1", user_id: ME, provider: "whoop", status: "active", connected_at: iso(d(-12)), last_sync_at: iso(today, "06:10"), last_success_at: iso(today, "06:10"), last_error: null }],
  sync_runs: [
    { id: "sr1", user_id: ME, source: "health_connect", trigger: "device", status: "ok", started_at: iso(today, "07:45"), records_in: 64, stored: 61, duplicates: 2, lower_priority: 1, dropped: 0, error: null },
    { id: "sr2", user_id: ME, source: "whoop", trigger: "scheduled", status: "ok", started_at: iso(today, "06:10"), records_in: 18, stored: 18, duplicates: 0, lower_priority: 0, dropped: 0, error: null },
    { id: "sr3", user_id: ME, source: "whoop", trigger: "scheduled", status: "error", started_at: iso(d(-1), "21:10"), records_in: 0, stored: 0, duplicates: 0, lower_priority: 0, dropped: 0, error: "WHOOP asked Ojas to slow down. It will try again later." },
    { id: "sr4", user_id: ME, source: "health_connect", trigger: "device", status: "partial", started_at: iso(d(-1), "19:30"), records_in: 70, stored: 66, duplicates: 3, lower_priority: 0, dropped: 1, error: "1 value was out of range and ignored" },
  ],
  saved_meals: [],
  foods: [
    { id: "fd1", key: "u_demo_pappu", owner_id: ME, name: "Amma's tomato pappu", aliases: [], category: "dish", unit: "pc", grams_per_piece: 250, cooked_factor: null, kcal: 214, protein_g: 11.2, carbs_g: 28.6, fat_g: 5.4, fibre_g: 4.9, diet: "veg", allergens: ["milk"], source: "Your recipe", kind: "dish", barcode: null, brand: null, sugar_g: null, salt_g: null,
      recipe: { servings: 4, cooked_weight_g: 1000, ingredients: [{ food_key: "toor_dal", amount: 200 }, { food_key: "tomato", amount: 200 }, { food_key: "onion", amount: 80 }, { food_key: "ghee", amount: 15 }], steps: ["Pressure-cook dal with tomato and turmeric.", "Temper with ghee, mustard and curry leaves."] } },
    { id: "fd2", key: "u_demo_oats", owner_id: ME, name: "Masala oats (sample)", aliases: ["Sample brand"], category: "snack", unit: "g", grams_per_piece: null, cooked_factor: null, kcal: 389, protein_g: 11, carbs_g: 61, fat_g: 8, fibre_g: 9.5, diet: "veg", allergens: ["gluten", "wheat"], source: "Open Food Facts / label", kind: "ingredient", barcode: "0000000000017", brand: "Sample brand", sugar_g: 3, salt_g: 2, recipe: null },
  ],
  kitchen_settings: [{ scope_id: HOUSE, weekly_budget_inr: 2500, updated_by: ME }],
  habit_checkins: checkins,
  mindful_sessions: [{ id: "ms1", user_id: ME, seconds: 120 }, { id: "ms2", user_id: ME, seconds: 180 }],
  achievements: [{ user_id: ME, badge: "first_step", earned_at: iso(d(-18)) }, { user_id: ME, badge: "hydrated_3", earned_at: iso(d(-9)) }, { user_id: ME, badge: "together", earned_at: iso(d(-3)) }],
  couple_challenges: [{ id: "cc1", household_id: HOUSE, kind: "walk_together", title: "Walk together", target: 5, starts_on: d(-3), ends_on: d(3), created_by: ME }],
  couple_challenge_entries: [
    { id: "e1", challenge_id: "cc1", user_id: ME, entry_date: d(-3), note: null },
    { id: "e2", challenge_id: "cc1", user_id: PARTNER, entry_date: d(-2), note: null },
    { id: "e3", challenge_id: "cc1", user_id: ME, entry_date: d(-1), note: null },
  ],
  places: [
    { id: "pl-home", user_id: ME, name: "Home", kind: "home", lat: 17.4486, lng: 78.3908, radius_m: 150, active: true, created_at: iso(d(-20)) },
    { id: "pl-office", user_id: ME, name: "Office", kind: "office", lat: 17.4435, lng: 78.3772, radius_m: 200, active: true, created_at: iso(d(-20)) },
    { id: "pl-gym", user_id: ME, name: "Cult gym", kind: "gym", lat: 17.4501, lng: 78.3855, radius_m: 120, active: true, created_at: iso(d(-20)) },
  ],
  place_visits: [
    { id: "v1", user_id: ME, place_id: "pl-office", arrived_at: iso(today, "09:42"), departed_at: iso(today, "18:05"), source: "geofence", corrected: false, note: null, places: { name: "Office", kind: "office" } },
    { id: "v2", user_id: ME, place_id: "pl-gym", arrived_at: iso(today, "18:20"), departed_at: iso(today, "19:25"), source: "geofence", corrected: false, note: null, places: { name: "Cult gym", kind: "gym" } },
    { id: "v3", user_id: ME, place_id: "pl-home", arrived_at: iso(today, "19:48"), departed_at: null, source: "geofence", corrected: false, note: null, places: { name: "Home", kind: "home" } },
  ],
  user_context: [{ user_id: ME, mode: "home", mode_since: iso(today, "19:48"), place_id: "pl-home", location_paused: false, announcements_paused: false, office_focus: true, voice_language: "en", cooldown_minutes: 45 }],
  hubs: [{ id: "hub1", owner_id: ME, name: "Home hub", local_url: null, alexa_provider: "voicemonkey", recording_paused: false, vision_paused: false, announcements_paused: false, record_mode: "events", retain_days: 7, record_quality: "sub", quiet_start: "22:00", quiet_end: "07:00", last_seen_at: new Date().toISOString(), version: "1.0.0",
    status: { frigate: true, home_assistant: null, mqtt: true, gpu: true, voice: "voicemonkey", storage: { total_bytes: 500e9, free_bytes: 145e9, recordings_bytes: 18.4e9 } } }],
  hub_devices: [
    { id: "cam1", hub_id: "hub1", kind: "camera", external_id: "living_room", name: "Living room", room: "living_room", status: "online", compatible: true, compatibility_note: "H264 1920×1080 @ 15 fps", enabled: true, approved_area: true, last_seen_at: new Date().toISOString() },
    { id: "cam2", hub_id: "hub1", kind: "camera", external_id: "cp_plus", name: "CP Plus (Ezykam)", room: null, status: "offline", compatible: false, compatibility_note: "Camera not reachable (is RTSP/ONVIF switched on in its app?)", enabled: false, approved_area: false, last_seen_at: null },
    { id: "sp1", hub_id: "hub1", kind: "speaker", external_id: "echo-dot-living", name: "Echo Dot living room", room: null, status: "online", compatible: true, compatibility_note: "Voice Monkey device", enabled: true, approved_area: false, last_seen_at: new Date().toISOString() },
  ],
  announcements: [
    { id: "an1", hub_id: "hub1", text: "Welcome home, Asha! Great session at the gym. Dinner tonight is chicken curry with jowar roti.", status: "sent", reason: null, source: "Welcome home", ai_generated: true, created_at: iso(today, "19:49"), sent_at: iso(today, "19:49") },
    { id: "an2", hub_id: "hub1", text: "Good morning! Your breakfast plan is ready.", status: "sent", reason: null, source: "Morning greeting", ai_generated: false, created_at: iso(today, "07:12"), sent_at: iso(today, "07:12") },
    { id: "an3", hub_id: "hub1", text: "It's time for your evening walk together.", status: "skipped", reason: "partner not home", source: "Evening walk together", ai_generated: false, created_at: iso(d(-1), "18:30"), sent_at: null },
  ],
  automation_rules: [
    { id: "r-1", user_id: ME, name: "Welcome home", enabled: true, trigger: { event: "place.arrive", place_kind: "home" }, conditions: [{ type: "time_between", from: "15:00", to: "22:00" }], actions: [{ type: "announce", purpose: "welcome_home" }], priority: "normal", cooldown_minutes: 240, last_run_at: iso(today, "19:48"), created_at: iso(d(-20)) },
    { id: "r-2", user_id: ME, name: "After the gym", enabled: true, trigger: { event: "place.leave", place_kind: "gym" }, conditions: [], actions: [{ type: "notify", purpose: "gym_end" }], priority: "normal", cooldown_minutes: 180, last_run_at: iso(today, "19:25"), created_at: iso(d(-20)) },
    { id: "r-3", user_id: ME, name: "Evening walk together", enabled: true, trigger: { event: "schedule", at: "18:30" }, conditions: [{ type: "partner_home", value: true }, { type: "steps_below", value: 8000 }], actions: [{ type: "announce", purpose: "evening_walk" }], priority: "normal", cooldown_minutes: 1200, last_run_at: null, created_at: iso(d(-20)) },
  ],
  automation_runs: [
    { id: "ru1", user_id: ME, rule_name: "Welcome home", trigger_event: "place.arrive", outcome: "done", reason: null, details: { actions: ["queued for Alexa"] }, created_at: iso(today, "19:48") },
    { id: "ru2", user_id: ME, rule_name: "After the gym", trigger_event: "place.leave", outcome: "done", reason: null, details: { actions: ["phone notification"] }, created_at: iso(today, "19:25") },
    { id: "ru3", user_id: ME, rule_name: "Movement break at work", trigger_event: "still.long", outcome: "skipped", reason: "cooling down", details: {}, created_at: iso(today, "15:10") },
  ],
  home_events: [{ id: "he1", hub_id: "hub1", label: "person", zone: "living_room", started_at: iso(today, "07:11"), ended_at: iso(today, "07:40"), hub_devices: { name: "Living room" } }],
  rep_sessions: [{ id: "rs1", user_id: ME, exercise: "squat", reps: 24, duration_s: 180, started_at: iso(d(-1), "07:30") }],
  voice_links: [],
  encouragements: [{ id: "en1", household_id: HOUSE, from_user: PARTNER, to_user: ME, emoji: "🚶", message: "Walk with me this evening?", read_at: null, created_at: iso(today, "09:10") }],
};

const prov = (provider: string, label: string, model: string, fast: string, tier: string, health: boolean, configured: boolean) =>
  ({ provider, label, enabled: true, model, fast_model: fast, billing_tier: tier, allow_health_data: health, configured, defaults: { model, fast } });
const AI_STATUS = {
  providers: [prov("openai", "OpenAI", "gpt-6-luna", "gpt-6-luna", "paid", false, true), prov("gemini", "Google Gemini", "gemini-3.8-flash", "gemini-3.5-flash-lite", "free", false, true), prov("anthropic", "Anthropic Claude", "claude-opus-5-5", "claude-haiku-5-5", "paid", false, false)],
  settings: { data_mode: "real", auto_route: true, monthly_budget_usd: 50, default_user_budget_usd: 15, hard_stop: true },
  tasks: [
    { task: "assistant", label: "Assistant chat and actions", sensitive: true, critical: false, effort: "low", candidates: [], blocked: [{ provider: "openai", reason: "privacy" }, { provider: "gemini", reason: "privacy" }, { provider: "anthropic", reason: "no_key" }] },
    { task: "food_photo", label: "Food photo estimate", sensitive: false, critical: false, effort: "low", candidates: [{ provider: "gemini", model: "gemini-3.8-flash", why: "default for this kind of task" }, { provider: "openai", model: "gpt-6-luna", why: "fallback (default for this kind of task)" }], blocked: [{ provider: "anthropic", reason: "no_key" }] },
    { task: "analyze_document", label: "Medical report extraction", sensitive: true, critical: true, effort: "medium", candidates: [], blocked: [{ provider: "gemini", reason: "privacy" }, { provider: "openai", reason: "privacy" }, { provider: "anthropic", reason: "no_key" }] },
  ],
  bench: [
    { task: "analyze_document", provider: "gemini", score: 1, ok_rate: 1, latency_ms: 2350, cost_usd: 0.0034, n: 2 },
    { task: "analyze_document", provider: "openai", score: 0.9, ok_rate: 0.5, latency_ms: 1550, cost_usd: 0.0003, n: 2 },
    { task: "assistant", provider: "openai", score: 1, ok_rate: 1, latency_ms: 2600, cost_usd: 0.0003, n: 2 },
    { task: "assistant", provider: "gemini", score: 1, ok_rate: 1, latency_ms: 3100, cost_usd: 0.0034, n: 2 },
  ],
  runs: [{ id: "run1", status: "done", started_at: iso(d(-1), "10:00"), finished_at: iso(d(-1), "10:02"), note: "11 cases" }],
  cases: [{ id: "labs_text", task: "analyze_document", label: "Lab report extraction (text)" }, { id: "labs_pdf", task: "analyze_document", label: "Lab report extraction (PDF)" }, { id: "meal_plan", task: "daily_plan", label: "Meal plan within constraints" }, { id: "tool_multi", task: "assistant", label: "Function calling: two actions" }, { id: "telugu", task: "assistant", label: "Answer in Telugu" }],
};

const RPC: Record<string, unknown> = {
  my_household: [
    { household_id: HOUSE, household_name: "Our home", shared_planning: true, member_id: ME, display_name: "Asha Rao", role: "owner", is_me: true, shared_with_me: ["summary"], shared_by_me: ["summary"] },
    { household_id: HOUSE, household_name: "Our home", shared_planning: true, member_id: PARTNER, display_name: "Ravi Rao", role: "member", is_me: false, shared_with_me: ["summary", "activity"], shared_by_me: ["summary"] },
  ],
  ai_spend_this_month: 0,
  // Design preview only: fictional sizes for the admin storage tab.
  admin_storage_stats: {
    database_bytes: 24_600_000,
    tables: [{ table: "food_logs", bytes: 2_400_000, rows: 3100 }, { table: "ai_usage", bytes: 1_100_000, rows: 412 }, { table: "wearable_daily", bytes: 900_000, rows: 1800 }],
    buckets: [{ bucket: "food-photos", files: 86, bytes: 14_200_000 }, { bucket: "medical-documents", files: 4, bytes: 2_900_000 }],
    by_user: [
      { user_id: ME, name: "Asha Rao", files: 61, bytes: 12_100_000, photo_bytes: 9_200_000, document_bytes: 2_900_000 },
      { user_id: PARTNER, name: "Ravi Rao", files: 29, bytes: 5_000_000, photo_bytes: 5_000_000, document_bytes: 0 },
    ],
  },
  // Design preview only: fictional numbers for the admin AI page.
  admin_ai_stats: {
    totals: { requests: 412, ok: 401, failed: 7, refused: 1, cached: 3, fallbacks: 5, cost: 0.41, list_cost: 0.63, input_tokens: 820000, output_tokens: 190000, reasoning_tokens: 52000, cached_tokens: 310000, avg_latency_ms: 2300, avg_first_token_ms: 780, users: 2 },
    by_model: [
      { provider: "openai", model: "gpt-6-luna", requests: 351, failed: 4, cost: 0.41, list_cost: 0.41, input_tokens: 700000, output_tokens: 150000, reasoning_tokens: 40000, images: 0, documents: 0, avg_latency_ms: 1900, avg_first_token_ms: 700 },
      { provider: "gemini", model: "gemini-3.8-flash", requests: 61, failed: 3, cost: 0, list_cost: 0.22, input_tokens: 120000, output_tokens: 40000, reasoning_tokens: 12000, images: 38, documents: 2, avg_latency_ms: 4600, avg_first_token_ms: null },
    ],
    by_task: [
      { task: "assistant", requests: 290, failed: 3, fallbacks: 4, cost: 0.31, list_cost: 0.31, avg_latency_ms: 1800, providers: "openai" },
      { task: "food_photo", requests: 38, failed: 2, fallbacks: 1, cost: 0, list_cost: 0.15, avg_latency_ms: 4200, providers: "gemini" },
      { task: "daily_plan", requests: 14, failed: 0, fallbacks: 0, cost: 0.06, list_cost: 0.06, avg_latency_ms: 21000, providers: "openai" },
    ],
    by_day: [],
    by_user: [
      { user_id: ME, name: "Asha Rao", requests: 260, cost: 0.27, list_cost: 0.4, active_days: 7 },
      { user_id: PARTNER, name: "Ravi Rao", requests: 152, cost: 0.14, list_cost: 0.23, active_days: 6 },
    ],
    month_to_date: { cost: 0.52, list_cost: 0.81 },
  },
  place_time: [
    { place_id: "pl-office", name: "Office", kind: "office", visits: 1, minutes: 503 },
    { place_id: "pl-gym", name: "Cult gym", kind: "gym", visits: 1, minutes: 65 },
    { place_id: "pl-home", name: "Home", kind: "home", visits: 1, minutes: 40 },
  ],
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

interface KitchenArgs { p_key: string; p_kind: string; p_changes: { food_key: string; name?: string; unit?: string; delta: number; price_per_unit?: number; expires_on?: string | null }[]; p_clear: string[]; p_plan_date: string | null; p_slot: string | null }
/** Same rules as the database function: each key counts once; usage only lowers counted stock. */
function kitchenApply(a: KitchenArgs): boolean {
  if (store.kitchen_events.some((e) => e.key === a.p_key)) return false;
  store.kitchen_events.push({ id: a.p_key, scope_id: HOUSE, key: a.p_key, kind: a.p_kind, plan_date: a.p_plan_date, slot: a.p_slot });
  for (const c of a.p_changes) {
    const row = store.pantry_items.find((p) => p.food_key === c.food_key);
    if (row) {
      if (row.quantity != null) row.quantity = Math.max(0, Number(row.quantity) + c.delta);
      if (c.price_per_unit != null) row.price_per_unit = c.price_per_unit;
      if (c.expires_on) row.expires_on = c.expires_on;
    } else if (a.p_kind !== "usage") {
      store.pantry_items.push({ id: `p-${Math.random().toString(36).slice(2)}`, scope_id: HOUSE, food_key: c.food_key, name: c.name ?? c.food_key, unit: c.unit ?? "g", quantity: Math.max(0, c.delta), price_per_unit: c.price_per_unit ?? null, expires_on: c.expires_on ?? null, source: "purchase", updated_at: new Date().toISOString() });
    }
  }
  store.grocery_items = store.grocery_items.filter((g) => !a.p_clear.includes(String(g.id)));
  return true;
}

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
  private conflict: string[] = [];
  upsert(v: Record<string, unknown> | Record<string, unknown>[], o?: { onConflict?: string }) {
    this.insert(v);
    this.mode = "upsert";
    this.conflict = (o?.onConflict ?? "id").split(",").filter((k) => k !== "scope_id");
    return this;
  }
  update(v: Record<string, unknown>) { this.mode = "update"; this.patch = v; return this; }
  delete() { this.mode = "delete"; return this; }
  eq(k: string, v: unknown) { this.filters.push((r) => r[k] === v); return this; }
  neq(k: string, v: unknown) { this.filters.push((r) => r[k] !== v); return this; }
  gte(k: string, v: string) { this.filters.push((r) => String(r[k]) >= v); return this; }
  lte(k: string, v: string) { this.filters.push((r) => String(r[k]) <= v); return this; }
  lt(k: string, v: string) { this.filters.push((r) => String(r[k]) < v); return this; }
  gt(k: string, v: string) { this.filters.push((r) => String(r[k]) > v); return this; }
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
    if (this.mode === "insert") { rows.push(...this.payload.map((r) => ({ scope_id: HOUSE, ...r }))); return this.shape(this.payload); }
    if (this.mode === "upsert") {
      const out = this.payload.map((p) => {
        const hit = rows.find((r) => this.conflict.every((k) => (k === "id" ? r.id === p.id : r[k] === p[k])));
        if (hit) { const { id: _id, created_at: _c, ...rest } = p; void _id; void _c; return Object.assign(hit, rest); }
        const row = { scope_id: HOUSE, status: "open", ...p };
        rows.push(row);
        return row;
      });
      return this.shape(out);
    }
    const hit = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.mode === "update") { hit.forEach((r) => Object.assign(r, this.patch)); return this.shape(hit); }
    if (this.mode === "delete") { store[this.table] = rows.filter((r) => !hit.includes(r)); return this.shape(hit); }
    return this.shape(this.max != null ? hit.slice(0, this.max) : hit);
  }
  private shape(rows: Record<string, unknown>[]) {
    // Copies, like a real response: callers never share objects with the store.
    const copy = rows.map((r) => structuredClone(r));
    const data = this.one ? copy[0] ?? null : copy;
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
  rpc: async (name: string, args?: Record<string, unknown>) => (name === "kitchen_apply" ? { data: kitchenApply(args as unknown as KitchenArgs), error: null } : { data: RPC[name] ?? null, error: null }),
  functions: {
    invoke: async (name: string, opts?: { body?: { action?: string } }) => {
      if (name === "targets") return { data: TARGETS, error: null };
      if (name === "app-release") return { data: { android: { version: "1.1.3", url: "#apk", page: "#release", size: 3720169, published_at: "2026-12-05T04:30:00Z" } }, error: null };
      if (name === "ai-admin" && opts?.body?.action === "status") return { data: AI_STATUS, error: null };
      if (name === "ai-admin" && opts?.body?.action === "test") return { data: { results: [{ provider: "openai", model: "gpt-6-luna", ok: true, ms: 640, error: null }, { provider: "gemini", model: "gemini-3.5-flash-lite", ok: true, ms: 910, error: null }], missing_keys: ["anthropic"] }, error: null };
      if (name === "assistant" && opts?.body?.action === "undo") return { data: { undone: true, message: "Undone." }, error: null };
      if (name === "connect" && opts?.body?.action === "providers") return { data: { providers: [
        { id: "whoop", name: "WHOOP", provides: ["Recovery, resting heart rate and HRV", "Sleep with stages", "Workouts and day strain"] },
        { id: "oura", name: "Oura", provides: ["Sleep with stages, resting heart rate and HRV", "Readiness and sleep scores", "Steps, calories, workouts and blood oxygen"] },
      ] }, error: null };
      if (name === "connect" && opts?.body?.action === "sync") return { data: { status: "ok", result: { stored: 6, duplicates: 0 } }, error: null };
      if (name === "connect" && opts?.body?.action === "disconnect") return { data: { disconnected: true, revoked: true }, error: null };
      const sample = { barcode: "0000000000024", name: "Ragi biscuits (sample)", brand: "Sample brand", unit: "g", protein_g: 7.5, carbs_g: 66, fat_g: 18, fibre_g: 4, kcal_label: 460, sugar_g: 24, salt_g: 0.7, serving_size: 25, diet: null, allergens: ["gluten", "milk", "wheat"], missing: [] };
      if (name === "records-search") return { data: {
        sources: [
          { id: "lab:l2", kind: "lab", date: d(-30), title: "HbA1c 5.9 %", detail: "high · range up to 5.6 · Sample Diagnostics (fictional)", document_id: "doc2", score: 9 },
          { id: "lab:l6", kind: "lab", date: d(-395), title: "HbA1c 6.3 %", detail: "high · range up to 5.6 · Sample Diagnostics (fictional)", document_id: "doc1", score: 8 },
          { id: "document:doc2", kind: "document", date: d(-30), title: "Sample Diagnostics (fictional)", detail: "lab report · Sugar control has improved since last year", document_id: "doc2", score: 4 },
        ],
        answer: { text: "Your HbA1c was 6.3% last year [2] and 5.9% on your latest report [1], so it has come down but is still above the 5.6% range [3].", citations: [1, 2, 3], answered: true },
        note: null,
      }, error: null };
      if (name === "food-lookup") return { data: { status: "found", draft: sample, warnings: [] }, error: null };
      if (name === "estimate-food" && (opts?.body as { label_photo_path?: string } | undefined)?.label_photo_path) return { data: { draft: { ...sample, barcode: null, diet: "veg" }, warnings: [], unclear: ["salt"] }, error: null };
      if (name === "kitchen" && opts?.body?.action === "alternatives") return { data: { from: "chicken", per_label: "100 g", ai: true, options: [
        { food_key: "paneer", name: "Paneer", amount_label: "140 g", at_home: false, reason: "Same protein, works in a masala gravy" },
        { food_key: "egg", name: "Egg, whole", amount_label: "4 eggs", at_home: false, reason: "Cheapest protein; make an egg curry" },
        { food_key: "chana_dal", name: "Chana dal (senaga pappu)", amount_label: "150 g", at_home: false, reason: "Vegetarian, more fibre" },
      ], not_suggested: [{ food_key: "mutton", name: "Mutton (goat), lean", reason: "Not for your uric acid food rules" }] }, error: null };
      if (name === "kitchen" && opts?.body?.action === "swap") return { data: { days: 2, places: 2, to: "Paneer" }, error: null };
      if (name === "context" && opts?.body?.action === "ask") return { data: { confirmed: ["At the office today: 8 hours 23 minutes.", "Gym visits today: 1, 1 hour 5 minutes in total.", "Steps: 8,070.", "Meals logged: 2."], interpretation: "A full workday and a gym session. A light, protein-rich dinner will help you recover.", range: { label: "today" } }, error: null };
      return { data: null, error: new Error("Not available in the design preview") };
    },
  },
  storage: { from: () => ({ upload: async () => ({ error: null }), createSignedUrl: async () => ({ data: { signedUrl: "#" } }), download: async () => ({ data: null }) }) },
  channel: () => channel,
  removeChannel: async () => undefined,
};
