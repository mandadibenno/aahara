import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Smartphone } from "../components/icons.tsx";
import { addDays } from "@core/time.ts";
import { DAILY_METRICS } from "@core/wearables.ts";
import { useExercise, useProfile, useSleep, useSyncStatus, useUserId, useWearableDaily } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { fmt, minutesText, relativeTime, shortDate } from "../lib/format.ts";
import { Alert, Button, Card, Chip, Field, ProvenanceChip, Stat, useToast } from "../components/ui.tsx";
import { useToday } from "./Today.tsx";
import { PageHeader } from "../components/brand.tsx";

const tooltip = { contentStyle: { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10 } };

export function ActivityPage() {
  const uid = useUserId();
  const today = useToday();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: profile } = useProfile();
  const from = addDays(today, -13);
  const wear = useWearableDaily(from, today);
  const sleep = useSleep(addDays(today, -6), today);
  const ex = useExercise(addDays(today, -13), today);
  const sync = useSyncStatus();
  const [minutes, setMinutes] = useState("30");
  const [kind, setKind] = useState("walking");

  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(from, i)), [from]);
  const series = (metric: string) => days.map((d) => ({ date: shortDate(d), value: wear.data?.find((w) => w.date === d && w.metric === metric)?.value ?? null }));
  const latest = (metric: string) => [...(wear.data ?? [])].reverse().find((w) => w.metric === metric) ?? null;
  const present = new Set((wear.data ?? []).map((w) => w.metric));
  const sleepByNight = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)).map((d) => ({
    date: shortDate(d),
    hours: Math.round(((sleep.data ?? []).filter((s) => s.sleep_date === d).reduce((s, x) => s + x.asleep_minutes, 0) / 60) * 10) / 10 || null,
  }));
  const lastNight = (sleep.data ?? []).filter((s) => s.sleep_date === today);
  const stages = lastNight.reduce<Record<string, number>>((acc, s) => {
    for (const [k, v] of Object.entries(s.stages ?? {})) acc[k] = (acc[k] ?? 0) + Number(v);
    return acc;
  }, {});
  const sources = [...new Set((wear.data ?? []).flatMap((w) => w.source_apps))];

  async function addManual(e: FormEvent) {
    e.preventDefault();
    const m = Number(minutes);
    if (!(m > 0 && m <= 600)) return toast("Enter minutes between 1 and 600.");
    const end = new Date();
    const start = new Date(end.getTime() - m * 60_000);
    const { error } = await supabase.from("exercise_sessions").insert({
      user_id: uid, external_id: `manual-${crypto.randomUUID()}`, exercise_type: kind, title: kind, start_at: start.toISOString(), end_at: end.toISOString(),
      session_date: today, duration_min: m, provenance: "self_reported", source_app: "manual",
    });
    if (error) return toast(error.message);
    void qc.invalidateQueries({ queryKey: ["exercise"] });
    toast("Activity added.");
  }

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Body" title="Activity & sleep" sub="From your watch through Health Connect" />

      <Card title="Watch sync" action={<Link to="/me/settings#devices" className="small">Devices</Link>}>
        {sync.data?.last_sync_at ? (
          <div className="stack small">
            <div className="row"><Smartphone size={16} aria-hidden /><span>Last synced <strong>{relativeTime(sync.data.last_sync_at)}</strong> from Health Connect</span></div>
            {(sync.data.records_last_sync != null || sources.length > 0) && (
              <span className="muted">
                {sync.data.records_last_sync != null && `${fmt(sync.data.records_last_sync)} values in the last sync${sync.data.duplicates_skipped ? `, ${sync.data.duplicates_skipped} duplicates from other apps skipped` : ""}.`}
                {sources.length ? ` Sources: ${sources.map(appName).join(", ")}.` : ""}
              </span>
            )}
            {sync.data.last_error && <span className="muted">{sync.data.last_error}</span>}
            {sync.data.denied.length > 0 && <Alert tone="warn">Permission not granted for: {sync.data.denied.join(", ")}. You can allow these in Ojas watch sync (long-press the Ojas app icon).</Alert>}
          </div>
        ) : (
          <div className="stack small">
            <p className="muted">No watch data yet. Install the Ojas Android app, connect Health Connect, and pair it from Settings → Devices.</p>
            <Link to="/me/settings#devices" className="btn secondary sm">Pair a phone</Link>
          </div>
        )}
      </Card>

      <div className="grid-3">
        <Stat label="Active kcal" value={latest("active_kcal") ? fmt(latest("active_kcal")!.value) : "–"} chip={latest("active_kcal") ? <ProvenanceChip value="wearable" /> : undefined} />
        <Stat label="Resting HR" value={latest("resting_hr") ? `${fmt(latest("resting_hr")!.value)} bpm` : "–"} />
        <Stat label="HRV" value={latest("hrv_rmssd_ms") ? `${fmt(latest("hrv_rmssd_ms")!.value)} ms` : "–"} />
        <Stat label="Blood oxygen" value={latest("spo2_avg") ? `${fmt(latest("spo2_avg")!.value)} %` : "–"} />
        <Stat label="Distance" value={latest("distance_m") ? `${fmt(latest("distance_m")!.value / 1000, 1)} km` : "–"} />
        <Stat label="Body fat" value={latest("body_fat_pct") ? `${fmt(latest("body_fat_pct")!.value, 1)} %` : "–"} />
      </div>

      <Card title="Steps, 14 days">
        <div style={{ height: 180 }} aria-hidden>
          <ResponsiveContainer>
            <BarChart data={series("steps")} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 10, fill: "var(--muted)" }} interval={1} />
              <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} />
              <Tooltip {...tooltip} />
              <ReferenceLine y={profile?.steps_target ?? 8000} stroke="var(--chart-2)" strokeDasharray="4 4" />
              <Bar dataKey="value" name="Steps" fill="var(--chart-1)" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <div className="wide-2">
        <Card title="Sleep, 7 nights">
          <div style={{ height: 160 }} aria-hidden>
            <ResponsiveContainer>
              <BarChart data={sleepByNight} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: "var(--muted)" }} />
                <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} />
                <Tooltip {...tooltip} />
                <ReferenceLine y={7} stroke="var(--good)" strokeDasharray="4 4" />
                <Bar dataKey="hours" name="Hours" fill="var(--chart-3)" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          {Object.keys(stages).length > 0 && (
            <div className="row small" style={{ marginTop: 8 }}>
              {Object.entries(stages).filter(([, v]) => v > 0).map(([k, v]) => <Chip key={k}>{k} {minutesText(v)}</Chip>)}
            </div>
          )}
        </Card>
        <Card title="Resting heart rate">
          <div style={{ height: 160 }} aria-hidden>
            <ResponsiveContainer>
              <LineChart data={series("resting_hr")} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: "var(--muted)" }} interval={2} />
                <YAxis domain={["dataMin - 3", "dataMax + 3"]} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                <Tooltip {...tooltip} />
                <Line dataKey="value" name="bpm" stroke="var(--chart-2)" strokeWidth={2.5} connectNulls dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="xs muted">A falling resting heart rate over weeks usually reflects improving fitness.</p>
        </Card>
      </div>

      <Card title="Workouts and walks">
        <div className="list">
          {(ex.data ?? []).slice(0, 10).map((s) => (
            <div key={s.id} className="list-item small">
              <span className="grow"><span className="title">{s.title || s.exercise_type}</span><br /><span className="muted">{shortDate(s.session_date)} · {s.duration_min} min{s.kcal ? ` · ${fmt(s.kcal)} kcal` : ""}{s.distance_m ? ` · ${fmt(s.distance_m / 1000, 1)} km` : ""}</span></span>
              <ProvenanceChip value={s.provenance} />
            </div>
          ))}
          {!ex.data?.length && <p className="small muted">No sessions in the last two weeks.</p>}
        </div>
        <form className="row" onSubmit={addManual} style={{ marginTop: 12 }}>
          <Field label="Add manually">{(id) => (
            <select id={id} className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="walking">Walk</option><option value="strength">Strength</option><option value="yoga">Yoga</option><option value="cycling">Cycling</option><option value="running">Run</option><option value="sport">Sport</option>
            </select>
          )}</Field>
          <Field label="Minutes">{(id) => <input id={id} className="input" style={{ maxWidth: 100 }} inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />}</Field>
          <Button type="submit" variant="secondary" style={{ alignSelf: "flex-end" }}>Add</Button>
        </form>
      </Card>

      <Card title="What your watch can share">
        <div className="list">
          {DAILY_METRICS.map((m) => (
            <div key={m.key} className="list-item small">
              <span className="grow"><span className="title">{m.label}</span>{m.note && <><br /><span className="muted xs">{m.note}</span></>}</span>
              {m.healthConnect == null ? <Chip tone="bad">Not available</Chip> : present.has(m.key) ? <Chip tone="good">Syncing</Chip> : <Chip>No data yet</Chip>}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function appName(pkg: string): string {
  if (pkg.includes("shealth")) return "Samsung Health";
  if (pkg.includes("fitbit")) return "Fitbit";
  if (pkg.includes("google.android.apps.fitness")) return "Google Fit";
  if (pkg.includes("pixel") || pkg.includes("wearable")) return "Pixel Watch";
  return pkg.split(".").slice(-1)[0];
}
