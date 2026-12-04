import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";
import { Flag } from "../components/icons.tsx";
import { addDays, localDate } from "@core/time.ts";
import { bmi, bmiCategoryAsian, detectPlateau, firstReached, journeyProgress, roadmap, trendSeries, weeklyRate } from "@core/weight.ts";
import { useGoal, useIntakeRange, useProfile, useTargets, useUserId, useWeeklyReports, useWeights } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { fmt, shortDate } from "../lib/format.ts";
import { Alert, Button, Card, Empty, Field, Loading, ProvenanceChip, Sheet, Stat, useToast } from "../components/ui.tsx";
import { useToday } from "./Today.tsx";
import { PageHeader } from "../components/brand.tsx";

export function Progress() {
  const uid = useUserId();
  const today = useToday();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: profile } = useProfile();
  const { data: goal } = useGoal();
  const weights = useWeights(180);
  const targets = useTargets(today);
  const intake = useIntakeRange(addDays(today, -13), today);
  const weekly = useWeeklyReports();
  const [kg, setKg] = useState("");
  const [fat, setFat] = useState("");
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState(false);
  const [manualKcal, setManualKcal] = useState("");

  const tz = profile?.timezone ?? "Asia/Kolkata";
  const series = useMemo(() => trendSeries((weights.data ?? []).map((w) => ({ date: localDate(new Date(w.measured_at), tz), kg: Number(w.weight_kg) }))), [weights.data, tz]);
  const latest = series[series.length - 1];
  const rate = weeklyRate(series);
  const plateau = detectPlateau(series, goal?.goal_type === "lose");
  const height = profile?.height_cm ? Number(profile.height_cm) : null;
  const bmiNow = latest && height ? bmi(latest.trend, height) : null;
  const milestones = goal && latest && goal.start_weight_kg
    ? roadmap({ startKg: Number(goal.start_weight_kg), currentKg: latest.trend, targetKg: Number(goal.target_weight_kg), plannedRateKgPerWeek: targets.data?.calorie.ratePerWeekKg || 0.5, observedRateKgPerWeek: rate, today })
    : [];
  const losing = goal ? Number(goal.target_weight_kg) < Number(goal.start_weight_kg) : true;
  const journey = goal && latest && goal.start_weight_kg ? journeyProgress(Number(goal.start_weight_kg), latest.trend, Number(goal.target_weight_kg)) : null;
  const intakeByDay = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of intake.data ?? []) m.set(r.log_date, (m.get(r.log_date) ?? 0) + Number(r.kcal));
    return Array.from({ length: 14 }, (_, i) => addDays(today, i - 13)).map((d) => ({ date: shortDate(d), kcal: Math.round(m.get(d) ?? 0) }));
  }, [intake.data, today]);

  async function logWeight(e: FormEvent) {
    e.preventDefault();
    const v = Number(kg);
    if (!(v >= 20 && v <= 350)) return toast("Enter a weight in kg.");
    setBusy(true);
    const { error } = await supabase.from("weight_logs").insert({ user_id: uid, weight_kg: v, body_fat_pct: fat ? Number(fat) : null, provenance: "self_reported" });
    setBusy(false);
    if (error) return toast(error.message);
    setKg("");
    setFat("");
    void qc.invalidateQueries({ queryKey: ["weights"] });
    void qc.invalidateQueries({ queryKey: ["targets"] });
    toast("Weight saved.");
  }

  async function saveManual() {
    const k = Number(manualKcal);
    const floor = targets.data?.floor ?? 1200;
    if (!(k >= floor && k <= 5000)) return toast(`Choose between ${floor} and 5000 kcal.`);
    const base = targets.data?.targets;
    if (!base) return;
    const scale = k / base.kcal;
    const { error } = await supabase.from("nutrition_targets").upsert({
      user_id: uid, effective_date: today, kcal: k, protein_g: base.protein_g, fat_g: Math.round(base.fat_g * scale), carbs_g: Math.round(base.carbs_g * scale),
      fibre_g: base.fibre_g, water_ml: base.water_ml, source: "manual", method: { set_by: "user" },
    }, { onConflict: "user_id,effective_date" });
    if (error) return toast(error.message);
    setManual(false);
    void qc.invalidateQueries({ queryKey: ["targets"] });
    toast("Your own target is saved. Plans will use it.");
  }

  async function clearManual() {
    await supabase.from("nutrition_targets").delete().eq("user_id", uid).eq("source", "manual");
    void qc.invalidateQueries({ queryKey: ["targets"] });
    toast("Back to automatic targets.");
  }

  const t = targets.data;
  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Your journey" title="Progress" sub="Trends over days, not single weigh-ins." />

      <div className="grid-3">
        <Stat label="Trend weight" value={latest ? `${fmt(latest.trend, 1)} kg` : "–"} sub={latest ? `last weigh-in ${fmt(latest.kg, 1)} kg` : "no weigh-ins yet"} />
        <Stat label="Per week" value={rate == null ? "–" : `${rate > 0 ? "+" : ""}${fmt(rate, 2)} kg`} sub={rate == null ? "needs 1-2 weeks of data" : "trend over 3 weeks"} />
        <Stat label="BMI" value={bmiNow ? fmt(bmiNow, 1) : "–"} sub={bmiNow ? `${bmiCategoryAsian(bmiNow)} (Asian cut-offs)` : ""} />
      </div>

      {plateau.plateau && <Alert tone="warn" title="Weight has levelled off">{plateau.message} That's normal now and then. If it continues, the agent will suggest small changes (more steps or protein, fewer liquid calories), never a crash diet.</Alert>}

      <Card title="Weight" action={<ProvenanceChip value="self_reported" />}>
        {weights.isLoading ? <Loading /> : series.length < 2 ? (
          <Empty illo="trend" title="Weigh in a few times to see your trend">Weigh on 2-3 mornings a week, after the toilet and before eating.</Empty>
        ) : (
          <>
            <div style={{ height: 220 }} aria-hidden>
              <ResponsiveContainer>
                <ComposedChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                  <CartesianGrid stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: "var(--muted)" }} minTickGap={24} />
                  <YAxis domain={["dataMin - 1", "dataMax + 1"]} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                  <Tooltip contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10 }} labelFormatter={(d) => shortDate(String(d))} />
                  {goal && <ReferenceLine y={Number(goal.target_weight_kg)} stroke="var(--good)" strokeDasharray="4 4" />}
                  <Scatter dataKey="kg" name="Weigh-in" fill="var(--muted)" />
                  <Line dataKey="trend" name="Trend" stroke="var(--chart-1)" strokeWidth={3} dot={false} type="monotone" />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="sr-only">Weight trend from {series[0].trend} kg to {latest.trend} kg between {series[0].date} and {latest.date}.</p>
            <p className="xs muted">Dots are weigh-ins; the line is the smoothed trend that ignores day-to-day water swings.</p>
          </>
        )}
        <form className="row" onSubmit={logWeight} style={{ marginTop: 12 }}>
          <input className="input" style={{ maxWidth: 130 }} inputMode="decimal" placeholder="kg" aria-label="Weight in kg" value={kg} onChange={(e) => setKg(e.target.value)} />
          <input className="input" style={{ maxWidth: 130 }} inputMode="decimal" placeholder="body fat %" aria-label="Body fat percent (optional)" value={fat} onChange={(e) => setFat(e.target.value)} />
          <Button type="submit" loading={busy}>Log weight</Button>
        </form>
      </Card>

      {milestones.length > 0 && (
        <Card title={<div className="row"><Flag size={18} aria-hidden /><h2>Roadmap</h2></div>}>
          {journey && (
            <div className="stack" style={{ ["--gap" as string]: "6px", marginBottom: 12 }}>
              <div className="row between small">
                <span><span className="bold tnum">{fmt(journey.doneKg, 1)} kg</span> <span className="muted">{losing ? "lost" : "gained"} since {fmt(Number(goal!.start_weight_kg), 1)} kg</span></span>
                <span className="muted tnum">{fmt(journey.leftKg, 1)} kg to go</span>
              </div>
              <div role="progressbar" aria-label="Progress to your target" aria-valuenow={journey.pct} aria-valuemin={0} aria-valuemax={100}
                style={{ height: 8, borderRadius: 99, background: "var(--surface-2)", overflow: "hidden" }}>
                <div style={{ width: `${journey.pct}%`, height: "100%", borderRadius: 99, background: "var(--primary)" }} />
              </div>
              <span className="xs muted">{journey.pct}% of the way, measured on your trend weight (it smooths out daily water swings).</span>
            </div>
          )}
          <div className="list">
            {milestones.map((m) => (
              <div key={m.label} className="list-item">
                <span className="grow"><span className="title">{m.label} · {fmt(m.kg, 1)} kg</span><br />
                  <span className="small muted">{m.reached ? (() => { const on = firstReached(series, m.kg, losing); return on ? `Reached ${shortDate(on)}` : "Reached"; })() : m.earliest ? `Around ${shortDate(m.likely!)} (earliest ${shortDate(m.earliest)})` : "Needs a few weeks of data"}</span></span>
              </div>
            ))}
          </div>
          <p className="xs muted">Estimates, not promises: the likely date allows for plateaus and for energy needs falling as weight drops.</p>
        </Card>
      )}

      <Card title="Your targets" action={t?.source === "manual" ? <Button size="sm" variant="ghost" onClick={clearManual}>Use automatic</Button> : <Button size="sm" variant="ghost" onClick={() => { setManualKcal(String(t?.targets.kcal ?? "")); setManual(true); }}>Set my own</Button>}>
        {targets.isLoading ? <Loading /> : targets.error ? <Alert tone="warn">{(targets.error as Error).message}</Alert> : t && (
          <div className="stack small">
            <div className="grid-3">
              <Stat label="Calories" value={fmt(t.targets.kcal)} sub="kcal / day" />
              <Stat label="Protein" value={`${t.targets.protein_g} g`} />
              <Stat label="Fibre" value={`${t.targets.fibre_g}+ g`} />
            </div>
            <ul style={{ margin: 0, paddingLeft: 18 }} className="stack">
              <li>BMR {fmt(t.bmr.value)} kcal: average of {t.bmr.methods.map((m) => `${m.name} ${fmt(m.value)}`).join(", ")}.</li>
              <li>Energy use: formula {fmt(t.tdee.formula)}{t.tdee.withWearable !== t.tdee.formula ? `, with watch data ${fmt(t.tdee.withWearable)}` : ""}{t.tdee.adaptive.observed ? `, from your real intake and weight trend ${fmt(t.tdee.adaptive.observed)} (${Math.round(t.tdee.adaptive.confidence * 100)}% weight)` : ""}. Using {fmt(t.tdee.used)} kcal.</li>
              <li>{t.tdee.adaptive.reason}</li>
              <li>{t.calorie.deficit > 0 ? `Deficit ${fmt(t.calorie.deficit)} kcal/day ≈ ${t.calorie.ratePerWeekKg} kg/week.` : "Maintenance."} Safety floor {fmt(t.floor)} kcal.</li>
              {t.calorie.notes.map((n) => <li key={n}>{n}</li>)}
              {t.source === "manual" && <li><strong>You set this target yourself.</strong></li>}
            </ul>
          </div>
        )}
      </Card>

      <Card title="Calories, last 14 days">
        <div style={{ height: 180 }} aria-hidden>
          <ResponsiveContainer>
            <BarChart data={intakeByDay} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 10, fill: "var(--muted)" }} interval={1} />
              <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} />
              <Tooltip contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10 }} />
              {t && <ReferenceLine y={t.targets.kcal} stroke="var(--chart-2)" strokeDasharray="4 4" />}
              <Bar dataKey="kcal" fill="var(--chart-1)" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="xs muted">Days with no bar weren't logged. The dashed line is your target.</p>
      </Card>

      <section className="stack">
        <h2 className="section-title">Weekly reports</h2>
        {weekly.data?.length ? weekly.data.map((w, i) => (
          <Card key={w.id} as="article">
            <details open={i === 0}>
              <summary style={{ cursor: "pointer" }}><span className="bold">Week of {shortDate(w.week_start)}</span> · <span className="muted small">{w.content.note.headline}</span></summary>
              <div className="stack small" style={{ marginTop: 10 }}>
                <ProvenanceChip value="ai_generated" />
                {[["Highlights", w.content.note.highlights], ["Worth a look", w.content.note.concerns], ["Adjustments", w.content.note.adjustments], ["Next week", w.content.note.next_week_focus]].map(([label, arr]) =>
                  (arr as string[]).length ? <div key={label as string}><span className="bold">{label as string}</span><ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{(arr as string[]).map((x) => <li key={x}>{x}</li>)}</ul></div> : null)}
                <p className="muted">{w.content.note.encouragement}</p>
              </div>
            </details>
          </Card>
        )) : <p className="small muted">Your first weekly report arrives on Sunday evening.</p>}
      </section>

      <Sheet open={manual} onClose={() => setManual(false)} title="Set your own calorie target">
        <div className="stack">
          <p className="small muted">Useful if a dietitian gave you a number. Protein and fibre stay the same; fat and carbs scale. The safety floor still applies.</p>
          <Field label="Calories per day">{(id) => <input id={id} className="input" inputMode="numeric" value={manualKcal} onChange={(e) => setManualKcal(e.target.value)} />}</Field>
          <Button block onClick={saveManual}>Save</Button>
        </div>
      </Sheet>
    </div>
  );
}
