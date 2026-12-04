// Workouts: a weekly plan built by fixed rules from your setup and health profile, today's
// readiness from sleep, heart data, symptoms and home readings, logging with effort and pain,
// and what to aim for next time. No AI anywhere on this screen.
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  alternatives, easyVersion, EXERCISE_BY_KEY, JOINT_LABEL, JOINTS, nextTarget, readiness, restDayGuide, weekStart, weekTotals,
} from "@core/fitness.ts";
import type { Equipment, Experience, FitnessProfile, Goal, HealthLimits, Joint, LoggedItem, LogLite, PlanDay, PlanItem, Restriction } from "@core/fitness.ts";
import { addDays, ageOn } from "@core/time.ts";
import { supabase } from "../lib/supabase.ts";
import { useConditions, useExercise, useJournal, useProfile, useSleep, useUserId, useVitals, useWearableDaily } from "../lib/hooks.ts";
import { limitsFor, readinessInput, savePlan, useFitnessProfile, useWorkoutLogs, useWorkoutPlan } from "../lib/fitness.ts";
import type { FitnessProfileRow, WorkoutLog, WorkoutPlanRow } from "../lib/fitness.ts";
import { shortDate } from "../lib/format.ts";
import { useToday } from "./Today.tsx";
import { OneOf, Picks } from "../components/HealthProfileFields.tsx";
import { CheckCircle2, Info, Plus, Settings, Trash2 } from "../components/icons.tsx";
import { Alert, Button, Card, Chip, Field, Loading, Sheet, Switch, useToast } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";

const GOALS: { value: Goal; label: string }[] = [
  { value: "general", label: "Overall fitness" }, { value: "weight_loss", label: "Lose fat" }, { value: "strength", label: "Get stronger" },
  { value: "endurance", label: "Stamina" }, { value: "mobility", label: "Move freely" },
];
const LEVELS: { value: Experience; label: string }[] = [
  { value: "beginner", label: "New or returning" }, { value: "intermediate", label: "Train regularly" }, { value: "advanced", label: "Experienced" },
];
const EQUIPMENT: { value: Equipment; label: string }[] = [
  { value: "dumbbells", label: "Dumbbells" }, { value: "bands", label: "Resistance bands" }, { value: "pullup_bar", label: "Pull-up bar" }, { value: "gym", label: "A gym" },
];
const RESTRICTIONS: { value: Restriction; label: string }[] = [
  ...JOINTS.map((j) => ({ value: j as Restriction, label: JOINT_LABEL[j] })),
  { value: "no_jumping", label: "No jumping" }, { value: "no_floor", label: "Can't get down to the floor" },
];
const WEEKDAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LEVEL_TONE = { go: "good", easy: "warn", rest: "warn", stop: "bad" } as const;
const RPE_HINT: Record<number, string> = { 1: "Very easy", 3: "Easy", 5: "Moderate", 7: "Hard, 3 reps left", 8: "Hard, 2 reps left", 9: "Very hard", 10: "All-out" };

function rxText(it: PlanItem): string {
  if (it.minutes) return `${it.minutes} min`;
  const each = it.perSide ? " each side" : "";
  if (it.seconds) return `${it.sets} × ${it.seconds} s${each}`;
  return `${it.sets} × ${it.reps![0]}${it.reps![1] !== it.reps![0] ? `-${it.reps![1]}` : ""}${each}`;
}

export function Workouts() {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const today = useToday();
  const ws = weekStart(today);
  const profile = useProfile();
  const conditions = useConditions();
  const fp = useFitnessProfile();
  const plan = useWorkoutPlan(ws);
  const logs = useWorkoutLogs(60);
  const sleep = useSleep(addDays(today, -1), today);
  const wear = useWearableDaily(addDays(today, -15), today);
  const journal = useJournal(2);
  const vitals = useVitals(2);
  const week = useExercise(ws, addDays(ws, 6));
  const [selected, setSelected] = useState(today);
  const [editing, setEditing] = useState(false);
  const [logging, setLogging] = useState<PlanDay | "free" | null>(null);
  const [useEasy, setUseEasy] = useState(true);
  const [exercise, setExercise] = useState<{ item: PlanItem; day: PlanDay } | null>(null);
  const building = useRef(false);
  const [buildFailed, setBuildFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(id); }, []);

  const p = profile.data;
  const age = p?.date_of_birth ? ageOn(p.date_of_birth, today) : null;
  const conditionNames = useMemo(() => (conditions.data ?? []).filter((c) => c.status !== "resolved").map((c) => c.name), [conditions.data]);
  const limits = useMemo(() => limitsFor(conditionNames, p?.life_stage, age), [conditionNames, p?.life_stage, age]);

  // Build this week's plan the first time the screen is opened in a new week.
  useEffect(() => {
    if (!fp.data || plan.isLoading || plan.data || building.current || buildFailed || conditions.isLoading || profile.isLoading) return;
    building.current = true;
    savePlan(uid, fp.data, limits, ws)
      .then(() => qc.invalidateQueries({ queryKey: ["workout_plan"] }))
      .catch(() => setBuildFailed(true))
      .finally(() => { building.current = false; });
  }, [fp.data, plan.isLoading, plan.data, buildFailed, conditions.isLoading, profile.isLoading, uid, limits, ws, qc]);

  const history: LogLite[] = (logs.data ?? []).map((l) => ({ performed_on: l.performed_on, rpe: l.rpe, pain: l.pain, pain_area: l.pain_area, items: l.items }));
  const ready = readiness(readinessInput({
    today, now, sleep: sleep.data ?? [], wearable: wear.data ?? [], logs: logs.data ?? [], journal: journal.data ?? [], vitals: vitals.data ?? [],
  }));
  const sore = (logs.data ?? []).filter((l) => l.pain && l.pain_area && l.performed_on >= addDays(today, -1)).map((l) => l.pain_area as Joint);

  if (fp.isLoading || profile.isLoading) return <Loading />;
  if (fp.isError) return <Alert tone="bad">Couldn't load your workouts. Check your connection and try again.</Alert>;

  if (!fp.data) {
    return (
      <div className="stack stack-lg">
        <PageHeader eyebrow="Move" title="Workouts" sub="A weekly plan that fits your time, equipment and body, and adapts to how you recover." />
        <Card title="Set up your training">
          <SetupForm limits={limits} existing={null} onSaved={() => undefined} />
        </Card>
      </div>
    );
  }

  const days = plan.data?.plan.days ?? [];
  const planned = days.find((d) => d.date === selected);
  const isToday = selected === today;
  const showEasy = isToday && planned && planned.kind !== "rest" && (ready.level === "easy" || ready.level === "rest");
  const day = planned && showEasy && useEasy ? easyVersion(planned, sore) : planned;
  const loggedOn = (d: string) => (logs.data ?? []).filter((l) => l.performed_on === d);
  const totals = weekTotals(week.data ?? []);

  async function swap(d: PlanDay, from: string, to: string) {
    if (!plan.data) return;
    const ex = EXERCISE_BY_KEY.get(to)!;
    const next = {
      ...plan.data.plan,
      days: plan.data.plan.days.map((x) => x.key !== d.key ? x : { ...x, items: x.items.map((it) => it.key !== from ? it : { ...it, key: ex.key, name: ex.name, unit: ex.unit, perSide: ex.perSide, ...(ex.unit === "seconds" ? { seconds: it.seconds ?? 30, reps: undefined } : ex.unit === "reps" ? { reps: it.reps ?? [10, 12], seconds: undefined } : {}) }) }),
    };
    const { error } = await supabase.from("workout_plans").update({ plan: next }).eq("id", plan.data.id);
    if (error) return toast("Couldn't change the plan.");
    await qc.invalidateQueries({ queryKey: ["workout_plan"] });
    setExercise(null);
    toast(`Swapped in ${ex.name}`);
  }

  async function remove(l: WorkoutLog) {
    if (!window.confirm(`Delete "${l.title}" on ${shortDate(l.performed_on)}?`)) return;
    const { error } = await supabase.from("workout_logs").delete().eq("id", l.id);
    if (error) return toast("Couldn't delete it.");
    void qc.invalidateQueries({ queryKey: ["workout_logs"] });
    void qc.invalidateQueries({ queryKey: ["exercise"] });
  }

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Move" title="Workouts" sub="Your week, built around your time, equipment and body."
        actions={<Button size="sm" variant="secondary" onClick={() => setEditing(true)}><Settings size={16} aria-hidden /> Setup</Button>} />

      {limits.needsClearance && <Alert tone="warn" title="Check with your doctor first">Because of your health profile, please get your doctor's OK before starting. The plan is kept gentle until you change your setup.</Alert>}

      <Card title={<span className="row" style={{ ["--gap" as string]: "8px" }}>Today <Chip tone={LEVEL_TONE[ready.level]}>{ready.title}</Chip></span>}>
        {ready.reasons.length > 0 && <ul className="small stack" style={{ margin: "0 0 8px", paddingLeft: 18, ["--gap" as string]: "4px" }}>{ready.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
        {ready.level === "go" && <p className="small" style={{ margin: 0 }}>Nothing in your sleep, heart data, symptoms or recent workouts suggests holding back.</p>}
        {ready.level !== "go" && (
          <>
            <strong className="small">Instead</strong>
            <ul className="small" style={{ margin: "4px 0 0", paddingLeft: 18 }}>{restDayGuide(ready.level).map((g) => <li key={g}>{g}</li>)}</ul>
          </>
        )}
        {ready.missing.length > 0 && <p className="xs muted" style={{ margin: "8px 0 0" }}>Not checked, no data today: {ready.missing.join(", ")}. A connected watch adds these.</p>}
      </Card>

      <div className="week-strip" role="tablist" aria-label="This week">
        {days.map((d, i) => {
          const done = loggedOn(d.date).length > 0;
          return (
            <button key={d.key} type="button" role="tab" aria-selected={d.date === selected} className={`week-day ${d.date === selected ? "on" : ""} ${d.date === today ? "today" : ""}`} onClick={() => setSelected(d.date)}
              aria-label={`${WEEKDAY[i]} ${shortDate(d.date)}: ${d.title}${done ? ", done" : ""}`}>
              <span className="xs">{WEEKDAY[i]}</span>
              <span className="bold">{Number(d.date.slice(8))}</span>
              <span className={`week-dot ${d.kind}`} aria-hidden>{done ? <CheckCircle2 size={12} aria-hidden /> : null}</span>
            </button>
          );
        })}
      </div>

      {buildFailed && !plan.data ? <Alert tone="bad" title="Couldn't build this week's plan">Check your connection and try again.<div style={{ marginTop: 8 }}><Button size="sm" variant="secondary" onClick={() => setBuildFailed(false)}>Try again</Button></div></Alert> : plan.isLoading || !plan.data ? <Loading label="Building your week" /> : !day ? null : day.kind === "rest" ? (
        <Card title={`${shortDate(day.date)} · Rest day`}>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{restDayGuide("easy").map((g) => <li key={g}>{g}</li>)}</ul>
          {loggedOn(day.date).map((l) => <p key={l.id} className="small" style={{ margin: "8px 0 0" }}><CheckCircle2 size={14} aria-hidden /> Logged: {l.title}, {l.duration_min} min</p>)}
          {day.date <= today && <div style={{ marginTop: 10 }}><Button size="sm" variant="secondary" onClick={() => setLogging("free")}><Plus size={16} aria-hidden /> Log an activity</Button></div>}
        </Card>
      ) : (
        <Card title={`${shortDate(day.date)} · ${day.title}`} action={<span className="small muted">about {day.estMin} min</span>}>
          {showEasy && <div style={{ marginBottom: 10 }}><Switch checked={useEasy} onChange={setUseEasy} label="Use the easy version" description="One set fewer, shorter cardio, and nothing that loads a sore joint." /></div>}
          <ol className="list" style={{ margin: 0, padding: 0, listStyle: "none" }}>
            {day.items.map((it) => {
              const t = nextTarget(it, history.filter((h) => h.performed_on < day.date));
              return (
                <li key={it.key}>
                  <button type="button" className="list-item list-link small" style={{ width: "100%", background: "none", border: 0, textAlign: "left", font: "inherit", cursor: "pointer" }} onClick={() => setExercise({ item: it, day: planned! })}>
                    <span className="grow"><span className="title">{it.name}</span>
                      {(t || it.note) && <span className="xs muted" style={{ display: "block" }}>{t?.text ?? it.note}</span>}</span>
                    <span className="tnum bold" style={{ whiteSpace: "nowrap" }}>{rxText(it)}</span>
                    {t?.kind === "up" || t?.kind === "harder" ? <Chip tone="good">Step up</Chip> : t?.kind === "pain" ? <Chip tone="warn">Pain</Chip> : null}
                  </button>
                </li>
              );
            })}
          </ol>
          {day.items.length === 0 && <p className="small muted">Nothing left for today with the restrictions in place. Take a walk instead.</p>}
          {day.kind === "strength" && <p className="xs muted" style={{ margin: "8px 0 0" }}>{plan.data!.plan.effort} Rest about {Math.round((day.items[0]?.restSec ?? 60) / 15) * 15} s between sets. Warm up with 5 minutes of easy movement.</p>}
          {loggedOn(day.date).map((l) => <p key={l.id} className="small" style={{ margin: "8px 0 0" }}><CheckCircle2 size={14} aria-hidden /> Done: {l.title}, {l.duration_min} min{l.rpe ? `, effort ${l.rpe}/10` : ""}</p>)}
          {day.date <= today ? (
            <div className="row" style={{ marginTop: 12, ["--gap" as string]: "8px" }}>
              <Button onClick={() => setLogging(day)} disabled={ready.level === "stop" && isToday}>Log this workout</Button>
              <Button variant="secondary" onClick={() => setLogging("free")}><Plus size={16} aria-hidden /> Something else</Button>
            </div>
          ) : <p className="xs muted" style={{ marginTop: 10 }}>You can log this on the day.</p>}
          {plan.data!.plan.skipped.length > 0 && <p className="xs muted" style={{ margin: "8px 0 0" }}>{plan.data!.plan.skipped.join(" ")}</p>}
        </Card>
      )}

      <Card title="This week">
        <div className="stack" style={{ ["--gap" as string]: "8px" }}>
          <Bar label="Active minutes" value={totals.activeMin} max={totals.targetMin} unit="min" />
          <Bar label="Strength days" value={totals.strengthDays} max={totals.targetStrength} unit="" />
        </div>
        <p className="small" style={{ margin: "8px 0 0" }}>{totals.text}</p>
        <p className="xs muted" style={{ margin: "4px 0 0" }}>Counts workouts you log here, activities you add on Activity & sleep, and sessions from your watch. Guideline: WHO, for adults.</p>
      </Card>

      {limits.notes.length > 0 && (
        <Card title="From your health profile">
          <ul className="small stack" style={{ margin: 0, paddingLeft: 18, ["--gap" as string]: "6px" }}>{limits.notes.map((n) => <li key={n.source}><strong>{n.source}:</strong> {n.text}</li>)}</ul>
        </Card>
      )}

      {(logs.data?.length ?? 0) > 0 && (
        <Card title="Recent workouts" className="list">
          {logs.data!.slice(0, 10).map((l) => (
            <div key={l.id} className="list-item small">
              <span className="grow"><span className="title">{l.title}</span><br />
                <span className="muted">{shortDate(l.performed_on)} · {l.duration_min} min{l.rpe ? ` · effort ${l.rpe}/10` : ""}{l.pain ? ` · pain${l.pain_area && l.pain_area !== "other" ? ` (${JOINT_LABEL[l.pain_area as Joint].toLowerCase()})` : ""}` : ""}</span></span>
              <button type="button" className="icon-btn" aria-label={`Delete ${l.title} on ${shortDate(l.performed_on)}`} onClick={() => remove(l)}><Trash2 size={15} aria-hidden /></button>
            </div>
          ))}
        </Card>
      )}

      <p className="xs muted">General fitness guidance, not medical advice or rehabilitation. Stop and seek help for chest pain, fainting or unusual breathlessness.</p>

      <Sheet open={editing} onClose={() => setEditing(false)} title="Your training setup">
        {editing && <SetupForm limits={limits} existing={fp.data} onSaved={() => setEditing(false)} />}
      </Sheet>
      <Sheet open={!!logging} onClose={() => setLogging(null)} title={logging === "free" ? "Log an activity" : logging ? `Log: ${logging.title}` : ""}>
        {logging && <LogForm key={logging === "free" ? "free" : logging.key} day={logging === "free" ? null : logging} date={selected <= today ? selected : today} plan={plan.data ?? null} history={history.filter((h) => h.performed_on < (selected <= today ? selected : today))} onDone={() => setLogging(null)} />}
      </Sheet>
      <Sheet open={!!exercise} onClose={() => setExercise(null)} title={exercise?.item.name ?? ""}>
        {exercise && <ExerciseInfo item={exercise.item} profile={fp.data} limits={limits} sore={sore} onSwap={(to) => swap(exercise.day, exercise.item.key, to)} />}
      </Sheet>
    </div>
  );
}

function Bar({ label, value, max, unit }: { label: string; value: number; max: number; unit: string }) {
  const pct = Math.min(100, Math.round((value / max) * 100));
  return (
    <div>
      <div className="row between small"><span>{label}</span><span className="tnum">{value}{unit ? ` ${unit}` : ""} of {max}</span></div>
      <div className="meter" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}><span style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

function ExerciseInfo({ item, profile, limits, sore, onSwap }: { item: PlanItem; profile: FitnessProfile; limits: HealthLimits; sore: Joint[]; onSwap: (to: string) => void }) {
  const ex = EXERCISE_BY_KEY.get(item.key);
  if (!ex) return <p className="small">This exercise is no longer in the library.</p>;
  const alts = alternatives(ex.key, profile, limits, sore).slice(0, 4);
  return (
    <div className="stack">
      <p className="bold" style={{ margin: 0 }}>{rxText(item)}{item.restSec ? ` · rest ${item.restSec} s` : ""}</p>
      <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{ex.cues.map((c) => <li key={c}>{c}</li>)}</ul>
      {ex.loads.length > 0 && <p className="xs muted" style={{ margin: 0 }}>Works your {ex.loads.map((j) => JOINT_LABEL[j].toLowerCase()).join(" and ")}. Mild muscle effort is fine; stop if a joint hurts.</p>}
      {alts.length > 0 && (
        <>
          <strong className="small">Swap for</strong>
          <div className="row" style={{ ["--gap" as string]: "6px" }}>
            {alts.map((a) => <button key={a.key} type="button" className="pick" onClick={() => onSwap(a.key)}>{a.name}</button>)}
          </div>
          <p className="xs muted" style={{ margin: 0 }}>Changes this day's plan only.</p>
        </>
      )}
    </div>
  );
}

function SetupForm({ limits, existing, onSaved }: { limits: HealthLimits; existing: FitnessProfileRow | null; onSaved: () => void }) {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const today = useToday();
  const [goal, setGoal] = useState<Goal>(existing?.goal ?? "general");
  const [experience, setExperience] = useState<Experience>(existing?.experience ?? "beginner");
  const [daysPer, setDaysPer] = useState(existing?.days_per_week ?? 3);
  const [minutes, setMinutes] = useState(existing?.session_min ?? 30);
  const [equipment, setEquipment] = useState<Equipment[]>(existing?.equipment ?? []);
  const [restrictions, setRestrictions] = useState<Restriction[]>(existing?.restrictions ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true); setError(null);
    const row = { user_id: uid, goal, experience, days_per_week: daysPer, session_min: minutes, equipment, restrictions };
    const { error: e } = await supabase.from("fitness_profiles").upsert(row, { onConflict: "user_id" });
    if (e) { setBusy(false); return setError("Couldn't save. Check your connection and try again."); }
    try {
      await savePlan(uid, row, limits, weekStart(today));
    } catch {
      setBusy(false);
      return setError("Saved your setup, but couldn't rebuild this week's plan. Try again.");
    }
    await qc.invalidateQueries({ queryKey: ["fitness_profile"] });
    await qc.invalidateQueries({ queryKey: ["workout_plan"] });
    toast(existing ? "Setup saved. This week's plan is updated." : "Your week is ready.");
    setBusy(false);
    onSaved();
  }

  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Field label="What do you want most?">{() => <OneOf label="Goal" value={goal} onChange={(v) => v && setGoal(v)} options={GOALS} />}</Field>
      <Field label="Experience">{() => <OneOf label="Experience" value={experience} onChange={(v) => v && setExperience(v)} options={LEVELS} />}</Field>
      <Field label="Days a week" hint="At least one rest day is always kept.">{() => <OneOf label="Days a week" value={String(daysPer)} onChange={(v) => v && setDaysPer(Number(v))} options={[1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: String(n) }))} />}</Field>
      <Field label="Minutes per session">{() => <OneOf label="Minutes per session" value={String(minutes)} onChange={(v) => v && setMinutes(Number(v))} options={[15, 20, 30, 45, 60, 75].map((n) => ({ value: String(n), label: `${n}` }))} />}</Field>
      <Field label="Equipment you have" hint="Leave empty for bodyweight only.">{() => <Picks label="Equipment" options={EQUIPMENT} value={equipment} onChange={setEquipment} />}</Field>
      <Field label="Anything to go easy on?" hint="Exercises that load these are left out.">{() => <Picks label="Restrictions" options={RESTRICTIONS} value={restrictions} onChange={setRestrictions} />}</Field>
      {limits.joints.length > 0 && <p className="xs muted" style={{ margin: 0 }}><Info size={12} aria-hidden /> Also spared because of your health profile: {limits.joints.map((j) => JOINT_LABEL[j].toLowerCase()).join(", ")}.</p>}
      {(limits.avoidImpact || limits.avoidSupine || limits.avoidHeavy) && <p className="xs muted" style={{ margin: 0 }}>From your health profile: {[limits.avoidImpact && "no jumping or running", limits.avoidSupine && "no lying flat on your back", limits.avoidHeavy && "no very heavy lifting"].filter(Boolean).join(", ")}.</p>}
      {error && <Alert tone="bad">{error}</Alert>}
      <Button type="submit" block loading={busy}>{existing ? "Save and update this week" : "Build my week"}</Button>
    </form>
  );
}

type SetDraft = { reps: string; weight: string; seconds: string; minutes: string };

function LogForm({ day, date, plan, history, onDone }: { day: PlanDay | null; date: string; plan: WorkoutPlanRow | null; history: LogLite[]; onDone: () => void }) {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const [items, setItems] = useState(() => (day?.items ?? []).map((it) => {
    const t = nextTarget(it, history);
    const ex = EXERCISE_BY_KEY.get(it.key);
    const draft: SetDraft = {
      reps: it.reps ? String(t?.reps ?? it.reps[1]) : "",
      weight: ex?.weighted ? (t?.weight_kg != null ? String(t.weight_kg) : "") : "",
      seconds: it.seconds ? String(t?.seconds ?? it.seconds) : "",
      minutes: it.minutes ? String(it.minutes) : "",
    };
    return { it, weighted: !!ex?.weighted, done: true, sets: Array.from({ length: it.sets }, () => ({ ...draft })) };
  }));
  const [title, setTitle] = useState(day?.title ?? "");
  const [kind, setKind] = useState<WorkoutLog["kind"]>(day ? (day.kind === "rest" ? "other" : day.kind) : "cardio");
  const [duration, setDuration] = useState(String(day?.estMin || 30));
  const [rpe, setRpe] = useState<number | null>(null);
  const [pain, setPain] = useState(false);
  const [painArea, setPainArea] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ pain: boolean } | null>(null);

  const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(",", ".")));
  function setSet(i: number, j: number, k: keyof SetDraft, v: string) {
    setItems(items.map((x, a) => (a !== i ? x : { ...x, sets: x.sets.map((s, b) => (b === j ? { ...s, [k]: v } : s)) })));
  }

  async function save() {
    setError(null);
    const d = Number(duration);
    if (!(d >= 1 && d <= 600)) return setError("Enter how many minutes it took (1-600).");
    if (!title.trim()) return setError("Give it a name, e.g. Evening walk.");
    if (pain && !painArea) return setError("Choose where it hurt.");
    const logged: LoggedItem[] = items.filter((x) => x.done).map((x) => ({
      key: x.it.key, name: x.it.name,
      sets: x.sets.map((s) => ({ reps: num(s.reps), weight_kg: num(s.weight), seconds: num(s.seconds), minutes: num(s.minutes) }))
        .filter((s) => [s.reps, s.weight_kg, s.seconds, s.minutes].some((v) => v != null && Number.isFinite(v) && v > 0))
        .map((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v != null))),
    }));
    const bad = logged.flatMap((l) => l.sets).some((s) => Object.values(s).some((v) => !Number.isFinite(v as number) || (v as number) < 0 || (v as number) > 1000));
    if (bad) return setError("Check the numbers: they should be plain numbers like 12 or 7.5.");
    setBusy(true);
    const { error: e } = await supabase.from("workout_logs").insert({
      user_id: uid, performed_on: date, plan_id: day && plan ? plan.id : null, day_key: day?.key ?? null, kind, title: title.trim().slice(0, 120),
      items: logged, duration_min: Math.round(d), rpe, pain, pain_area: pain ? painArea : null, notes: notes.trim() ? notes.trim().slice(0, 1000) : null,
    });
    setBusy(false);
    if (e) return setError("Couldn't save. Check your connection and try again.");
    void qc.invalidateQueries({ queryKey: ["workout_logs"] });
    void qc.invalidateQueries({ queryKey: ["exercise"] });
    toast("Workout saved");
    if (pain) setSaved({ pain }); else onDone();
  }

  if (saved) {
    return (
      <div className="stack">
        <Alert tone="warn" title="About the pain">Rest that area and swap the exercises that load it next time; the plan shows alternatives. See a doctor or physiotherapist if the pain is sharp, there's swelling, or it lasts more than a few days.</Alert>
        <Button block onClick={onDone}>Done</Button>
      </div>
    );
  }

  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {!day && (
        <>
          <Field label="What did you do?">{(id) => <input id={id} className="input" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Badminton, yoga class, evening walk" />}</Field>
          <Field label="Type">{() => <OneOf label="Type" value={kind} onChange={(v) => v && setKind(v)} options={[{ value: "cardio", label: "Cardio or sport" }, { value: "strength", label: "Strength" }, { value: "mobility", label: "Yoga or stretching" }, { value: "other", label: "Other" }]} />}</Field>
        </>
      )}
      {items.map((x, i) => (
        <div key={x.it.key} className="card stack" style={{ ["--gap" as string]: "6px" }}>
          <label className="row between nowrap small">
            <span className="bold">{x.it.name} <span className="muted">({rxText(x.it)})</span></span>
            <input type="checkbox" checked={x.done} onChange={(e) => setItems(items.map((y, a) => (a === i ? { ...y, done: e.target.checked } : y)))} aria-label={`Did ${x.it.name}`} />
          </label>
          {x.done && x.sets.map((s, j) => (
            <div key={j} className="row nowrap" style={{ ["--gap" as string]: "6px" }}>
              <span className="xs muted" style={{ width: 40 }}>Set {j + 1}</span>
              {x.it.reps && <input className="input num" style={{ width: 64 }} inputMode="numeric" aria-label={`${x.it.name} set ${j + 1} reps`} value={s.reps} onChange={(e) => setSet(i, j, "reps", e.target.value)} />}
              {x.it.reps && <span className="xs muted">reps</span>}
              {x.weighted && <input className="input num" style={{ width: 64 }} inputMode="decimal" aria-label={`${x.it.name} set ${j + 1} weight in kg`} placeholder="kg" value={s.weight} onChange={(e) => setSet(i, j, "weight", e.target.value)} />}
              {x.weighted && <span className="xs muted">kg</span>}
              {x.it.seconds != null && <input className="input num" style={{ width: 64 }} inputMode="numeric" aria-label={`${x.it.name} set ${j + 1} seconds`} value={s.seconds} onChange={(e) => setSet(i, j, "seconds", e.target.value)} />}
              {x.it.seconds != null && <span className="xs muted">s</span>}
              {x.it.minutes != null && <input className="input num" style={{ width: 64 }} inputMode="numeric" aria-label={`${x.it.name} minutes`} value={s.minutes} onChange={(e) => setSet(i, j, "minutes", e.target.value)} />}
              {x.it.minutes != null && <span className="xs muted">min</span>}
            </div>
          ))}
        </div>
      ))}
      <Field label="Total minutes">{(id) => <input id={id} className="input num" style={{ width: 100 }} inputMode="numeric" value={duration} onChange={(e) => setDuration(e.target.value)} />}</Field>
      <Field label="How hard was it overall?" hint={rpe ? `${rpe}/10: ${RPE_HINT[rpe] ?? RPE_HINT[rpe - 1] ?? ""}` : "1 very easy, 10 all-out"}>
        {() => <OneOf label="Effort" value={rpe == null ? null : String(rpe)} onChange={(v) => setRpe(v ? Number(v) : null)} options={Array.from({ length: 10 }, (_, k) => ({ value: String(k + 1), label: String(k + 1) }))} />}
      </Field>
      <Switch checked={pain} onChange={(v) => { setPain(v); if (!v) setPainArea(null); }} label="Something hurt" description="Joint pain, not normal muscle effort. Next time the plan steers you away from it." />
      {pain && <OneOf label="Where" value={painArea} onChange={setPainArea} options={[...JOINTS.map((j) => ({ value: j as string, label: JOINT_LABEL[j] })), { value: "other", label: "Elsewhere" }]} />}
      <Field label="Notes (optional)">{(id) => <textarea id={id} className="input" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
      {error && <Alert tone="bad">{error}</Alert>}
      <Button type="submit" block loading={busy}>Save workout</Button>
    </form>
  );
}
