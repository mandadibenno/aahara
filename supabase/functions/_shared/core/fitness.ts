// Fitness: an exercise library, a weekly plan built by fixed rules, progression from what you
// logged, readiness from sleep / heart data / symptoms, and limits from your health profile.
// No AI. Guidance follows WHO 2020 activity guidelines (150-300 min moderate activity and
// strength work on 2+ days a week), ACSM resistance-training progression, ACOG advice for
// pregnancy and ADA advice on exercise and blood sugar. It is general fitness guidance, not
// rehabilitation: pain, heart symptoms or very high readings always point to a doctor.

export type Joint = "knee" | "lower_back" | "shoulder" | "wrist" | "ankle" | "neck" | "hip";
export type Restriction = Joint | "no_jumping" | "no_floor";
export type Equipment = "dumbbells" | "bands" | "pullup_bar" | "gym";
export type Goal = "general" | "strength" | "endurance" | "weight_loss" | "mobility";
export type Experience = "beginner" | "intermediate" | "advanced";
export type Pattern = "squat" | "hinge" | "push_h" | "push_v" | "pull_h" | "pull_v" | "lunge" | "core" | "carry_calf" | "cardio" | "mobility";
export type DayType = "fullA" | "fullB" | "upper" | "lower" | "cardio" | "mobility";

export const JOINT_LABEL: Record<Joint, string> = {
  knee: "Knee", lower_back: "Lower back", shoulder: "Shoulder", wrist: "Wrist", ankle: "Ankle", neck: "Neck", hip: "Hip",
};
export const JOINTS = Object.keys(JOINT_LABEL) as Joint[];

export interface FitnessProfile {
  goal: Goal;
  experience: Experience;
  days_per_week: number; // 1-6
  session_min: number; // 10-120
  equipment: Equipment[];
  restrictions: Restriction[];
}

export interface Exercise {
  key: string;
  name: string;
  pattern: Pattern;
  kind: "strength" | "cardio" | "mobility";
  /** Equipment needed; null = none. A gym has everything. */
  needs: Equipment | null;
  loads: Joint[];
  impact?: boolean; // jumping or running
  floor?: boolean; // lying or kneeling on the floor
  supine?: boolean; // lying on your back
  flexion?: boolean; // deep forward bending of the spine
  level: 1 | 2 | 3;
  unit: "reps" | "seconds" | "minutes";
  perSide?: boolean;
  /** Takes added weight (dumbbells, machine). */
  weighted?: boolean;
  /** A harder version to move to once the top of the rep range is easy. */
  harder?: string;
  cues: string[];
}

const X = (e: Exercise) => e;
/** Order within a pattern is preference: the first eligible one is used, the second for "B" days. */
export const EXERCISES: Exercise[] = [
  // Squat
  X({ key: "goblet_squat", name: "Goblet squat", pattern: "squat", kind: "strength", needs: "dumbbells", loads: ["knee", "hip"], level: 1, unit: "reps", weighted: true, cues: ["Hold one dumbbell at your chest", "Sit between your heels, chest up", "Knees follow your toes"] }),
  X({ key: "leg_press", name: "Leg press", pattern: "squat", kind: "strength", needs: "gym", loads: ["knee", "hip"], level: 1, unit: "reps", weighted: true, cues: ["Feet shoulder-width on the plate", "Lower until hips start to tuck, then press", "Don't lock your knees at the top"] }),
  X({ key: "bodyweight_squat", name: "Bodyweight squat", pattern: "squat", kind: "strength", needs: null, loads: ["knee", "hip"], level: 1, unit: "reps", harder: "split_squat", cues: ["Feet shoulder-width, arms forward", "Sit back and down as far as is comfortable", "Push the floor away to stand"] }),
  X({ key: "sit_to_stand", name: "Chair sit-to-stand", pattern: "squat", kind: "strength", needs: null, loads: ["knee", "hip"], level: 1, unit: "reps", harder: "bodyweight_squat", cues: ["Sit on the front of a sturdy chair", "Lean forward slightly and stand without using your hands", "Sit down slowly"] }),
  X({ key: "wall_sit", name: "Wall sit", pattern: "squat", kind: "strength", needs: null, loads: ["knee"], level: 1, unit: "seconds", cues: ["Back flat against a wall", "Slide down only as far as feels fine", "Breathe steadily; don't hold your breath"] }),
  // Hinge
  X({ key: "db_rdl", name: "Dumbbell Romanian deadlift", pattern: "hinge", kind: "strength", needs: "dumbbells", loads: ["lower_back", "hip"], level: 2, unit: "reps", weighted: true, cues: ["Soft knees, push your hips back", "Keep the dumbbells close to your legs", "Stop when you feel a stretch behind your thighs; keep your back flat"] }),
  X({ key: "band_pull_through", name: "Band pull-through", pattern: "hinge", kind: "strength", needs: "bands", loads: ["hip"], level: 1, unit: "reps", cues: ["Band anchored low behind you", "Hinge at the hips, then squeeze your glutes to stand", "Back stays flat"] }),
  X({ key: "glute_bridge", name: "Glute bridge", pattern: "hinge", kind: "strength", needs: null, loads: ["hip"], floor: true, supine: true, level: 1, unit: "reps", harder: "single_leg_bridge", cues: ["Lie on your back, knees bent", "Press through your heels and lift your hips", "Squeeze your glutes; don't arch your lower back"] }),
  X({ key: "single_leg_bridge", name: "Single-leg glute bridge", pattern: "hinge", kind: "strength", needs: null, loads: ["hip"], floor: true, supine: true, level: 2, unit: "reps", perSide: true, cues: ["One foot on the floor, the other leg straight", "Lift your hips level", "Lower slowly"] }),
  X({ key: "hip_hinge_wall", name: "Standing hip hinge to wall", pattern: "hinge", kind: "strength", needs: null, loads: ["hip"], level: 1, unit: "reps", cues: ["Stand a foot in front of a wall", "Push your hips back to touch it, back flat", "Squeeze your glutes to stand"] }),
  // Horizontal push
  X({ key: "machine_chest_press", name: "Machine chest press", pattern: "push_h", kind: "strength", needs: "gym", loads: ["shoulder"], level: 1, unit: "reps", weighted: true, cues: ["Handles at mid-chest", "Press without locking your elbows", "Control the way back"] }),
  X({ key: "db_bench_press", name: "Dumbbell bench press", pattern: "push_h", kind: "strength", needs: "dumbbells", loads: ["shoulder", "wrist"], supine: true, level: 2, unit: "reps", weighted: true, cues: ["Lie on a bench, feet flat", "Lower the dumbbells to chest level, elbows at about 45°", "Press up and slightly together"] }),
  X({ key: "band_chest_press", name: "Band chest press", pattern: "push_h", kind: "strength", needs: "bands", loads: ["shoulder"], level: 1, unit: "reps", cues: ["Band anchored behind you at chest height", "Step forward for tension", "Press straight out, then return slowly"] }),
  X({ key: "push_up", name: "Push-up", pattern: "push_h", kind: "strength", needs: null, loads: ["shoulder", "wrist"], floor: true, level: 2, unit: "reps", cues: ["Hands under your shoulders", "Body in one straight line", "Lower your chest towards the floor, then push away"] }),
  X({ key: "incline_push_up", name: "Incline push-up", pattern: "push_h", kind: "strength", needs: null, loads: ["shoulder", "wrist"], level: 1, unit: "reps", harder: "push_up", cues: ["Hands on a kitchen counter or sturdy table", "Body straight from head to heels", "Lower your chest to the edge and push back"] }),
  X({ key: "wall_push_up", name: "Wall push-up", pattern: "push_h", kind: "strength", needs: null, loads: ["shoulder"], level: 1, unit: "reps", harder: "incline_push_up", cues: ["Hands on a wall at shoulder height", "Step your feet back", "Bend your elbows to bring your chest to the wall"] }),
  // Vertical push
  X({ key: "db_shoulder_press", name: "Seated dumbbell shoulder press", pattern: "push_v", kind: "strength", needs: "dumbbells", loads: ["shoulder"], level: 1, unit: "reps", weighted: true, cues: ["Sit tall with back support", "Press up until arms are nearly straight", "Ribs down; don't arch your back"] }),
  X({ key: "band_overhead_press", name: "Band overhead press", pattern: "push_v", kind: "strength", needs: "bands", loads: ["shoulder"], level: 1, unit: "reps", cues: ["Stand on the band", "Press overhead, keeping your ribs down", "Lower with control"] }),
  X({ key: "pike_push_up", name: "Pike push-up", pattern: "push_v", kind: "strength", needs: null, loads: ["shoulder", "wrist"], floor: true, level: 3, unit: "reps", cues: ["Hips high, body in an upside-down V", "Lower your head towards your hands", "Push back up"] }),
  // Horizontal pull
  X({ key: "seated_cable_row", name: "Seated cable row", pattern: "pull_h", kind: "strength", needs: "gym", loads: ["shoulder"], level: 1, unit: "reps", weighted: true, cues: ["Sit tall, slight bend in your knees", "Pull the handle to your stomach", "Squeeze your shoulder blades together"] }),
  X({ key: "db_row", name: "One-arm dumbbell row", pattern: "pull_h", kind: "strength", needs: "dumbbells", loads: ["shoulder"], level: 1, unit: "reps", perSide: true, weighted: true, cues: ["Support one hand and knee on a bench or chair", "Pull the dumbbell to your hip", "Keep your back flat"] }),
  X({ key: "band_row", name: "Band row", pattern: "pull_h", kind: "strength", needs: "bands", loads: ["shoulder"], level: 1, unit: "reps", cues: ["Band anchored at chest height", "Pull your elbows back past your body", "Squeeze your shoulder blades"] }),
  X({ key: "doorframe_row", name: "Doorframe row", pattern: "pull_h", kind: "strength", needs: null, loads: ["shoulder", "wrist"], level: 1, unit: "reps", cues: ["Hold both sides of a sturdy doorframe", "Lean back with straight arms, feet close to the frame", "Pull your chest towards the frame"] }),
  // Vertical pull
  X({ key: "lat_pulldown", name: "Lat pulldown", pattern: "pull_v", kind: "strength", needs: "gym", loads: ["shoulder"], level: 1, unit: "reps", weighted: true, cues: ["Grip a little wider than your shoulders", "Pull the bar to your upper chest", "Don't swing back"] }),
  X({ key: "band_pulldown", name: "Band pulldown", pattern: "pull_v", kind: "strength", needs: "bands", loads: ["shoulder"], level: 1, unit: "reps", cues: ["Band anchored high", "Pull your elbows down to your sides", "Return slowly"] }),
  X({ key: "assisted_pull_up", name: "Assisted pull-up (band or feet)", pattern: "pull_v", kind: "strength", needs: "pullup_bar", loads: ["shoulder"], level: 2, unit: "reps", harder: "pull_up", cues: ["Use a band or keep a foot on a chair for help", "Pull your chest to the bar", "Lower all the way with control"] }),
  X({ key: "pull_up", name: "Pull-up", pattern: "pull_v", kind: "strength", needs: "pullup_bar", loads: ["shoulder"], level: 3, unit: "reps", cues: ["Start from a dead hang", "Pull until your chin clears the bar", "Lower slowly"] }),
  // Lunge / single leg
  X({ key: "db_split_squat", name: "Dumbbell split squat", pattern: "lunge", kind: "strength", needs: "dumbbells", loads: ["knee", "hip"], level: 2, unit: "reps", perSide: true, weighted: true, cues: ["One foot forward, one back, dumbbells at your sides", "Lower straight down", "Front knee follows your toes"] }),
  X({ key: "step_up", name: "Step-up", pattern: "lunge", kind: "strength", needs: null, loads: ["knee", "hip"], level: 1, unit: "reps", perSide: true, cues: ["Use a stair or sturdy step", "Press through the whole front foot", "Step down slowly"] }),
  X({ key: "split_squat", name: "Split squat", pattern: "lunge", kind: "strength", needs: null, loads: ["knee", "hip"], level: 1, unit: "reps", perSide: true, harder: "reverse_lunge", cues: ["Hold a wall or chair for balance if needed", "Lower your back knee towards the floor", "Keep your weight on the front foot"] }),
  X({ key: "reverse_lunge", name: "Reverse lunge", pattern: "lunge", kind: "strength", needs: null, loads: ["knee", "hip"], level: 2, unit: "reps", perSide: true, cues: ["Step back and lower your back knee", "Front knee stays over the foot", "Push through the front heel to return"] }),
  // Core
  X({ key: "pallof_press", name: "Pallof press", pattern: "core", kind: "strength", needs: "bands", loads: [], level: 1, unit: "reps", perSide: true, cues: ["Band anchored at chest height, standing side-on", "Press your hands straight out and hold for a breath", "Don't let the band turn you"] }),
  X({ key: "dead_bug", name: "Dead bug", pattern: "core", kind: "strength", needs: null, loads: [], floor: true, supine: true, level: 1, unit: "reps", perSide: true, cues: ["Lie on your back, arms up, knees over hips", "Lower the opposite arm and leg slowly", "Keep your lower back pressed down"] }),
  X({ key: "bird_dog", name: "Bird dog", pattern: "core", kind: "strength", needs: null, loads: ["wrist"], floor: true, level: 1, unit: "reps", perSide: true, cues: ["On hands and knees", "Reach the opposite arm and leg out long", "Keep your hips level"] }),
  X({ key: "plank", name: "Plank", pattern: "core", kind: "strength", needs: null, loads: ["shoulder", "wrist"], floor: true, level: 1, unit: "seconds", cues: ["Forearms under shoulders", "Body in one straight line", "Breathe; stop when your hips sag"] }),
  X({ key: "counter_plank", name: "Incline plank (hands on a counter)", pattern: "core", kind: "strength", needs: null, loads: ["shoulder", "wrist"], level: 1, unit: "seconds", harder: "plank", cues: ["Hands or forearms on a counter", "Step back until your body is straight", "Squeeze your glutes and breathe"] }),
  X({ key: "standing_march", name: "Standing march with brace", pattern: "core", kind: "strength", needs: null, loads: [], level: 1, unit: "seconds", cues: ["Stand tall, tighten your stomach gently", "Lift one knee to hip height, then the other", "Stay tall; don't lean back"] }),
  // Carry / calf
  X({ key: "farmer_carry", name: "Farmer's carry", pattern: "carry_calf", kind: "strength", needs: "dumbbells", loads: ["wrist"], level: 1, unit: "seconds", weighted: true, cues: ["A dumbbell in each hand", "Walk tall with your shoulders down", "Short, steady steps"] }),
  X({ key: "calf_raise", name: "Calf raise", pattern: "carry_calf", kind: "strength", needs: null, loads: ["ankle"], level: 1, unit: "reps", cues: ["Hold a wall for balance", "Rise onto your toes", "Lower slowly"] }),
  // Cardio
  X({ key: "brisk_walk", name: "Brisk walk", pattern: "cardio", kind: "cardio", needs: null, loads: [], level: 1, unit: "minutes", cues: ["A pace where you can talk but not sing", "Warm up with 5 easy minutes", "Indoors or a corridor works on hot or rainy days"] }),
  X({ key: "stationary_bike", name: "Stationary bike", pattern: "cardio", kind: "cardio", needs: "gym", loads: [], level: 1, unit: "minutes", cues: ["Seat at hip height when standing", "Steady pace you could keep up while talking", "Ease off for the last 3 minutes"] }),
  X({ key: "elliptical", name: "Elliptical", pattern: "cardio", kind: "cardio", needs: "gym", loads: [], level: 1, unit: "minutes", cues: ["Stand tall, light grip", "Steady, comfortably hard pace", "Ease off for the last 3 minutes"] }),
  X({ key: "stair_climb", name: "Stair climbing", pattern: "cardio", kind: "cardio", needs: null, loads: ["knee"], level: 2, unit: "minutes", cues: ["Hold the rail", "Walk up, walk down slowly", "Rest on a landing whenever you need"] }),
  X({ key: "jog_intervals", name: "Jog-walk intervals", pattern: "cardio", kind: "cardio", needs: null, loads: ["knee", "ankle"], impact: true, level: 2, unit: "minutes", cues: ["Alternate 1 minute easy jog with 2 minutes walking", "Land softly under your hips", "Stop if anything hurts"] }),
  X({ key: "skipping", name: "Skipping rope", pattern: "cardio", kind: "cardio", needs: null, loads: ["knee", "ankle"], impact: true, level: 3, unit: "minutes", cues: ["Small, low jumps on the balls of your feet", "Rounds of 30-60 seconds with rest between", "Supportive shoes on a flat surface"] }),
  // Mobility
  X({ key: "cat_cow", name: "Cat-cow", pattern: "mobility", kind: "mobility", needs: null, loads: ["wrist"], floor: true, level: 1, unit: "reps", cues: ["On hands and knees", "Round your back, then let it dip gently", "Move with your breath"] }),
  X({ key: "seated_cat_cow", name: "Seated spine flex", pattern: "mobility", kind: "mobility", needs: null, loads: [], level: 1, unit: "reps", cues: ["Sit on the front of a chair, hands on knees", "Round your back, then lift your chest", "Slow and easy"] }),
  X({ key: "hip_flexor_stretch", name: "Standing hip flexor stretch", pattern: "mobility", kind: "mobility", needs: null, loads: ["hip"], level: 1, unit: "seconds", perSide: true, cues: ["Split stance, hold a wall", "Tuck your hips under until you feel a stretch at the front of the back hip", "Breathe slowly"] }),
  X({ key: "hamstring_stretch", name: "Seated hamstring stretch", pattern: "mobility", kind: "mobility", needs: null, loads: [], level: 1, unit: "seconds", perSide: true, cues: ["Sit on a chair edge, one leg straight", "Lean forward from your hips, back straight", "Mild stretch only"] }),
  X({ key: "doorway_chest_stretch", name: "Doorway chest stretch", pattern: "mobility", kind: "mobility", needs: null, loads: ["shoulder"], level: 1, unit: "seconds", cues: ["Forearms on a doorframe at shoulder height", "Step through gently", "Stop at a mild stretch"] }),
  X({ key: "thoracic_rotation", name: "Seated upper-back rotation", pattern: "mobility", kind: "mobility", needs: null, loads: [], level: 1, unit: "reps", perSide: true, cues: ["Sit tall, arms crossed on your chest", "Turn your upper body to one side, then the other", "Keep your hips still"] }),
  X({ key: "calf_stretch", name: "Wall calf stretch", pattern: "mobility", kind: "mobility", needs: null, loads: ["ankle"], level: 1, unit: "seconds", perSide: true, cues: ["Hands on a wall, one foot back", "Back heel down, back knee straight", "Hold a gentle stretch"] }),
  X({ key: "figure_four", name: "Chair figure-four stretch", pattern: "mobility", kind: "mobility", needs: null, loads: ["hip", "knee"], level: 1, unit: "seconds", perSide: true, cues: ["Sit tall, one ankle on the other knee", "Lean forward slightly", "Stop if your knee complains"] }),
  X({ key: "childs_pose", name: "Child's pose", pattern: "mobility", kind: "mobility", needs: null, loads: ["knee"], floor: true, level: 1, unit: "seconds", cues: ["Kneel and sit back towards your heels", "Arms long in front", "Breathe into your back"] }),
  X({ key: "surya_namaskar", name: "Surya namaskar (slow)", pattern: "mobility", kind: "mobility", needs: null, loads: ["wrist", "lower_back", "shoulder"], floor: true, flexion: true, level: 2, unit: "reps", cues: ["One slow round per breath cycle", "Skip any pose that pinches", "Knees down in the plank if needed"] }),
];
export const EXERCISE_BY_KEY = new Map(EXERCISES.map((e) => [e.key, e]));

// ---------- Limits from your health profile ----------

export interface HealthLimits {
  avoidImpact: boolean;
  avoidSupine: boolean;
  avoidHeavy: boolean;
  /** Ask a doctor before starting; the plan stays at beginner level. */
  needsClearance: boolean;
  avoidSpinalFlexion: boolean;
  /** Joints to spare because of a condition (e.g. back pain), on top of the ones you chose. */
  joints: Joint[];
  notes: { text: string; source: string }[];
}

export function healthLimits(x: { conditions: string[]; lifeStage?: "none" | "pregnant" | "breastfeeding" | null; age?: number | null }): HealthLimits {
  const out: HealthLimits = { avoidImpact: false, avoidSupine: false, avoidHeavy: false, needsClearance: false, avoidSpinalFlexion: false, joints: jointsFromConditions(x.conditions), notes: [] };
  const has = (re: RegExp) => x.conditions.find((c) => re.test(c.toLowerCase()));
  if (x.lifeStage === "pregnant") {
    Object.assign(out, { avoidImpact: true, avoidSupine: true, avoidHeavy: true, needsClearance: true });
    out.notes.push({ source: "Pregnancy", text: "Get your doctor's or midwife's OK first. No jumping, no lying flat on your back, no heavy lifting or holding your breath. You should be able to talk while exercising. Stop and seek care for bleeding, fluid leaking, dizziness, chest pain or painful contractions." });
  }
  if (x.lifeStage === "breastfeeding") out.notes.push({ source: "Breastfeeding", text: "Exercise is safe while breastfeeding. Feed or express first for comfort and drink extra water." });
  const heart = has(/heart|coronary|\bcad\b|angina|stroke|arrhythm|atrial fib|heart failure|cardiomyopathy|valve/);
  if (heart) {
    Object.assign(out, { needsClearance: true, avoidHeavy: true });
    out.notes.push({ source: heart, text: "Ask your doctor what level of effort is safe for you before starting. Stop at once for chest pain, unusual breathlessness, dizziness or a racing or irregular heartbeat." });
  }
  const bp = has(/hypertens|blood pressure|\bbp\b|\bhtn\b/);
  if (bp) {
    out.avoidHeavy = true;
    out.notes.push({ source: bp, text: "Breathe out as you push and never hold your breath. Moderate weights for 10-15 reps suit you better than very heavy lifts. Regular exercise helps lower blood pressure." });
  }
  const diab = has(/diabet|\bt[12]dm\b/);
  if (diab) out.notes.push({ source: diab, text: "If you take insulin or tablets that can cause lows (e.g. glimepiride), check your sugar before exercising; below 90 mg/dL have a snack first. Carry glucose tablets. Check your feet after walks." });
  const back = has(/back pain|slip(ped)? disc|disc (bulge|prolapse)|sciatica|spondyl/);
  if (back) out.notes.push({ source: back, text: "Exercises that load the lower back are left out. Gentle, regular movement usually helps back pain; see a physiotherapist if it spreads down a leg or brings numbness." });
  const knee = has(/knee|osteoarth|arthritis/);
  if (knee) {
    out.avoidImpact = true;
    out.notes.push({ source: knee, text: "No jumping or running. Strengthening the thighs and hips is one of the best treatments for knee arthritis; some ache that settles within a day is acceptable." });
  }
  const osteo = has(/osteopor|osteopenia/);
  if (osteo) {
    out.avoidSpinalFlexion = true;
    out.notes.push({ source: osteo, text: "Strength and balance work protect your bones. Avoid rounding your back under load and deep forward bends." });
  }
  if (x.age != null && x.age >= 65) out.notes.push({ source: `Age ${x.age}`, text: "Include balance work: stand on one foot near a counter for 20-30 seconds a side, a few times a week." });
  return out;
}

/** Restrictions implied by health conditions, so they show as already chosen. */
export function jointsFromConditions(conditions: string[]): Joint[] {
  const s = conditions.join(" ").toLowerCase();
  const out: Joint[] = [];
  if (/back pain|slip(ped)? disc|disc (bulge|prolapse)|sciatica|spondyl/.test(s)) out.push("lower_back");
  if (/frozen shoulder|rotator cuff|shoulder/.test(s)) out.push("shoulder");
  return out;
}

// ---------- Choosing exercises ----------

const LEVEL: Record<Experience, 1 | 2 | 3> = { beginner: 1, intermediate: 2, advanced: 3 };

export function eligible(e: Exercise, p: FitnessProfile, lim: HealthLimits): boolean {
  const lvl = lim.needsClearance ? 1 : LEVEL[p.experience];
  if (e.level > lvl) return false;
  if (e.needs && !(p.equipment.includes(e.needs) || p.equipment.includes("gym"))) return false;
  if (e.loads.some((j) => p.restrictions.includes(j) || lim.joints.includes(j))) return false;
  if (e.flexion && lim.avoidSpinalFlexion) return false;
  if (e.impact && (p.restrictions.includes("no_jumping") || lim.avoidImpact)) return false;
  if (e.floor && p.restrictions.includes("no_floor")) return false;
  if (e.supine && lim.avoidSupine) return false;
  return true;
}

/** Other exercises for the same movement that suit you, e.g. if one hurts. */
export function alternatives(key: string, p: FitnessProfile, lim: HealthLimits, avoid: Joint[] = []): Exercise[] {
  const ex = EXERCISE_BY_KEY.get(key);
  if (!ex) return [];
  return EXERCISES.filter((e) => e.key !== key && e.pattern === ex.pattern && eligible(e, p, lim) && !e.loads.some((j) => avoid.includes(j)));
}

// ---------- The weekly plan ----------

export interface PlanItem {
  key: string;
  name: string;
  unit: Exercise["unit"];
  sets: number;
  reps?: [number, number];
  seconds?: number;
  minutes?: number;
  perSide?: boolean;
  restSec: number;
  note?: string;
}
export interface PlanDay {
  key: string; // "d0".."d6", Monday first
  date: string;
  type: DayType | "rest";
  title: string;
  kind: "strength" | "cardio" | "mobility" | "rest";
  items: PlanItem[];
  estMin: number;
}
export interface WeekPlan {
  version: 1;
  week_start: string;
  days: PlanDay[];
  effort: string;
  skipped: string[];
  gentle: boolean;
}

const SLOTS: Record<Exclude<DayType, "cardio" | "mobility">, Pattern[]> = {
  fullA: ["squat", "push_h", "pull_h", "hinge", "core", "lunge"],
  fullB: ["hinge", "push_v", "pull_v", "lunge", "core", "carry_calf"],
  upper: ["push_h", "pull_h", "push_v", "pull_v", "core"],
  lower: ["squat", "hinge", "lunge", "carry_calf", "core"],
};
const TITLE: Record<DayType, string> = { fullA: "Full body A", fullB: "Full body B", upper: "Upper body", lower: "Lower body", cardio: "Cardio", mobility: "Mobility" };
const PATTERN_LABEL: Record<Pattern, string> = {
  squat: "squat", hinge: "hip hinge", push_h: "push", push_v: "overhead push", pull_h: "row", pull_v: "pull-down", lunge: "single-leg", core: "core", carry_calf: "carry or calf", cardio: "cardio", mobility: "mobility",
};

const SPLITS: Record<"strength" | "general" | "endurance" | "mobility", DayType[][]> = {
  strength: [[], ["fullA"], ["fullA", "fullB"], ["fullA", "fullB", "fullA"], ["upper", "lower", "upper", "lower"], ["upper", "lower", "cardio", "upper", "lower"], ["upper", "lower", "cardio", "upper", "lower", "mobility"]],
  general: [[], ["fullA"], ["fullA", "fullB"], ["fullA", "cardio", "fullB"], ["fullA", "cardio", "fullB", "cardio"], ["fullA", "cardio", "fullB", "cardio", "mobility"], ["upper", "lower", "cardio", "upper", "lower", "cardio"]],
  endurance: [[], ["cardio"], ["cardio", "fullA"], ["cardio", "fullA", "cardio"], ["cardio", "fullA", "cardio", "fullB"], ["cardio", "fullA", "cardio", "fullB", "mobility"], ["cardio", "fullA", "cardio", "fullB", "cardio", "mobility"]],
  mobility: [[], ["mobility"], ["mobility", "fullA"], ["mobility", "fullA", "mobility"], ["mobility", "fullA", "mobility", "fullB"], ["mobility", "fullA", "cardio", "fullB", "mobility"], ["mobility", "fullA", "cardio", "fullB", "mobility", "cardio"]],
};
/** Which weekdays (0 = Monday) to train on, spreading the days out. */
const PLACEMENT: number[][] = [[], [2], [0, 3], [0, 2, 4], [0, 1, 3, 4], [0, 1, 2, 4, 5], [0, 1, 2, 3, 4, 5]];

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week that contains `date`. */
export function weekStart(date: string): string {
  const dow = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -dow);
}

export function prescribe(e: Exercise, p: FitnessProfile, lim: HealthLimits, sessionMin: number): PlanItem {
  const base = { key: e.key, name: e.name, unit: e.unit, perSide: e.perSide };
  const beginner = p.experience === "beginner" || lim.needsClearance;
  if (e.kind === "cardio") {
    const minutes = Math.max(10, sessionMin - 5);
    const note = e.key === "brisk_walk" && !beginner && (p.goal === "endurance" || p.goal === "weight_loss")
      ? "After 10 easy minutes, alternate 2 minutes fast with 2 minutes easy."
      : undefined;
    return { ...base, sets: 1, minutes, restSec: 0, note };
  }
  if (e.kind === "mobility") return { ...base, sets: beginner ? 1 : 2, ...(e.unit === "seconds" ? { seconds: 30 } : { reps: [6, 8] as [number, number] }), restSec: 15 };
  const hold = beginner ? 20 : p.experience === "intermediate" ? 30 : 45;
  let sets = beginner ? 2 : 3;
  let reps: [number, number] =
    p.goal === "strength" ? (e.weighted ? (beginner ? [8, 10] : [6, 8]) : [8, 12])
    : p.goal === "endurance" ? [15, 20]
    : [10, 12];
  if (lim.avoidHeavy && reps[0] < 10) reps = [10, 15];
  if (p.goal === "strength" && p.experience === "advanced" && e.weighted && !lim.avoidHeavy) sets = 4;
  const restSec = p.goal === "strength" && !lim.avoidHeavy ? 120 : p.goal === "endurance" ? 45 : 75;
  if (e.unit === "seconds") return { ...base, sets, seconds: e.pattern === "carry_calf" ? 30 : hold, restSec: 60 };
  return { ...base, sets, reps, restSec };
}

/** Rough minutes for a list of items, including 5 minutes of warm-up. */
export function estimateMin(items: PlanItem[]): number {
  let s = 5 * 60;
  for (const it of items) {
    if (it.minutes) { s += it.minutes * 60; continue; }
    const work = it.seconds ?? (it.reps ? it.reps[1] * 3 : 30);
    s += it.sets * (work * (it.perSide ? 2 : 1) + it.restSec) + 30;
  }
  return Math.round(s / 60);
}

function mobilityItems(p: FitnessProfile, lim: HealthLimits, count: number, sessionMin: number): PlanItem[] {
  return EXERCISES.filter((e) => e.pattern === "mobility" && eligible(e, p, lim)).slice(0, count).map((e) => prescribe(e, p, lim, sessionMin));
}

export function buildWeek(p: FitnessProfile, lim: HealthLimits, week_start: string): WeekPlan {
  const days = Math.max(1, Math.min(6, Math.round(p.days_per_week)));
  const group = p.goal === "weight_loss" ? "general" : p.goal;
  const split = SPLITS[group][days];
  const placed = PLACEMENT[days];
  const skipped = new Set<string>();
  const seen: Record<string, number> = {};
  const out: PlanDay[] = [];
  for (let d = 0; d < 7; d++) {
    const date = addDays(week_start, d);
    const idx = placed.indexOf(d);
    if (idx < 0) { out.push({ key: `d${d}`, date, type: "rest", title: "Rest day", kind: "rest", items: [], estMin: 0 }); continue; }
    const type = split[idx];
    const variant = (seen[type] = (seen[type] ?? -1) + 1);
    let items: PlanItem[] = [];
    let kind: PlanDay["kind"] = "strength";
    if (type === "cardio") {
      kind = "cardio";
      const options = EXERCISES.filter((e) => e.pattern === "cardio" && eligible(e, p, lim));
      // Prefer gym machines or intervals on later cardio days for variety.
      const main = options[variant % Math.max(1, options.length)];
      if (main) items = [prescribe(main, p, lim, p.session_min - 5), ...mobilityItems(p, lim, 2, p.session_min)];
    } else if (type === "mobility") {
      kind = "mobility";
      items = mobilityItems(p, lim, 7, p.session_min);
    } else {
      for (const pattern of SLOTS[type]) {
        const options = EXERCISES.filter((e) => e.pattern === pattern && eligible(e, p, lim));
        if (!options.length) { skipped.add(`No ${PATTERN_LABEL[pattern]} exercise fits your equipment and restrictions, so it's left out.`); continue; }
        // "B" days take the next option, so the two full-body days differ.
        const pick = variant + (type === "fullB" ? 1 : 0);
        items.push(prescribe(options[Math.min(pick, options.length - 1)], p, lim, p.session_min));
      }
      // Fit the session length: drop the last (least important) exercises, then sets.
      while (items.length > 3 && estimateMin(items) > p.session_min) items.pop();
      if (estimateMin(items) > p.session_min) items = items.map((it) => ({ ...it, sets: Math.max(1, it.sets - 1) }));
    }
    out.push({ key: `d${d}`, date, type, title: TITLE[type], kind, items, estMin: estimateMin(items) });
  }
  const beginner = p.experience === "beginner" || lim.needsClearance;
  return {
    version: 1,
    week_start,
    days: out,
    effort: beginner
      ? "Finish each set with 3 reps still in the tank. You should be able to talk throughout."
      : "Finish each set with 1-2 reps in the tank. Keep form clean; stop a set when it breaks down.",
    skipped: [...skipped],
    gentle: lim.needsClearance,
  };
}

// ---------- Progression ----------

export interface LoggedSet { reps?: number | null; weight_kg?: number | null; seconds?: number | null; minutes?: number | null }
export interface LoggedItem { key: string; name?: string; sets: LoggedSet[] }
export interface LogLite { performed_on: string; rpe: number | null; pain: boolean; pain_area: string | null; items: LoggedItem[] }

export interface NextTarget { kind: "up" | "hold" | "pain" | "harder"; text: string; weight_kg?: number; reps?: number; seconds?: number }

const step = (w: number) => (w < 10 ? 1 : w < 20 ? 2 : 2.5);
const r1 = (n: number) => Math.round(n * 10) / 10;

/** What to aim for next time, from the last time you did this exercise. History newest first. */
export function nextTarget(item: PlanItem, history: LogLite[]): NextTarget | null {
  const ex = EXERCISE_BY_KEY.get(item.key);
  const last = history.find((h) => h.items.some((i) => i.key === item.key && i.sets.length));
  if (!ex || !last) return null;
  const sets = last.items.find((i) => i.key === item.key)!.sets;
  if (last.pain && last.pain_area && ex.loads.includes(last.pain_area as Joint)) {
    return { kind: "pain", text: `You noted ${JOINT_LABEL[last.pain_area as Joint].toLowerCase()} pain on ${last.performed_on}. Try an alternative, or skip this if it still hurts.` };
  }
  const hard = (last.rpe ?? 0) >= 9;
  if (item.seconds != null) {
    const best = Math.min(...sets.map((s) => s.seconds ?? 0));
    if (!hard && best >= item.seconds) {
      if (best >= 60 && ex.harder) return { kind: "harder", text: `${best} s on every set last time. Try ${EXERCISE_BY_KEY.get(ex.harder)?.name ?? ex.harder} instead.` };
      return { kind: "up", text: `${best} s on every set last time. Try ${Math.min(90, best + 5)} s.`, seconds: Math.min(90, best + 5) };
    }
    return { kind: "hold", text: `Aim for ${item.seconds} s on every set before adding time.`, seconds: item.seconds };
  }
  if (!item.reps) return null;
  const [lo, hi] = item.reps;
  const reps = sets.map((s) => s.reps ?? 0);
  const weights = sets.map((s) => s.weight_kg ?? 0);
  const w = Math.max(...weights);
  const allTop = reps.length >= Math.min(item.sets, 2) && reps.every((r) => r >= hi);
  const summary = `${reps.length} × ${Math.min(...reps)}${Math.max(...reps) !== Math.min(...reps) ? `-${Math.max(...reps)}` : ""}${w > 0 ? ` at ${w} kg` : ""}`;
  if (allTop && !hard) {
    if (ex.weighted && w > 0) return { kind: "up", text: `${summary} last time. Try ${r1(w + step(w))} kg for ${lo} reps or more.`, weight_kg: r1(w + step(w)), reps: lo };
    if (!ex.weighted && hi + 2 <= 20) return { kind: "up", text: `${summary} last time. Try ${hi + 2} reps.`, reps: hi + 2 };
    if (ex.harder) return { kind: "harder", text: `${summary} last time. Ready for ${EXERCISE_BY_KEY.get(ex.harder)?.name ?? ex.harder}.` };
  }
  if (hard) return { kind: "hold", text: `Last session felt very hard. Repeat ${w > 0 ? `${w} kg ` : ""}and aim for ${lo}-${hi} reps with better form.`, weight_kg: w || undefined, reps: lo };
  return { kind: "hold", text: `${summary} last time. Stay here until every set reaches ${hi} reps.`, weight_kg: w || undefined, reps: hi };
}

// ---------- Readiness and recovery ----------

export interface ReadinessInput {
  sleepLastNightMin: number | null;
  restingHr: number | null;
  restingHrBaseline: number | null;
  hrv: number | null;
  hrvBaseline: number | null;
  /** Workouts in the last 3 days, newest first. */
  recent: { performed_on: string; rpe: number | null; pain: boolean; pain_area: string | null }[];
  today: string;
  /** Symptom names logged in the last 24 hours. */
  symptoms: string[];
  /** Highest temperature in the last 24 hours, °C. */
  maxTempC: number | null;
  /** Latest blood pressure in the last 24 hours. */
  bp: { sys: number; dia: number } | null;
  /** Latest glucose reading in the last hour, mg/dL. */
  glucose: number | null;
}
export interface Readiness {
  level: "go" | "easy" | "rest" | "stop";
  title: string;
  reasons: string[];
  missing: string[];
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
/** Typical value over the previous days (median), or null with fewer than 4 days. */
export function baseline(values: number[]): number | null { return values.length >= 4 ? median(values) : null; }

const hm = (min: number) => `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, "0")} min`;

export function readiness(x: ReadinessInput): Readiness {
  const stop: string[] = [], rest: string[] = [], easy: string[] = [], missing: string[] = [];
  const sym = x.symptoms.map((s) => s.toLowerCase());
  const warn = x.symptoms.filter((s) => /chest (pain|tight|pressure)|faint|black(ed)? ?out|dizz|breathless|short(ness)? of breath|palpitat|irregular heart/i.test(s));
  if (warn.length) stop.push(`You logged ${warn.join(", ").toLowerCase()} in the last day. Don't exercise until a doctor has checked it. If you have chest pain now, call 112 or 108.`);
  if (x.bp && (x.bp.sys >= 180 || x.bp.dia >= 110)) stop.push(`Blood pressure ${x.bp.sys}/${x.bp.dia} is too high to exercise. Rest 5 minutes and measure again; if it stays this high, contact your doctor today.`);
  if (x.glucose != null && x.glucose < 70) stop.push(`Glucose ${x.glucose} mg/dL is low. Treat it first (15 g of fast sugar), recheck in 15 minutes, and only exercise once it is above 100.`);
  if ((x.maxTempC != null && x.maxTempC >= 38) || sym.some((s) => /fever|flu|covid|body ache|chills/.test(s))) rest.push(x.maxTempC != null && x.maxTempC >= 38 ? `Temperature ${x.maxTempC.toFixed(1)} °C in the last day. Rest until you've been fever-free for 24 hours.` : "You logged fever-like symptoms. Rest until you've been fever-free for 24 hours.");
  else if (sym.some((s) => /cold|cough|sore throat|runny nose|blocked nose|congest/.test(s))) easy.push("Cold symptoms: keep it light, and rest if it spreads to your chest or you feel feverish.");
  if (x.glucose != null && x.glucose > 250) easy.push(`Glucose ${x.glucose} mg/dL is high. Keep it light, drink water, and if you have type 1 diabetes check ketones first.`);

  if (x.sleepLastNightMin == null) missing.push("sleep");
  else if (x.sleepLastNightMin < 300) easy.push(`Sleep last night: ${hm(x.sleepLastNightMin)}.`);
  if (x.restingHr == null || x.restingHrBaseline == null) missing.push("resting heart rate");
  else if (x.restingHr >= x.restingHrBaseline + 7) easy.push(`Resting heart rate ${Math.round(x.restingHr)} bpm, ${Math.round(x.restingHr - x.restingHrBaseline)} above your usual ${Math.round(x.restingHrBaseline)}.`);
  if (x.hrv == null || x.hrvBaseline == null) missing.push("heart rate variability");
  else if (x.hrv <= x.hrvBaseline * 0.75) easy.push(`Heart rate variability ${Math.round(x.hrv)} ms, well below your usual ${Math.round(x.hrvBaseline)} ms.`);

  const yesterday = addDays(x.today, -1), before = addDays(x.today, -2);
  const hardOn = (d: string) => x.recent.some((r) => r.performed_on === d && (r.rpe ?? 0) >= 8);
  if (hardOn(yesterday) && hardOn(before)) easy.push("Two hard sessions in a row. An easier day helps you recover.");
  const sore = x.recent.find((r) => r.pain && (r.performed_on === yesterday || r.performed_on === x.today));
  if (sore) easy.push(`You noted ${sore.pain_area && sore.pain_area !== "other" ? `${JOINT_LABEL[sore.pain_area as Joint]?.toLowerCase() ?? sore.pain_area} ` : ""}pain after your last workout. Skip anything that brings it back.`);

  if (stop.length) return { level: "stop", title: "No exercise today", reasons: stop, missing };
  if (rest.length || easy.length >= 2) return { level: "rest", title: "Take a rest day", reasons: [...rest, ...easy], missing };
  if (easy.length) return { level: "easy", title: "Go easy today", reasons: easy, missing };
  return { level: "go", title: "Good to train", reasons: [], missing };
}

/** What to do on a rest or easy day. Fixed, sensible advice; nothing is invented about you. */
export function restDayGuide(level: Readiness["level"]): string[] {
  if (level === "stop") return ["Rest and follow the advice above.", "Drink water and eat normally.", "Come back to training once you feel well or a doctor says it's fine."];
  if (level === "rest") return ["A 15-20 minute easy walk is fine if you feel up to it.", "Gentle stretching for 10 minutes (the mobility routine).", "Aim for 7-9 hours of sleep tonight.", "Drink water through the day and include protein at each meal."];
  return ["Walk 20-30 minutes at an easy, chatty pace.", "Do the mobility routine: about 10 minutes of gentle stretches.", "Get to bed on time; most recovery happens during sleep.", "Include protein at each meal and drink water through the day."];
}

/** An easier version of today's session: fewer sets, no new weight, and no exercises that load a sore joint. */
export function easyVersion(day: PlanDay, sore: Joint[] = []): PlanDay {
  const items = day.items
    .filter((it) => !EXERCISE_BY_KEY.get(it.key)?.loads.some((j) => sore.includes(j)))
    .map((it) => ({ ...it, sets: Math.max(1, it.sets - 1), minutes: it.minutes ? Math.max(10, Math.round(it.minutes * 0.6)) : it.minutes }));
  return { ...day, title: `${day.title} (easy)`, items, estMin: estimateMin(items) };
}

// ---------- The week so far ----------

export interface WeekTotals { activeMin: number; strengthDays: number; targetMin: number; targetStrength: number; text: string }

/** Activity against the WHO adult guideline: 150 minutes of moderate activity and strength on 2 days. */
export function weekTotals(sessions: { session_date: string; duration_min: number; exercise_type: string }[]): WeekTotals {
  const activeMin = sessions.filter((s) => s.exercise_type !== "stretching").reduce((s, x) => s + x.duration_min, 0);
  const strengthDays = new Set(sessions.filter((s) => /strength|weight/.test(s.exercise_type)).map((s) => s.session_date)).size;
  const left = Math.max(0, 150 - activeMin), sLeft = Math.max(0, 2 - strengthDays);
  const text = !left && !sLeft
    ? "You've met the weekly guideline: 150 active minutes and strength work on 2 days."
    : [left ? `${left} more active minutes` : null, sLeft ? `strength work on ${sLeft} more day${sLeft === 1 ? "" : "s"}` : null].filter(Boolean).join(" and ") + " to reach the weekly guideline.";
  return { activeMin, strengthDays, targetMin: 150, targetStrength: 2, text: text.charAt(0).toUpperCase() + text.slice(1) };
}
