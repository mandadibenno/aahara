import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "../components/icons.tsx";
import { checkTargetWeight, bmi, bmiCategoryAsian } from "@core/weight.ts";
import { supabase } from "../lib/supabase.ts";
import { callFunction } from "../lib/api.ts";
import { useProfile, useUserId } from "../lib/hooks.ts";
import { enablePush, pushSupported } from "../lib/push.ts";
import { fmt } from "../lib/format.ts";
import type { ConsentKind, Profile, TargetsResult } from "../lib/types.ts";
import { Alert, Button, Card, Field, Segmented, Switch, useToast } from "../components/ui.tsx";
import { Logo, Orb } from "../components/brand.tsx";

const STEPS = ["Privacy", "About you", "Body & goal", "Routine", "Food", "Health", "Reminders", "Your targets"];

const ACTIVITY = [
  { value: "sedentary", label: "Mostly sitting", sub: "Desk job, little walking" },
  { value: "light", label: "Lightly active", sub: "Desk job plus walks 3+ days a week" },
  { value: "moderate", label: "Moderately active", sub: "Exercise 3-5 days a week or on your feet" },
  { value: "active", label: "Very active", sub: "Hard exercise most days or physical job" },
] as const;

interface Med { name: string; dose: string; times: string }

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 30);

export function Onboarding() {
  const uid = useUserId();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: profile } = useProfile();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [targets, setTargets] = useState<TargetsResult | null>(null);

  const [consent, setConsent] = useState<Partial<Record<ConsentKind, boolean>>>({ terms: false, health_data: false, ai_processing: true, wearable_sync: false, partner_sharing: false, notifications: false });
  const [f, setF] = useState({
    display_name: "", sex: "" as Profile["sex"] | "", date_of_birth: "", height_cm: "", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
    weight: "", goal_type: "lose" as "lose" | "maintain" | "gain", target: "", pace: "0.5", scale_bmr: "", scale_water: "",
    wake_time: "06:30", sleep_time: "22:30", work_start: "09:30", work_end: "18:30", lunch_at_work: true, activity_level: "light" as Profile["activity_level"], steps_target: "8000",
    diet_type: "" as Profile["diet_type"] | "", allergies: "", likes: "", dislikes: "", cuisine_notes: "", cooking_notes: "", budget_notes: "",
    plan_prep_time: "21:00", auto_plan: true,
  });
  const [conditions, setConditions] = useState<string[]>([]);
  const [condInput, setCondInput] = useState("");
  const [meds, setMeds] = useState<Med[]>([]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const [seeded, setSeeded] = useState<string | null>(null);
  if (profile && seeded !== profile.id) {
    setSeeded(profile.id);
    setF((x) => ({ ...x, display_name: x.display_name || profile.display_name }));
  }

  const targetCheck = useMemo(() => {
    const h = Number(f.height_cm), t = Number(f.target);
    return h > 0 && t > 0 ? checkTargetWeight(h, t) : null;
  }, [f.height_cm, f.target]);

  function validate(): string | null {
    switch (step) {
      case 0: return consent.terms && consent.health_data ? null : "Ojas needs these two consents to store your health information.";
      case 1:
        if (!f.display_name.trim()) return "Add your name.";
        if (!f.sex) return "Choose the option used for calorie formulas.";
        if (!f.date_of_birth || f.date_of_birth > new Date().toISOString().slice(0, 10)) return "Add your date of birth.";
        if (!(Number(f.height_cm) >= 120 && Number(f.height_cm) <= 230)) return "Height should be in centimetres (120-230).";
        return null;
      case 2:
        if (!(Number(f.weight) >= 30 && Number(f.weight) <= 300)) return "Enter your current weight in kg.";
        if (f.goal_type !== "maintain" && !(Number(f.target) >= 30)) return "Enter a target weight in kg.";
        if (f.goal_type === "lose" && Number(f.target) >= Number(f.weight)) return "For weight loss, the target should be below your current weight.";
        if (targetCheck && !targetCheck.ok) return targetCheck.message;
        return null;
      case 4: return f.diet_type ? null : "Choose your diet type.";
      default: return null;
    }
  }

  async function next() {
    const problem = validate();
    if (problem) return setError(problem);
    setError(null);
    if (step === 0) {
      setBusy(true);
      for (const k of ["terms", "health_data", "ai_processing"] as ConsentKind[]) {
        await supabase.rpc("set_consent", { p_kind: k, p_granted: consent[k] });
      }
      setBusy(false);
    }
    if (step === STEPS.length - 2) return finish();
    setStep((s) => s + 1);
    window.scrollTo({ top: 0 });
  }

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      const weight = Number(f.weight);
      const target = f.goal_type === "maintain" ? weight : Number(f.target);
      const up = await supabase.from("profiles").update({
        display_name: f.display_name.trim().slice(0, 80), sex: f.sex, date_of_birth: f.date_of_birth, height_cm: Number(f.height_cm), timezone: f.timezone,
        activity_level: f.activity_level, diet_type: f.diet_type, allergies: list(f.allergies), likes: list(f.likes), dislikes: list(f.dislikes),
        cuisine_notes: f.cuisine_notes || null, cooking_notes: f.cooking_notes || null, budget_notes: f.budget_notes || null,
        wake_time: f.wake_time, sleep_time: f.sleep_time, work_start: f.work_start || null, work_end: f.work_end || null, lunch_at_work: f.lunch_at_work,
        steps_target: Number(f.steps_target) || 8000,
        scale_bmr: f.scale_bmr ? Number(f.scale_bmr) : null, scale_body_water_kg: f.scale_water ? Number(f.scale_water) : null,
      }).eq("id", uid);
      if (up.error) throw up.error;
      await supabase.from("goals").update({ active: false }).eq("user_id", uid).eq("active", true);
      const g = await supabase.from("goals").insert({ user_id: uid, goal_type: f.goal_type, start_weight_kg: weight, target_weight_kg: target, preferred_rate_kg_week: f.goal_type === "maintain" ? null : Number(f.pace) });
      if (g.error) throw g.error;
      const w = await supabase.from("weight_logs").insert({ user_id: uid, weight_kg: weight, provenance: "self_reported", note: "Starting weight" });
      if (w.error) throw w.error;
      if (conditions.length) await supabase.from("health_conditions").insert(conditions.map((name) => ({ user_id: uid, name, provenance: "self_reported" })));
      for (const m of meds.filter((x) => x.name.trim())) {
        const times = m.times.split(",").map((t) => t.trim()).filter((t) => /^\d{1,2}:\d{2}$/.test(t)).map((t) => t.padStart(5, "0"));
        const ins = await supabase.from("medications").insert({ user_id: uid, name: m.name.trim(), dose: m.dose || null, times }).select("id").single();
        if (!ins.error && times.length) {
          await supabase.from("reminders").insert({ user_id: uid, kind: "medication", title: `Medicine: ${m.name.trim()}`, body: m.dose ? `Take ${m.dose} as prescribed.` : "Take as prescribed.", schedule: { times }, medication_id: ins.data.id });
        }
      }
      await supabase.from("user_settings").update({ plan_prep_time: f.plan_prep_time, auto_plan: f.auto_plan }).eq("user_id", uid);
      await supabase.rpc("seed_default_reminders");
      const done = await supabase.from("profiles").update({ onboarded_at: new Date().toISOString() }).eq("id", uid);
      if (done.error) throw done.error;
      setTargets(await callFunction<TargetsResult>("targets", {}));
      setStep(STEPS.length - 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong while saving.");
    } finally {
      setBusy(false);
    }
  }

  async function turnOnPush() {
    const r = await enablePush(uid);
    if (r === "granted") {
      await supabase.rpc("set_consent", { p_kind: "notifications", p_granted: true });
      toast("Notifications are on.");
    } else toast(r === "denied" ? "Notifications were blocked in the browser." : "This browser can't receive notifications.");
  }

  const h = Number(f.height_cm), wkg = Number(f.weight);
  const currentBmi = h > 0 && wkg > 0 ? bmi(wkg, h) : null;

  return (
    <div className="stack stack-lg" style={{ maxWidth: 560, margin: "0 auto" }}>
      <div className="row between" style={{ paddingTop: 8 }}><Logo size={28} /><span className="xs muted tnum">{step + 1} / {STEPS.length}</span></div>
      <div className="stack" style={{ ["--gap" as string]: "10px" }}>
        <div className="row nowrap" style={{ ["--gap" as string]: "4px" }} aria-hidden>
          {STEPS.map((_, i) => <span key={i} style={{ flex: 1, height: 4, borderRadius: 4, background: i <= step ? "var(--primary)" : "var(--ring-track)", transition: "background 400ms" }} />)}
        </div>
        {step === 0 && (
          <div className="agent-card" style={{ marginTop: 10 }}>
            <Orb size={44} />
            <p className="says">Hi, I'm Ojas. I'll learn a little about you so your plans, targets and reminders fit your real life. It takes about three minutes.</p>
          </div>
        )}
        <span className="eyebrow" style={{ marginTop: 6 }}>Step {step + 1}</span>
        <h1 key={step} className="page">{STEPS[step]}</h1>
      </div>

      {step === 0 && (
        <div className="stack">
          <p className="muted">Ojas stores sensitive health information. You choose what it may do, and can change any of this later in Settings → Privacy.</p>
          {([
            ["terms", "I agree to the terms and privacy notice", "Required. Your data is used only to run Ojas for you."],
            ["health_data", "Store my health information", "Required. Weight, food, reports and wearable data are kept in a private, encrypted database that only you can read."],
            ["ai_processing", "Let AI analyse my data", "Meal plans, food photos, reports and the assistant use Google's Gemini API (free tier). Data is sent over an encrypted connection for each request. On the free tier Google may use what is sent, including report contents, to improve its products, and human reviewers may read it. Without this, AI features stay off."],
          ] as [ConsentKind, string, string][]).map(([k, label, help]) => (
            <label className="check" key={k}>
              <input type="checkbox" checked={consent[k]} onChange={(e) => setConsent((c) => ({ ...c, [k]: e.target.checked }))} />
              <span><span className="bold">{label}</span><span className="small muted" style={{ display: "block" }}>{help}</span></span>
            </label>
          ))}
          <Alert tone="info" title="Not a doctor">Ojas gives general nutrition and wellness guidance. It never diagnoses or changes prescribed treatment.</Alert>
        </div>
      )}

      {step === 1 && (
        <div className="stack">
          <Field label="Name">{(id) => <input id={id} className="input" value={f.display_name} onChange={(e) => set("display_name", e.target.value)} />}</Field>
          <Field label="Sex used for calorie formulas" hint="Metabolic formulas differ by sex. Choose 'Prefer not to say' to use an average.">
            {() => (
              <Segmented label="Sex" value={(f.sex || "") as string} onChange={(v) => set("sex", v as Profile["sex"])}
                options={[{ value: "female", label: "Female" }, { value: "male", label: "Male" }, { value: "unspecified", label: "Prefer not to say" }]} />
            )}
          </Field>
          <div className="grid-2">
            <Field label="Date of birth">{(id) => <input id={id} className="input" type="date" value={f.date_of_birth} onChange={(e) => set("date_of_birth", e.target.value)} />}</Field>
            <Field label="Height (cm)">{(id) => <input id={id} className="input" inputMode="decimal" value={f.height_cm} onChange={(e) => set("height_cm", e.target.value)} />}</Field>
          </div>
          <Field label="Time zone">{(id) => (
            <select id={id} className="input" value={f.timezone} onChange={(e) => set("timezone", e.target.value)}>
              {(Intl.supportedValuesOf?.("timeZone") ?? ["Asia/Kolkata"]).map((tz) => <option key={tz}>{tz}</option>)}
            </select>
          )}</Field>
        </div>
      )}

      {step === 2 && (
        <div className="stack">
          <div className="grid-2">
            <Field label="Current weight (kg)">{(id) => <input id={id} className="input" inputMode="decimal" value={f.weight} onChange={(e) => set("weight", e.target.value)} />}</Field>
            {f.goal_type !== "maintain" && <Field label="Target weight (kg)">{(id) => <input id={id} className="input" inputMode="decimal" value={f.target} onChange={(e) => set("target", e.target.value)} />}</Field>}
          </div>
          {currentBmi && <p className="small muted">BMI {currentBmi} ({bmiCategoryAsian(currentBmi)} by Asian cut-offs). {targetCheck?.message}</p>}
          <Field label="Goal">{() => (
            <Segmented label="Goal" value={f.goal_type} onChange={(v) => set("goal_type", v)} options={[{ value: "lose", label: "Lose weight" }, { value: "maintain", label: "Maintain" }, { value: "gain", label: "Gain" }]} />
          )}</Field>
          {f.goal_type === "lose" && (
            <Field label="Pace" hint="0.5 kg a week is sustainable for most people. The app never goes below a safe calorie floor.">{() => (
              <Segmented label="Pace" value={f.pace} onChange={(v) => set("pace", v)} options={[{ value: "0.25", label: "Gentle 0.25" }, { value: "0.5", label: "Steady 0.5" }, { value: "0.75", label: "Faster 0.75" }]} />
            )}</Field>
          )}
          <details className="card soft">
            <summary className="bold" style={{ cursor: "pointer" }}>Have a smart scale? (optional)</summary>
            <div className="stack" style={{ marginTop: 12 }}>
              <p className="small muted">These improve the BMR estimate. They're scale estimates, not clinical measurements.</p>
              <div className="grid-2">
                <Field label="BMR shown (kcal)">{(id) => <input id={id} className="input" inputMode="numeric" value={f.scale_bmr} onChange={(e) => set("scale_bmr", e.target.value)} />}</Field>
                <Field label="Total body water (kg)">{(id) => <input id={id} className="input" inputMode="decimal" value={f.scale_water} onChange={(e) => set("scale_water", e.target.value)} />}</Field>
              </div>
            </div>
          </details>
        </div>
      )}

      {step === 3 && (
        <div className="stack">
          <div className="grid-2">
            <Field label="Wake up">{(id) => <input id={id} className="input" type="time" value={f.wake_time} onChange={(e) => set("wake_time", e.target.value)} />}</Field>
            <Field label="Sleep">{(id) => <input id={id} className="input" type="time" value={f.sleep_time} onChange={(e) => set("sleep_time", e.target.value)} />}</Field>
            <Field label="Work starts">{(id) => <input id={id} className="input" type="time" value={f.work_start} onChange={(e) => set("work_start", e.target.value)} />}</Field>
            <Field label="Work ends">{(id) => <input id={id} className="input" type="time" value={f.work_end} onChange={(e) => set("work_end", e.target.value)} />}</Field>
          </div>
          <Switch checked={f.lunch_at_work} onChange={(v) => set("lunch_at_work", v)} label="I carry a lunchbox to work" description="Plans will use dishes that travel well." />
          <div className="stack" role="radiogroup" aria-label="Activity level">
            <span className="bold">Activity level</span>
            {ACTIVITY.map((a) => (
              <label key={a.value} className="check">
                <input type="radio" name="activity" checked={f.activity_level === a.value} onChange={() => set("activity_level", a.value)} />
                <span><span className="bold">{a.label}</span><span className="small muted" style={{ display: "block" }}>{a.sub}</span></span>
              </label>
            ))}
          </div>
          <Field label="Daily steps goal">{(id) => <input id={id} className="input" inputMode="numeric" value={f.steps_target} onChange={(e) => set("steps_target", e.target.value)} />}</Field>
        </div>
      )}

      {step === 4 && (
        <div className="stack">
          <Field label="Diet">{() => (
            <Segmented label="Diet" value={(f.diet_type || "") as string} onChange={(v) => set("diet_type", v as Profile["diet_type"])}
              options={[{ value: "nonveg", label: "Non-veg" }, { value: "egg", label: "Eggetarian" }, { value: "veg", label: "Vegetarian" }, { value: "vegan", label: "Vegan" }]} />
          )}</Field>
          <Field label="Allergies or intolerances" hint="Comma separated, e.g. peanuts, lactose. Plans will never include these.">{(id) => <input id={id} className="input" value={f.allergies} onChange={(e) => set("allergies", e.target.value)} />}</Field>
          <Field label="Foods you love">{(id) => <input id={id} className="input" placeholder="pesarattu, chicken biryani, guava" value={f.likes} onChange={(e) => set("likes", e.target.value)} />}</Field>
          <Field label="Foods you avoid">{(id) => <input id={id} className="input" placeholder="bitter gourd, oats" value={f.dislikes} onChange={(e) => set("dislikes", e.target.value)} />}</Field>
          <Field label="Cuisine (optional)">{(id) => <input id={id} className="input" placeholder="Telangana home food, some North Indian" value={f.cuisine_notes} onChange={(e) => set("cuisine_notes", e.target.value)} />}</Field>
          <Field label="Cooking (optional)">{(id) => <input id={id} className="input" placeholder="Cook at home, pressure cooker, 30 min on weekdays" value={f.cooking_notes} onChange={(e) => set("cooking_notes", e.target.value)} />}</Field>
          <Field label="Budget (optional)">{(id) => <input id={id} className="input" placeholder="Moderate; fish twice a week is fine" value={f.budget_notes} onChange={(e) => set("budget_notes", e.target.value)} />}</Field>
        </div>
      )}

      {step === 5 && (
        <div className="stack">
          <p className="muted">Optional. Add conditions and prescribed medicines so plans and reminders account for them. You can upload lab reports later.</p>
          <Field label="Health conditions">{(id) => (
            <div className="row nowrap">
              <input id={id} className="input" placeholder="e.g. PCOS, hypothyroidism" value={condInput} onChange={(e) => setCondInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && condInput.trim()) { e.preventDefault(); setConditions((c) => [...c, condInput.trim()]); setCondInput(""); } }} />
              <Button type="button" variant="secondary" onClick={() => { if (condInput.trim()) { setConditions((c) => [...c, condInput.trim()]); setCondInput(""); } }}>Add</Button>
            </div>
          )}</Field>
          {conditions.length > 0 && <div className="row">{conditions.map((c, i) => <button key={i} type="button" className="chip" onClick={() => setConditions((x) => x.filter((_, j) => j !== i))} aria-label={`Remove ${c}`}>{c} ×</button>)}</div>}
          <div className="stack">
            <span className="bold">Prescribed medicines</span>
            {meds.map((m, i) => (
              <div key={i} className="card soft stack">
                <input className="input" aria-label="Medicine name" placeholder="Name" value={m.name} onChange={(e) => setMeds((x) => x.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} />
                <div className="grid-2">
                  <input className="input" aria-label="Dose" placeholder="Dose, e.g. 50 mcg" value={m.dose} onChange={(e) => setMeds((x) => x.map((y, j) => (j === i ? { ...y, dose: e.target.value } : y)))} />
                  <input className="input" aria-label="Reminder times" placeholder="Times, e.g. 07:00, 21:00" value={m.times} onChange={(e) => setMeds((x) => x.map((y, j) => (j === i ? { ...y, times: e.target.value } : y)))} />
                </div>
              </div>
            ))}
            <Button type="button" variant="secondary" onClick={() => setMeds((x) => [...x, { name: "", dose: "", times: "" }])}>Add a medicine</Button>
            <p className="xs muted">Ojas only reminds you on the schedule you enter. It never suggests changing medicines.</p>
          </div>
        </div>
      )}

      {step === 6 && (
        <div className="stack">
          <Card className="flat">
            <Switch checked={f.auto_plan} onChange={(v) => set("auto_plan", v)} label="Prepare tomorrow's meals every evening" description="The agent reviews your day and plans the next one in the background." />
            <Field label="Preparation time">{(id) => <input id={id} className="input" type="time" value={f.plan_prep_time} onChange={(e) => set("plan_prep_time", e.target.value)} />}</Field>
          </Card>
          <Card className="flat stack">
            <span className="bold">Notifications</span>
            <p className="small muted">Context-aware reminders: water only when you're behind, walks only when steps are low, meals with your planned dish. Medicine reminders always arrive on time.</p>
            <Button type="button" variant="secondary" onClick={turnOnPush} disabled={!pushSupported()}>{pushSupported() ? "Turn on notifications" : "Not available in this browser"}</Button>
            <p className="xs muted">On iPhone, add Ojas to your home screen first (Share → Add to Home Screen).</p>
          </Card>
          <Alert tone="info" title="Partner">After setup, open Partner to invite your partner. You'll both choose exactly what to share.</Alert>
        </div>
      )}

      {step === 7 && targets && (
        <div className="stack">
          <Card className="hero stack">
            <span className="eyebrow" style={{ color: "var(--accent)" }}>Your daily target</span>
            <span className="display num" style={{ fontSize: "3rem", lineHeight: 1 }}>{fmt(targets.targets.kcal)}<span style={{ fontSize: "1.1rem" }}> kcal</span></span>
            <div className="grid-3 small">
              <div><span className="bold tnum">{targets.targets.protein_g} g</span><br /><span className="muted">protein</span></div>
              <div><span className="bold tnum">{targets.targets.fibre_g}+ g</span><br /><span className="muted">fibre</span></div>
              <div><span className="bold tnum">{fmt(targets.targets.water_ml / 1000, 1)} L</span><br /><span className="muted">water</span></div>
            </div>
          </Card>
          <Card title="How we worked it out" className="flat">
            <ul className="small stack" style={{ paddingLeft: 18, margin: 0 }}>
              <li>BMR {fmt(targets.bmr.value)} kcal: average of {targets.bmr.methods.map((m) => `${m.name} ${fmt(m.value)}`).join(", ")}.</li>
              <li>Daily energy use (TDEE) about {fmt(targets.tdee.used)} kcal for your activity level.</li>
              <li>{targets.calorie.deficit > 0 ? `A ${fmt(targets.calorie.deficit)} kcal daily deficit, about ${targets.calorie.ratePerWeekKg} kg a week.` : "No deficit: maintenance."}</li>
              {targets.calorie.notes.map((n) => <li key={n}>{n}</li>)}
              <li>It adapts automatically as you log food and weigh in.</li>
            </ul>
          </Card>
          <Button block onClick={() => { void qc.invalidateQueries(); nav("/", { replace: true }); }}>Go to Today</Button>
        </div>
      )}

      {error && <Alert tone="bad">{error}</Alert>}
      {step < STEPS.length - 1 && (
        <div className="row nowrap" style={{ position: "sticky", bottom: "calc(12px + env(safe-area-inset-bottom))", padding: 8, margin: "0 -8px", borderRadius: 22, background: "color-mix(in srgb, var(--bg) 85%, transparent)", backdropFilter: "blur(10px)" }}>
          {step > 0 && <Button variant="secondary" onClick={() => setStep((s) => s - 1)} disabled={busy}>Back</Button>}
          <Button className="grow" onClick={next} loading={busy}>{step === STEPS.length - 2 ? "Save and calculate" : "Continue"}</Button>
        </div>
      )}
      {step === 0 && <p className="xs muted center"><ShieldCheck size={14} aria-hidden /> Encrypted in transit and at rest. Export or delete everything at any time.</p>}
    </div>
  );
}
