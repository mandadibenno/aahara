// Row shapes the UI reads (subset of the database schema).
import type { DayPlan, MealSlot } from "@core/planner.ts";
import type { MacroTargets } from "@core/energy.ts";
import type { Nutrients } from "@core/nutrition.ts";

export type Provenance = "clinical" | "clinical_extracted" | "wearable" | "self_reported" | "ai_estimate" | "ai_generated" | "calculated";
export type ShareScope = "summary" | "weight" | "nutrition" | "meal_plan" | "activity" | "sleep" | "heart" | "reports";
export type ConsentKind = "terms" | "health_data" | "ai_processing" | "wearable_sync" | "partner_sharing" | "notifications" | "location_tracking" | "camera_vision" | "voice_assistant" | "face_recognition";

export interface Profile {
  id: string;
  display_name: string;
  sex: "female" | "male" | "unspecified" | null;
  date_of_birth: string | null;
  height_cm: number | null;
  timezone: string;
  activity_level: "sedentary" | "light" | "moderate" | "active" | "very_active";
  diet_type: "vegan" | "veg" | "egg" | "nonveg" | null;
  likes: string[];
  dislikes: string[];
  allergies: string[];
  cuisine_notes: string | null;
  budget_notes: string | null;
  cooking_notes: string | null;
  wake_time: string;
  sleep_time: string;
  work_start: string | null;
  work_end: string | null;
  lunch_at_work: boolean;
  steps_target: number;
  scale_bmr: number | null;
  scale_body_water_kg: number | null;
  onboarded_at: string | null;
  language: "en" | "hi" | "te";
  life_stage: "none" | "pregnant" | "breastfeeding";
  health_focus: string[];
  sleep_quality: "good" | "fair" | "poor" | null;
  stress_level: "low" | "medium" | "high" | null;
  smoking: "never" | "former" | "current" | null;
  alcohol: "none" | "occasional" | "weekly" | "daily" | null;
  work_pattern: "day" | "shift" | "home" | "student" | "retired" | "other" | null;
  health_profile_at: string | null;
}

export interface Settings {
  user_id: string;
  auto_plan: boolean;
  plan_prep_time: string;
  daily_summary: boolean;
  weekly_report: boolean;
  quiet_start: string | null;
  quiet_end: string | null;
  ai_monthly_budget_usd: number;
  gamification: boolean;
}

export interface Goal {
  id: string;
  goal_type: "lose" | "maintain" | "gain";
  start_weight_kg: number | null;
  target_weight_kg: number;
  preferred_rate_kg_week: number | null;
  started_on: string;
}

export interface LoggedItem {
  name: string;
  food_key: string | null;
  amount: number;
  unit: "g" | "ml" | "pc";
  household_measure?: string | null;
  confidence?: number;
  source: "food_table" | "ai_estimate" | "plan";
  nutrients: Nutrients;
}

export interface FoodLog {
  id: string;
  log_date: string;
  eaten_at: string;
  meal_slot: MealSlot;
  input_method: "photo" | "voice" | "text" | "manual" | "saved_meal" | "plan";
  description: string | null;
  items: LoggedItem[];
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
  provenance: Provenance;
  ai_confidence: number | null;
  corrected: boolean;
}

export interface MealPlanRow {
  id: string;
  plan_date: string;
  household_id: string | null;
  owner_id: string;
  member_ids: string[];
  origin: "agent" | "user";
  content: DayPlan;
  member_totals: Record<string, { name: string; totals: Nutrients; target: MacroTargets; target_source: string; adjustments: string[] }>;
  rationale: string | null;
  created_at: string;
}

export interface TargetsResult {
  date: string;
  targets: MacroTargets;
  source: "formula" | "adaptive" | "manual";
  bmr: { value: number; methods: { name: string; value: number }[] };
  tdee: { formula: number; withWearable: number; adaptive: { tdee: number; observed: number | null; confidence: number; reason: string }; used: number };
  calorie: { kcal: number; deficit: number; ratePerWeekKg: number; floorApplied: boolean; notes: string[] };
  floor: number;
  weight: { latestKg: number; trendKg: number; ratePerWeek: number | null; bmi: number | null; plateau: boolean };
  goal: { goal_type: string; target_weight_kg: number; start_weight_kg: number | null; started_on: string } | null;
}

export interface MedicalDocument {
  id: string;
  file_name: string;
  mime_type: string;
  doc_type: string;
  report_date: string | null;
  lab_name: string | null;
  name_on_report: string | null;
  status: "uploaded" | "processing" | "analyzed" | "failed";
  /** Where a running analysis has got to; null when none is running. */
  progress?: "queued" | "reading" | "checking" | "saving" | null;
  error: string | null;
  created_at: string;
  storage_path: string;
}

export interface Finding {
  title: string;
  explanation: string;
  severity: "info" | "watch" | "see_doctor" | "urgent";
  source?: string;
}

export interface DocumentAnalysis {
  document_id: string;
  summary: string;
  findings: Finding[];
  dietary_implications: { finding: string; suggestion: string }[];
  questions_for_doctor: string[];
  trends: { code: string; label: string; previous: number; current: number; change: number; changePct: number; previousDate: string; currentDate: string }[];
  extracted: { conditions?: { name: string; evidence: string }[]; medications?: { name: string; dose: string | null; frequency: string | null; instructions: string | null }[]; allergies?: string[] };
  max_severity: Finding["severity"];
  name_mismatch: boolean;
  model: string | null;
  created_at: string;
}

export interface LabResult {
  id: string;
  document_id: string | null;
  test_code: string;
  test_name: string;
  value: number | null;
  value_text: string | null;
  unit: string | null;
  ref_low: number | null;
  ref_high: number | null;
  ref_text: string | null;
  flag: "low" | "normal" | "high" | "unknown";
  severity: Finding["severity"];
  note: string | null;
  collected_on: string;
  provenance: Provenance;
  verified_at: string | null;
  /** Read from a report but worth checking against the paper (AI unsure, or implausible). */
  needs_check?: boolean;
  check_reason?: string | null;
  /** Corrected by the person; original_* keep what was first read. */
  corrected?: boolean;
  original_value?: number | null;
  original_unit?: string | null;
  original_value_text?: string | null;
}

export interface Reminder {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  meal_slot: MealSlot | null;
  schedule: { times: string[]; days?: number[]; date?: string | null };
  enabled: boolean;
  next_fire_at: string | null;
  medication_id: string | null;
  /** Read out in the Alexa morning update? null = the default for its kind. */
  announce?: boolean | null;
}

export interface HouseholdMember {
  household_id: string;
  household_name: string;
  shared_planning: boolean;
  member_id: string;
  display_name: string;
  role: string;
  is_me: boolean;
  shared_with_me: ShareScope[];
  shared_by_me: ShareScope[];
}
