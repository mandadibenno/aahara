// Daily logs: home readings and a private journal in one timeline. Add, edit, filter and export.
// Readings are checked by fixed rules (core/vitals.ts), never by AI; emergencies point to 112.
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { supabase } from "../lib/supabase.ts";
import { useJournal, useProfile, useUserId, useVitals } from "../lib/hooks.ts";
import { shortDate, longDate, todayLocal } from "../lib/format.ts";
import {
  assess, CONTEXT_LABEL, DIGESTION_TAGS, FLOW_LABEL, groupByDay, JOURNAL_KINDS, journalText, LOG_LABEL, localDate, mergeEntries, SCALE_LABEL, SEVERITY_LABEL,
  savedUnits, showGlucose, sourceLabel, STOOL_LABEL, STRESS_LABEL, toCsv, toLocalInput, toStoredGlucose, toStoredTemp, VITAL_KINDS, vitalText,
  type GlucoseUnit, type JournalKind, type LogEntry, type LogKind, type TempUnit, type Vital,
} from "../lib/logs.ts";
import { cToF, mgToMmol, symptomAlert, type Assessment, type VitalKind } from "@core/vitals.ts";
import { Brain, Download, HeartPulse, Moon, Plus, Stethoscope, Trash2, Utensils, Droplets, FileText, Wind, Sun } from "../components/icons.tsx";
import { OneOf, Picks } from "../components/HealthProfileFields.tsx";
import { Alert, Button, Chip, Empty, Field, Segmented, Sheet, Skeleton, useToast } from "../components/ui.tsx";
import { PageHeader } from "../components/brand.tsx";

const LEVEL_TONE: Record<Assessment["level"], string> = { normal: "good", watch: "warn", see_doctor: "warn", urgent: "bad" };
const ICON: Record<LogKind, React.ReactNode> = {
  bp: <HeartPulse size={16} aria-hidden />, glucose: <Droplets size={16} aria-hidden />, heart_rate: <HeartPulse size={16} aria-hidden />,
  spo2: <Wind size={16} aria-hidden />, temperature: <Sun size={16} aria-hidden />, symptom: <Stethoscope size={16} aria-hidden />,
  mood: <Brain size={16} aria-hidden />, digestion: <Utensils size={16} aria-hidden />, cycle: <Moon size={16} aria-hidden />, note: <FileText size={16} aria-hidden />,
};
const RANGES = [7, 30, 90] as const;
const COMMON_SYMPTOMS = ["Headache", "Tiredness", "Acidity", "Cold or cough", "Body ache", "Dizziness", "Joint pain", "Poor sleep"];

/** Display units, remembered on this device only. */
function useUnits() {
  const [glucose, setG] = useState<GlucoseUnit>(() => savedUnits().glucose);
  const [temp, setT] = useState<TempUnit>(() => savedUnits().temp);
  return {
    glucose, temp,
    setGlucose: (u: GlucoseUnit) => { localStorage.setItem("ojas.unit.glucose", u); setG(u); },
    setTemp: (u: TempUnit) => { localStorage.setItem("ojas.unit.temp", u); setT(u); },
  };
}
type Units = ReturnType<typeof useUnits>;

type Editing = { kind: LogKind; entry?: LogEntry } | null;

export function Logs() {
  const profile = useProfile();
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const [filter, setFilter] = useState<LogKind | "all">("all");
  const [editing, setEditing] = useState<Editing>(null);
  const units = useUnits();
  const vitals = useVitals(days);
  const journal = useJournal(days);
  const tz = profile.data?.timezone ?? undefined;
  const kinds: LogKind[] = [...VITAL_KINDS, ...JOURNAL_KINDS.filter((k) => k !== "cycle" || profile.data?.sex !== "male")];

  const all = useMemo(() => mergeEntries(vitals.data ?? [], journal.data ?? []), [vitals.data, journal.data]);
  const shown = filter === "all" ? all : all.filter((e) => e.kind === filter);
  const loading = vitals.isLoading || journal.isLoading;
  const failed = vitals.isError || journal.isError;

  const exportCsv = () => {
    const blob = new Blob([toCsv(shown, tz)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ojas-logs-${filter === "all" ? "all" : filter}-${todayLocal(tz)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="stack stack-lg">
      <PageHeader title="Daily logs" sub="Readings, symptoms, mood, digestion and notes in one place. Only you can see your journal."
        actions={shown.length > 0 && <Button variant="secondary" size="sm" onClick={exportCsv}><Download size={16} aria-hidden /> Export CSV</Button>} />

      <section className="stack" aria-labelledby="add">
        <h2 id="add">Add</h2>
        <div className="row" style={{ ["--gap" as string]: "8px" }}>
          {kinds.map((k) => (
            <button key={k} type="button" className="pick" onClick={() => setEditing({ kind: k })}>{ICON[k]} {LOG_LABEL[k]}</button>
          ))}
        </div>
      </section>

      <section className="stack" aria-labelledby="history">
        <div className="row between">
          <h2 id="history">History</h2>
          <Segmented label="Time range" value={String(days)} onChange={(v) => setDays(Number(v) as (typeof RANGES)[number])}
            options={RANGES.map((r) => ({ value: String(r), label: `${r} days` }))} />
        </div>
        <div className="row" role="group" aria-label="Show" style={{ ["--gap" as string]: "6px" }}>
          {(["all", ...kinds] as const).map((k) => (
            <button key={k} type="button" className="pick" aria-pressed={filter === k} onClick={() => setFilter(k)}>{k === "all" ? "All" : LOG_LABEL[k]}</button>
          ))}
        </div>

        {filter !== "all" && (VITAL_KINDS as string[]).includes(filter) && (
          <Trend kind={filter as VitalKind} rows={(vitals.data ?? []).filter((v) => v.kind === filter)} units={units} tz={tz} />
        )}

        {loading ? <Skeleton height={160} /> : failed ? (
          <Alert tone="bad">Couldn't load your logs. Check your connection and try again.</Alert>
        ) : !shown.length ? (
          <Empty icon={<Plus size={28} aria-hidden />} title={filter === "all" ? "Nothing logged yet" : `No ${LOG_LABEL[filter].toLowerCase()} entries in the last ${days} days`}>
            Home readings help your doctor see the pattern between visits. Blood pressure and fasting sugar averages also shape your meal plan's food rules.
          </Empty>
        ) : (
          <Timeline entries={shown} tz={tz} units={units} onOpen={(e) => setEditing({ kind: e.kind, entry: e })} />
        )}
        <p className="xs muted">A single home reading is not a diagnosis. Labels compare with standard adult ranges (AHA for blood pressure, ADA for glucose). Your doctor may set different targets for you.</p>
      </section>

      <Sheet open={!!editing} onClose={() => setEditing(null)} title={editing ? `${editing.entry ? "Edit" : "Add"} ${LOG_LABEL[editing.kind].toLowerCase()}` : ""}>
        {editing && <EntryForm key={editing.entry?.row.id ?? editing.kind} kind={editing.kind} entry={editing.entry} units={units} onDone={() => setEditing(null)} />}
      </Sheet>
    </div>
  );
}

function Timeline({ entries, tz, units, onOpen }: { entries: LogEntry[]; tz?: string; units: Units; onOpen: (e: LogEntry) => void }) {
  const today = todayLocal(tz);
  return (
    <div className="stack">
      {groupByDay(entries, tz).map((g) => (
        <div key={g.date} className="stack" style={{ ["--gap" as string]: "6px" }}>
          <h3 className="small muted">{g.date === today ? "Today" : longDate(g.date)}</h3>
          <ul className="list-card" role="list">
            {g.entries.map((e) => {
              const a = e.type === "vital" ? assess(e.row) : null;
              const ctx = e.type === "vital" && e.row.context ? CONTEXT_LABEL[e.row.context] : null;
              return (
                <li key={e.row.id}>
                  <button type="button" className="list-row" style={{ width: "100%", background: "none", border: 0, textAlign: "left", font: "inherit", cursor: "pointer" }} onClick={() => onOpen(e)}>
                    <span className="tile-icon sm" style={{ ["--c" as string]: "var(--primary)" }}>{ICON[e.kind]}</span>
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span className="bold">{e.type === "vital" ? vitalText(e.row, units) : journalText(e.row)}</span>
                      <span className="xs muted" style={{ display: "block" }}>
                        {new Date(e.at).toLocaleTimeString("en-IN", { timeZone: tz, hour: "numeric", minute: "2-digit" })} · {LOG_LABEL[e.kind]}{ctx ? ` · ${ctx}` : ""} · {sourceLabel(e)}
                      </span>
                      {e.row.note && e.kind !== "note" && <span className="xs clamp-1" style={{ display: "block" }}>{e.row.note}</span>}
                    </span>
                    {a && <Chip tone={LEVEL_TONE[a.level]}>{a.label}</Chip>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Trend({ kind, rows, units, tz }: { kind: VitalKind; rows: Vital[]; units: Units; tz?: string }) {
  if (rows.length < 2) return <p className="small muted">Add at least two readings to see a trend.</p>;
  const conv = (v: number) => (kind === "glucose" && units.glucose === "mmol" ? mgToMmol(v) : kind === "temperature" && units.temp === "f" ? cToF(v) : v);
  const data = [...rows].reverse().map((r) => ({ t: r.measured_at, a: conv(Number(r.value)), b: r.value2 == null ? null : Number(r.value2) }));
  const unit = kind === "glucose" ? (units.glucose === "mmol" ? "mmol/L" : "mg/dL") : kind === "temperature" ? (units.temp === "f" ? "°F" : "°C") : kind === "bp" ? "mmHg" : kind === "spo2" ? "%" : "bpm";
  const tick = (t: string) => shortDate(localDate(t, tz));
  return (
    <div className="card" style={{ height: 240, padding: "12px 8px 4px 0", display: "flex", flexDirection: "column" }} aria-label={`${LOG_LABEL[kind]} trend, ${unit}`}>
      <div style={{ flex: 1, minHeight: 0 }}><ResponsiveContainer>
        <LineChart data={data} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="t" tickFormatter={tick} tick={{ fontSize: 11, fill: "var(--muted)" }} minTickGap={28} />
          <YAxis domain={["dataMin - 5", "dataMax + 5"]} allowDecimals={kind === "temperature" || units.glucose === "mmol"} width={40} tick={{ fontSize: 11, fill: "var(--muted)" }} />
          <Tooltip contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10 }} labelFormatter={(t) => new Date(String(t)).toLocaleString("en-IN", { timeZone: tz, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} formatter={(v) => `${v} ${unit}`} />
          <Line dataKey="a" name={kind === "bp" ? "Systolic" : LOG_LABEL[kind]} stroke="var(--chart-1)" strokeWidth={2.5} dot={{ r: 3 }} type="monotone" />
          {kind === "bp" && <Line dataKey="b" name="Diastolic" stroke="var(--chart-2)" strokeWidth={2.5} dot={{ r: 3 }} type="monotone" />}
        </LineChart>
      </ResponsiveContainer></div>
      {kind === "bp" && <p className="xs muted" style={{ margin: "0 0 6px 16px" }}>Upper line: top number (systolic). Lower line: bottom number (diastolic).</p>}
    </div>
  );
}

// ---------- Add / edit ----------

const LIMITS: Record<VitalKind, [number, number]> = { bp: [60, 280], glucose: [20, 700], heart_rate: [25, 250], spo2: [50, 100], temperature: [34, 43] };
const num = (s: string) => (s.trim() === "" ? NaN : Number(s.replace(",", ".")));

function EmergencyBanner({ text }: { text: string }) {
  const alert = text.trim() ? symptomAlert(text) : null;
  if (!alert) return null;
  return (
    <Alert tone="bad" title={alert.title}>
      <span style={{ display: "block", marginBottom: 8 }}>{alert.message}</span>
      <a className="btn primary sm" href={`tel:${alert.call.number}`}>{alert.call.label}</a>
    </Alert>
  );
}

function EntryForm({ kind, entry, units, onDone }: { kind: LogKind; entry?: LogEntry; units: Units; onDone: () => void }) {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const isVital = (VITAL_KINDS as string[]).includes(kind);
  const v = entry?.type === "vital" ? entry.row : null;
  const j = entry?.type === "journal" ? entry.row : null;
  const readOnly = entry?.row.provenance === "wearable";

  const [at, setAt] = useState(toLocalInput(entry?.at));
  const [value, setValue] = useState(() => (!v ? "" : kind === "glucose" && units.glucose === "mmol" ? String(mgToMmol(Number(v.value))) : kind === "temperature" && units.temp === "f" ? String(cToF(Number(v.value))) : String(Number(v.value))));
  const [value2, setValue2] = useState(v?.value2 == null ? "" : String(Number(v.value2)));
  const [context, setContext] = useState<string | null>(v?.context ?? (kind === "heart_rate" ? "resting" : null));
  const [note, setNote] = useState(entry?.row.note ?? "");
  const [name, setName] = useState(j?.name ?? "");
  const [severity, setSeverity] = useState<string | null>(j?.severity ? String(j.severity) : null);
  const [mood, setMood] = useState<string | null>(j?.mood ? String(j.mood) : null);
  const [stress, setStress] = useState<string | null>(j?.stress ? String(j.stress) : null);
  const [energy, setEnergy] = useState<string | null>(j?.energy ? String(j.energy) : null);
  const [stool, setStool] = useState<string | null>(j?.stool ? String(j.stool) : null);
  const [tags, setTags] = useState<string[]>(j?.tags ?? []);
  const [flow, setFlow] = useState<string | null>(j?.flow ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ text: string; a: Assessment } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const refresh = () => qc.invalidateQueries({ queryKey: [isVital ? "vitals" : "journal"] });

  async function remove() {
    if (!entry) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    setBusy(true);
    const { error: e } = await supabase.from(isVital ? "vitals" : "journal_entries").delete().eq("id", entry.row.id);
    setBusy(false);
    if (e) { setError("Couldn't delete this entry. Try again."); return; }
    await refresh();
    toast("Entry deleted");
    onDone();
  }

  function vitalPayload(): Record<string, unknown> | string {
    const k = kind as VitalKind;
    let a = num(value);
    if (Number.isNaN(a)) return "Enter a number.";
    if (k === "glucose") a = toStoredGlucose(a, units.glucose);
    if (k === "temperature") a = Math.round(toStoredTemp(a, units.temp) * 10) / 10;
    const [lo, hi] = LIMITS[k];
    if (a < lo || a > hi) return k === "temperature" ? "That temperature doesn't look right. Check the unit (°C or °F)." : k === "glucose" ? "That reading doesn't look right. Check the unit (mg/dL or mmol/L)." : "That number is outside what a home monitor can read. Check it and try again.";
    let b: number | null = null;
    if (k === "bp") {
      b = num(value2);
      if (Number.isNaN(b)) return "Enter both numbers: the top (systolic) and bottom (diastolic).";
      if (b < 30 || b > 180 || b >= a) return "The bottom number should be lower than the top one. Check the reading.";
    }
    return { kind: k, value: k === "temperature" ? a : Math.round(a), value2: b == null ? null : Math.round(b), context: k === "glucose" || k === "heart_rate" ? context : null, note: note.trim() || null };
  }

  function journalPayload(): Record<string, unknown> | string {
    const n = (s: string | null) => (s ? Number(s) : null);
    const base = { kind, note: note.trim() || null, tags: [] as string[], name: null, severity: null, mood: null, stress: null, energy: null, stool: null, flow: null };
    switch (kind as JournalKind) {
      case "symptom":
        if (!name.trim()) return "Say what you're feeling.";
        if (!severity) return "Choose how bad it is.";
        return { ...base, name: name.trim().slice(0, 80), severity: n(severity) };
      case "mood":
        if (!mood) return "Choose how your mood is.";
        return { ...base, mood: n(mood), stress: n(stress), energy: n(energy) };
      case "digestion":
        if (!stool && !tags.length) return "Choose a stool type or what you noticed.";
        return { ...base, stool: n(stool), tags };
      case "cycle":
        if (!flow) return "Choose the flow.";
        return { ...base, flow };
      case "note":
        if (!note.trim()) return "Write a note first.";
        return base;
    }
  }

  async function save() {
    setError(null);
    const when = new Date(at);
    if (Number.isNaN(when.getTime())) { setError("Choose a date and time."); return; }
    if (when.getTime() > Date.now() + 5 * 60_000) { setError("That time is in the future."); return; }
    const payload = isVital ? vitalPayload() : journalPayload();
    if (typeof payload === "string") { setError(payload); return; }
    const table = isVital ? "vitals" : "journal_entries";
    const row = { ...payload, [isVital ? "measured_at" : "logged_at"]: when.toISOString() };
    setBusy(true);
    const { error: e } = entry
      ? await supabase.from(table).update(row).eq("id", entry.row.id)
      : await supabase.from(table).insert({ ...row, user_id: uid });
    setBusy(false);
    if (e) { setError("Couldn't save. Check your connection and try again."); return; }
    await refresh();
    if (isVital) {
      const saved = { kind: kind as VitalKind, value: Number(payload.value), value2: payload.value2 as number | null, context: payload.context as string | null };
      setResult({ text: vitalText(saved, units), a: assess({ ...saved, id: "", user_id: "", measured_at: "", note: null, provenance: "self_reported", source: "app", external_id: null }) });
    } else {
      toast(entry ? "Saved" : `${LOG_LABEL[kind]} logged`);
      onDone();
    }
  }

  if (result) {
    const tone = LEVEL_TONE[result.a.level] as "good" | "warn" | "bad";
    return (
      <div className="stack">
        <Alert tone={tone} title={`${result.text} · ${result.a.label}`}>
          {result.a.message ?? "In the usual range for adults."}
          {result.a.level === "urgent" && <a className="btn primary sm" style={{ marginTop: 8 }} href="tel:112">Call 112</a>}
        </Alert>
        <p className="xs muted">Compared with standard adult ranges. One reading is not a diagnosis.</p>
        <Button block onClick={onDone}>Done</Button>
      </div>
    );
  }

  if (readOnly && entry) {
    return (
      <div className="stack">
        <p className="small">{entry.type === "vital" ? vitalText(entry.row, units) : ""} from {sourceLabel(entry)}, {new Date(entry.at).toLocaleString("en-IN")}.</p>
        <p className="small muted">Readings from a device can't be edited here, so they always match the device. You can delete one if it was a bad measurement.</p>
        {error && <Alert tone="bad">{error}</Alert>}
        <Button variant="danger" loading={busy} onClick={remove}><Trash2 size={16} aria-hidden /> {confirmDelete ? "Tap again to delete" : "Delete reading"}</Button>
      </div>
    );
  }

  const opts = (labels: string[], from = 1) => labels.slice(from).map((l, i) => ({ value: String(i + from), label: l }));

  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {kind === "bp" && (
        <div className="grid-2">
          <Field label="Top (systolic)">{(id) => <input id={id} className="input num" inputMode="numeric" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="120" />}</Field>
          <Field label="Bottom (diastolic)">{(id) => <input id={id} className="input num" inputMode="numeric" value={value2} onChange={(e) => setValue2(e.target.value)} placeholder="80" />}</Field>
        </div>
      )}
      {kind === "glucose" && (
        <>
          <Field label={`Reading (${units.glucose === "mmol" ? "mmol/L" : "mg/dL"})`}>{(id) => <input id={id} className="input num" inputMode="decimal" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={units.glucose === "mmol" ? "5.5" : "100"} />}</Field>
          <Segmented label="Unit" value={units.glucose} onChange={(u) => { units.setGlucose(u); setValue(""); }} options={[{ value: "mg", label: "mg/dL" }, { value: "mmol", label: "mmol/L" }]} />
          <Field label="When">{() => <OneOf label="When" value={context} onChange={setContext} options={["fasting", "before_meal", "after_meal", "bedtime", "random"].map((c) => ({ value: c, label: CONTEXT_LABEL[c] }))} />}</Field>
        </>
      )}
      {kind === "heart_rate" && (
        <>
          <Field label="Pulse (beats per minute)">{(id) => <input id={id} className="input num" inputMode="numeric" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="72" />}</Field>
          <Field label="When">{() => <OneOf label="When" value={context} onChange={setContext} options={["resting", "after_exercise"].map((c) => ({ value: c, label: CONTEXT_LABEL[c] }))} />}</Field>
        </>
      )}
      {kind === "spo2" && (
        <Field label="Oxygen saturation (%)" hint="From a fingertip pulse oximeter, at rest.">{(id) => <input id={id} className="input num" inputMode="numeric" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="98" />}</Field>
      )}
      {kind === "temperature" && (
        <>
          <Field label={`Temperature (${units.temp === "f" ? "°F" : "°C"})`}>{(id) => <input id={id} className="input num" inputMode="decimal" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={units.temp === "f" ? "98.6" : "37.0"} />}</Field>
          <Segmented label="Unit" value={units.temp} onChange={(u) => { units.setTemp(u); setValue(""); }} options={[{ value: "c", label: "°C" }, { value: "f", label: "°F" }]} />
        </>
      )}

      {kind === "symptom" && (
        <>
          <Field label="What are you feeling?">{(id) => <input id={id} className="input" maxLength={80} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Headache" />}</Field>
          <div className="row" style={{ ["--gap" as string]: "6px" }}>
            {COMMON_SYMPTOMS.map((s) => <button key={s} type="button" className="pick" aria-pressed={name === s} onClick={() => setName(s)}>{s}</button>)}
          </div>
          <Field label="How bad?">{() => <OneOf label="How bad?" value={severity} onChange={setSeverity} options={opts(SEVERITY_LABEL)} />}</Field>
        </>
      )}
      {kind === "mood" && (
        <>
          <Field label="Mood">{() => <OneOf label="Mood" value={mood} onChange={setMood} options={opts(SCALE_LABEL)} />}</Field>
          <Field label="Stress (optional)">{() => <OneOf label="Stress" value={stress} onChange={setStress} options={opts(STRESS_LABEL)} />}</Field>
          <Field label="Energy (optional)">{() => <OneOf label="Energy" value={energy} onChange={setEnergy} options={opts(SCALE_LABEL)} />}</Field>
        </>
      )}
      {kind === "digestion" && (
        <>
          <Field label="Stool type (Bristol scale)" hint="Types 3-4 are typical. 1-2 suggest constipation, 6-7 loose motion.">{() => (
            <OneOf label="Stool type" value={stool} onChange={setStool} options={STOOL_LABEL.slice(1).map((l, i) => ({ value: String(i + 1), label: `${i + 1} · ${l}` }))} />
          )}</Field>
          <Field label="Anything else?">{() => <Picks label="Anything else?" options={DIGESTION_TAGS.map((t) => ({ value: t, label: t }))} value={tags} onChange={setTags} max={12} />}</Field>
        </>
      )}
      {kind === "cycle" && (
        <Field label="Flow">{() => <OneOf label="Flow" value={flow} onChange={setFlow} options={Object.entries(FLOW_LABEL).map(([value, label]) => ({ value, label }))} />}</Field>
      )}

      <Field label={kind === "note" ? "Note" : "Note (optional)"}>{(id) => (
        <textarea id={id} className="input" rows={kind === "note" ? 4 : 2} maxLength={isVital ? 300 : 1000} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder={kind === "note" ? "Anything you want to remember or tell your doctor" : isVital ? "e.g. left arm, after coffee" : ""} />
      )}</Field>
      {(kind === "symptom" || kind === "note" || kind === "mood") && <EmergencyBanner text={`${name} ${note}`} />}

      <Field label="When">{(id) => <input id={id} className="input" type="datetime-local" value={at} max={toLocalInput()} onChange={(e) => setAt(e.target.value)} />}</Field>
      {kind === "glucose" && value && !Number.isNaN(num(value)) && units.glucose === "mmol" && <p className="xs muted">Saved as {showGlucose(toStoredGlucose(num(value), "mmol"), "mg")}.</p>}

      {error && <Alert tone="bad">{error}</Alert>}
      <Button type="submit" block loading={busy}>{entry ? "Save changes" : "Save"}</Button>
      {entry && (
        <Button type="button" variant="danger" block loading={busy} onClick={remove}><Trash2 size={16} aria-hidden /> {confirmDelete ? "Tap again to delete" : "Delete"}</Button>
      )}
    </form>
  );
}
