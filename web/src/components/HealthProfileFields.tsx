// Pieces of the health profile, shared by onboarding and the Health profile screen.
import { useState } from "react";
import { foodRulesFor } from "@core/foodRules.ts";
import type { Profile } from "../lib/types.ts";
import { todayLocal } from "../lib/format.ts";
import { Button, Field, Segmented } from "./ui.tsx";

export const FOCUS = [
  { value: "weight", label: "Weight" },
  { value: "blood_sugar", label: "Blood sugar" },
  { value: "heart", label: "Heart health" },
  { value: "energy", label: "More energy" },
  { value: "sleep", label: "Better sleep" },
  { value: "fitness", label: "Fitness" },
  { value: "digestion", label: "Digestion" },
  { value: "stress", label: "Less stress" },
] as const;

export const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "hi", label: "हिन्दी" },
  { value: "te", label: "తెలుగు" },
] as const;

/** Common conditions, worded as people say them. Each maps to food rules where one exists. */
export const COMMON_CONDITIONS = [
  "Type 2 diabetes", "Prediabetes", "High blood pressure", "High cholesterol", "Hypothyroidism",
  "PCOS", "Fatty liver", "Gout", "Kidney disease", "Anaemia", "Acid reflux",
];

export type Lifestyle = Pick<Profile, "sleep_quality" | "stress_level" | "smoking" | "alcohol" | "work_pattern">;

/** Multi-select chips. */
export function Picks<T extends string>({ label, options, value, onChange, max }: { label: string; options: readonly { value: T; label: string }[]; value: T[]; onChange: (v: T[]) => void; max?: number }) {
  return (
    <div className="row" role="group" aria-label={label} style={{ ["--gap" as string]: "8px" }}>
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <button key={o.value} type="button" className="pick" aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => v !== o.value) : max && value.length >= max ? value : [...value, o.value])}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function FocusField({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  return (
    <Field label="What would you most like help with?" hint="Pick up to three. Today and your plans put these first.">
      {() => <Picks label="Health focus" options={FOCUS} value={value} onChange={onChange} max={3} />}
    </Field>
  );
}

export function LanguageField({ value, onChange }: { value: Profile["language"]; onChange: (v: Profile["language"]) => void }) {
  return (
    <Field label="Language for Ojas's replies" hint="The assistant and your daily notes answer in this language. Screens stay in English for now.">
      {() => <Segmented label="Language" value={value} onChange={onChange} options={[...LANGUAGES]} />}
    </Field>
  );
}

export function LifeStageField({ value, onChange }: { value: Profile["life_stage"]; onChange: (v: Profile["life_stage"]) => void }) {
  return (
    <Field label="Pregnant or breastfeeding?" hint={value === "none" ? "Ojas never plans weight loss during pregnancy or while breastfeeding." : "Weight loss is paused. Ojas plans for your usual needs and food safety; your doctor or dietitian sets the extra you need."}>
      {() => (
        <Segmented label="Life stage" value={value} onChange={onChange}
          options={[{ value: "none", label: "Neither" }, { value: "pregnant", label: "Pregnant" }, { value: "breastfeeding", label: "Breastfeeding" }]} />
      )}
    </Field>
  );
}

/** Single choice as wrapping chips; tapping the chosen one again clears it (every answer is optional). */
export function OneOf<T extends string>({ label, value, onChange, options }: { label: string; value: T | null; onChange: (v: T | null) => void; options: { value: T; label: string }[] }) {
  return (
    <div className="row" role="group" aria-label={label} style={{ ["--gap" as string]: "8px" }}>
      {options.map((o) => (
        <button key={o.value} type="button" className="pick" aria-pressed={o.value === value} onClick={() => onChange(o.value === value ? null : o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

const choose = <T extends string>(label: string, value: T | null, onChange: (v: T | null) => void, options: { value: T; label: string }[]) => (
  <Field label={label}>{() => <OneOf label={label} value={value} onChange={onChange} options={options} />}</Field>
);

export function LifestyleFields({ value, onChange }: { value: Lifestyle; onChange: (v: Lifestyle) => void }) {
  const set = <K extends keyof Lifestyle>(k: K) => (v: Lifestyle[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="stack">
      {choose("Work pattern", value.work_pattern, set("work_pattern"), [
        { value: "day", label: "Day job" }, { value: "shift", label: "Shifts" }, { value: "home", label: "At home" },
        { value: "student", label: "Student" }, { value: "retired", label: "Retired" },
      ])}
      {choose("How do you usually sleep?", value.sleep_quality, set("sleep_quality"), [
        { value: "good", label: "Well" }, { value: "fair", label: "Okay" }, { value: "poor", label: "Badly" },
      ])}
      {choose("Stress lately", value.stress_level, set("stress_level"), [
        { value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" },
      ])}
      {choose("Smoking or tobacco", value.smoking, set("smoking"), [
        { value: "never", label: "Never" }, { value: "former", label: "Stopped" }, { value: "current", label: "Yes" },
      ])}
      {choose("Alcohol", value.alcohol, set("alcohol"), [
        { value: "none", label: "None" }, { value: "occasional", label: "Occasionally" }, { value: "weekly", label: "Weekly" }, { value: "daily", label: "Daily" },
      ])}
      <p className="xs muted" style={{ margin: 0 }}>All optional and private to you. Plans and the assistant use them as context, never to judge.</p>
    </div>
  );
}

/** Pick or type conditions, with a live preview of the food rules they bring. */
export function ConditionsField({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState("");
  const add = (c: string) => {
    const t = c.trim().slice(0, 120);
    if (t && !value.some((v) => v.toLowerCase() === t.toLowerCase())) onChange([...value, t]);
  };
  const rules = foodRulesFor({ labs: [], conditions: value, today: todayLocal() });
  const extra = value.filter((v) => !COMMON_CONDITIONS.includes(v));
  return (
    <div className="stack">
      <Field label="Health conditions" hint="Diagnosed or suspected. Tap the ones that apply, or type your own.">
        {(id) => (
          <div className="stack">
            <Picks label="Common conditions" options={[...COMMON_CONDITIONS, ...extra].map((c) => ({ value: c, label: c }))} value={value} onChange={onChange} />
            <div className="row nowrap">
              <input id={id} className="input" placeholder="Something else" value={text} onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(text); setText(""); } }} />
              <Button type="button" variant="secondary" onClick={() => { add(text); setText(""); }}>Add</Button>
            </div>
          </div>
        )}
      </Field>
      {rules.length > 0 && (
        <div className="card soft stack" style={{ ["--gap" as string]: "6px" }}>
          <span className="bold small">Your plans will follow these food rules</span>
          {rules.map((r) => <span key={r.id} className="small"><span className="bold">{r.title}:</span> {r.summary}.</span>)}
          <span className="xs muted">Lab reports you upload add or refine these.</span>
        </div>
      )}
    </div>
  );
}

export interface MedDraft { id?: string; name: string; dose: string; frequency: string; times: string }

export const parseTimes = (s: string) =>
  [...new Set(s.split(/[,\s]+/).map((t) => t.trim()).filter((t) => /^\d{1,2}:\d{2}$/.test(t) && Number(t.split(":")[0]) < 24 && Number(t.split(":")[1]) < 60).map((t) => t.padStart(5, "0")))].sort();

export function MedicationRows({ value, onChange }: { value: MedDraft[]; onChange: (v: MedDraft[]) => void }) {
  const set = (i: number, k: keyof MedDraft, v: string) => onChange(value.map((m, j) => (j === i ? { ...m, [k]: v } : m)));
  return (
    <div className="stack">
      <span className="bold">Prescribed medicines</span>
      {value.map((m, i) => (
        <div key={m.id ?? `new-${i}`} className="card soft stack">
          <div className="row nowrap">
            <input className="input" aria-label="Medicine name" placeholder="Name" value={m.name} onChange={(e) => set(i, "name", e.target.value)} />
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`Remove ${m.name || "medicine"}`}>Remove</Button>
          </div>
          <div className="grid-2">
            <input className="input" aria-label="Dose" placeholder="Dose, e.g. 50 mcg" value={m.dose} onChange={(e) => set(i, "dose", e.target.value)} />
            <input className="input" aria-label="How often" placeholder="How often, e.g. after breakfast" value={m.frequency} onChange={(e) => set(i, "frequency", e.target.value)} />
          </div>
          <input className="input" aria-label="Reminder times" placeholder="Reminder times, e.g. 07:00, 21:00" value={m.times} onChange={(e) => set(i, "times", e.target.value)} />
          {m.times.trim() && !parseTimes(m.times).length && <span className="xs" style={{ color: "var(--bad)" }}>Use 24-hour times like 07:00 or 21:30.</span>}
        </div>
      ))}
      <Button type="button" variant="secondary" onClick={() => onChange([...value, { name: "", dose: "", frequency: "", times: "" }])}>Add a medicine</Button>
      <p className="xs muted" style={{ margin: 0 }}>Ojas only reminds you on the schedule you enter. It never suggests changing medicines.</p>
    </div>
  );
}
