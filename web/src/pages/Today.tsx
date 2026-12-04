import { useEffect, useMemo, useState } from "react";
import { weekStart } from "@core/fitness.ts";
import { useWorkoutLogs, useWorkoutPlan } from "../lib/fitness.ts";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, ChevronRight, FileWarning, Flame, Footprints, HeartPulse, Moon, Scale, Sprout, Watch } from "../components/icons.tsx";
import { addDays, daysBetween, localDate } from "@core/time.ts";
import type { FoodLike } from "@core/nutrition.ts";
import type { PlanMeal } from "@core/planner.ts";
import { trendSeries } from "@core/weight.ts";
import {
  useConditions, useDailySummary, useFoodLogs, useGoal, useLatestLabDate, usePlan, useProfile, useReminders, useSleep, useSyncStatus, useTargets, useUserId, useWater, useWearableDaily, useWeights,
} from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { fmt, longDate, minutesText, relativeTime, SLOT_LABEL, todayLocal } from "../lib/format.ts";
import { describeIngredients, foodsFor, logPlannedMeal, mealNutrients, portionFor } from "../lib/planLog.ts";
import { dayPart, garden, habitsForDate, streak } from "../lib/wellness.ts";
import type { DayPart } from "../lib/wellness.ts";
import { markRitual, useCheckins, useGamification } from "../lib/wellnessData.ts";
import { priorities } from "../lib/priorities.ts";
import { Alert, Button, Card, Chip, Meter, Ring, Skeleton, useToast } from "../components/ui.tsx";

import { CountUp, useCelebrate } from "../components/brand.tsx";
import { Mascot, PlayRow, RingLegend, RingStack, SkyIcon, WaterBottle, WeekStrip } from "../components/fun.tsx";
import type { MascotMood } from "../components/fun.tsx";
import { allClosed, ringStates } from "../lib/rings.ts";

export function useToday(): string {
  const { data: profile } = useProfile();
  return todayLocal(profile?.timezone);
}

/** The current time, refreshed every minute so Today follows the clock. */
function useClock(): number {
  const [t, setT] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setT(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return t;
}

function nowHHMM(ms = Date.now()) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const GREETING: Record<DayPart, string> = { morning: "Good morning", midday: "Good afternoon", evening: "Good evening", night: "Winding down" };

// What matters most changes through the day; the home screen follows.
// Morning: sleep, breakfast, water. Midday: meals and progress. Evening: dinner, movement, tomorrow. Night: the day's summary and rest.
const ORDER: Record<DayPart, string[]> = {
  morning: ["rings", "body", "next", "water", "energy", "reminders", "play", "weight", "reports"],
  midday: ["rings", "energy", "next", "water", "play", "body", "reminders", "reports"],
  evening: ["rings", "energy", "next", "play", "body", "tomorrow", "water", "reports"],
  night: ["rings", "energy", "tomorrow", "body", "rituals", "play", "reports"],
};

export function Today() {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const celebrate = useCelebrate();
  const today = useToday();
  const clock = useClock();
  const game = useGamification();
  const { data: profile } = useProfile();
  const targets = useTargets(today);
  const logs = useFoodLogs(today);
  const water = useWater(today);
  const plan = usePlan(today);
  const tomorrow = usePlan(addDays(today, 1));
  const summary = useDailySummary(addDays(today, -1));
  const wear = useWearableDaily(addDays(today, -7), today);
  const sleep = useSleep(today, today);
  const sync = useSyncStatus();
  const weights = useWeights(60);
  const { data: goal } = useGoal();
  const reminders = useReminders();
  const checkins = useCheckins(addDays(today, -27));
  const conditions = useConditions();
  const sugarCondition = (conditions.data ?? []).some((c) => c.status !== "resolved" && /diabet/i.test(c.name));
  const hba1c = useLatestLabDate("hba1c", sugarCondition);
  const workoutPlan = useWorkoutPlan(weekStart(today));
  const workoutLogs = useWorkoutLogs(1);
  const workoutDay = workoutPlan.data?.plan.days.find((d) => d.date === today && d.kind !== "rest" && d.items.length);
  const workoutDone = (workoutLogs.data ?? []).some((l) => l.performed_on === today);
  const flaggedQ = useQuery({
    queryKey: ["analysis", "flagged", uid],
    enabled: !!uid,
    queryFn: async () => (await supabase.from("document_analyses").select("document_id, max_severity, created_at, medical_documents(file_name, lab_name, report_date)").eq("user_id", uid).in("max_severity", ["see_doctor", "urgent"]).order("created_at", { ascending: false }).limit(3)).data ?? [],
  });
  const [foods, setFoods] = useState<Map<string, FoodLike> | null>(null);
  const [logging, setLogging] = useState<string | null>(null);

  const content = plan.data?.content;
  useEffect(() => {
    if (!content) return;
    const keys = content.meals.flatMap((m) => m.dishes.flatMap((d) => d.portions.flatMap((p) => p.ingredients.map((i) => i.food_key))));
    void foodsFor(keys).then(setFoods);
  }, [content]);

  const eaten = useMemo(() => {
    const t = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0 };
    for (const l of logs.data ?? []) {
      t.kcal += Number(l.kcal); t.protein_g += Number(l.protein_g); t.carbs_g += Number(l.carbs_g); t.fat_g += Number(l.fat_g); t.fibre_g += Number(l.fibre_g);
    }
    return t;
  }, [logs.data]);
  const loggedSlots = new Set((logs.data ?? []).map((l) => l.meal_slot));
  const nextMeal: PlanMeal | undefined = content?.meals.find((m) => !loggedSlots.has(m.slot) && portionFor(m, uid).length > 0 && m.time >= addMinutes(nowHHMM(), -90));
  const waterTotal = (water.data ?? []).reduce((s, w) => s + w.amount_ml, 0);
  const t = targets.data?.targets;
  const waterGoal = t?.water_ml ?? 2500;
  const metric = (k: string, date = today) => wear.data?.find((w) => w.metric === k && w.date === date)?.value ?? null;
  const restingHr = [...(wear.data ?? [])].reverse().find((w) => w.metric === "resting_hr")?.value ?? null;
  const sleepMin = (sleep.data ?? []).reduce((s, x) => s + x.asleep_minutes, 0) || null;
  const steps = metric("steps");
  const flagged = (flaggedQ.data ?? []) as unknown as { document_id: string; max_severity: string; medical_documents: { file_name: string; lab_name: string | null; report_date: string | null } | null }[];
  const part = dayPart(new Date().getHours());
  const first = profile?.display_name?.split(" ")[0];
  const todayChecks = new Set((checkins.data ?? []).filter((c) => c.checkin_date === today).map((c) => c.habit));
  const activeDates = new Set((checkins.data ?? []).map((c) => c.checkin_date));
  const streakDays = streak(activeDates, today);
  const rings = ringStates([
    { key: "protein", label: "Protein", value: eaten.protein_g, max: t?.protein_g, color: "var(--c-protein)", unit: "g" },
    { key: "water", label: "Water", value: waterTotal / 1000, max: waterGoal / 1000, color: "var(--c-water)", unit: "L", digits: 1 },
    { key: "steps", label: "Steps", value: steps ?? NaN, max: profile?.steps_target, color: "var(--c-move)", unit: "" },
  ]);
  const closedAll = allClosed(rings);
  const avgProgress = rings.length ? rings.reduce((n, r) => n + r.progress, 0) / rings.length : 0;
  const mood: MascotMood = closedAll ? "cheer" : part === "night" ? "sleepy" : avgProgress >= 0.5 ? "happy" : "calm";
  const ringNum = (n: number, d = 0) => n.toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d });
  const mascotLines = [
    ...(closedAll ? ["All your rings are closed today. Brilliant!"] : []),
    ...rings.map((r) => (r.closed ? `${r.label} ring closed ✓` : `${r.label}: ${ringNum(r.value, r.digits)} of ${ringNum(r.max, r.digits)}${r.unit ? ` ${r.unit}` : ""}`)),
    ...(game && streakDays > 0 ? [`${streakDays}-day streak. Keep it going!`] : []),
  ];
  if (!mascotLines.length) mascotLines.push("Hi, I'm Ojas! Log a meal and I'll keep score.");

  // Closing every ring is worth a party, once a day (only when fun features are on).
  useEffect(() => {
    if (!game || !closedAll) return;
    const key = "ojas-rings-closed";
    if (localStorage.getItem(key) === today) return;
    localStorage.setItem(key, today);
    celebrate({ title: "All rings closed", body: "Protein, water and steps all done today." });
  }, [game, closedAll, today, celebrate]);

  // Automatic rituals: reaching the water goal and logging meals count without extra taps.
  useEffect(() => {
    if (!uid || !checkins.data) return;
    const due: string[] = [];
    if (waterTotal >= waterGoal && !todayChecks.has("hydration")) due.push("hydration");
    if ((logs.data?.length ?? 0) >= 3 && !todayChecks.has("logged_meals")) due.push("logged_meals");
    if (!due.length) return;
    void Promise.all(due.map((h) => markRitual(uid, h, today))).then(() => qc.invalidateQueries({ queryKey: ["checkins"] }));
    // todayChecks is derived from checkins.data
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, checkins.data, waterTotal, waterGoal, logs.data, today, qc]);

  async function addWater(ml: number) {
    const { data, error } = await supabase.from("water_logs").insert({ user_id: uid, amount_ml: ml, log_date: today }).select("id").single();
    if (error) return toast("Couldn't save water.");
    navigator.vibrate?.(8);
    if (game && waterTotal < waterGoal && waterTotal + ml >= waterGoal) celebrate({ title: "Water goal reached", body: `${(waterGoal / 1000).toFixed(1)} L today. Well done.` });
    void qc.invalidateQueries({ queryKey: ["water"] });
    toast(`+${ml} ml water`, { label: "Undo", run: async () => { await supabase.from("water_logs").delete().eq("id", data.id); void qc.invalidateQueries({ queryKey: ["water"] }); } });
  }

  async function ateAsPlanned(meal: PlanMeal) {
    if (!plan.data) return;
    setLogging(meal.slot);
    try {
      await logPlannedMeal(uid, today, plan.data.id, meal);
      void qc.invalidateQueries({ queryKey: ["food_logs"] });
      toast(`${SLOT_LABEL[meal.slot]} logged from your plan.`);
    } catch {
      toast("Couldn't log that meal.");
    } finally {
      setLogging(null);
    }
  }

  // ---- The companion's briefing, from the agent's own notes and today's real numbers ----
  const brief = (() => {
    const lines: string[] = [];
    if (part === "morning") {
      if (summary.data?.content.note.headline) lines.push(summary.data.content.note.headline);
      if (plan.data?.rationale) lines.push(plan.data.rationale);
      else lines.push("Your plan for today isn't ready yet. I can make one now.");
    } else if (part === "midday") {
      lines.push(nextMeal ? `Next up: ${nextMeal.title} at ${nextMeal.time}.` : "Today's planned meals are logged. Nicely done.");
      if (t) lines.push(`${fmt(Math.max(0, t.protein_g - eaten.protein_g))} g protein still to go today.`);
    } else {
      if (t) lines.push(eaten.kcal > 0 ? `You've had ${fmt(eaten.kcal)} of ${fmt(t.kcal)} kcal and ${fmt(eaten.protein_g)} g protein today.` : "Nothing logged yet today. A quick log helps me plan tomorrow better.");
      lines.push(tomorrow.data ? "Tomorrow's meals are planned, so you can prep tonight." : "I'll prepare tomorrow's plan this evening.");
    }
    return lines.slice(0, 2);
  })();
  const focus = summary.data?.content.note.tomorrow_focus ?? [];
  const askChips = part === "morning"
    ? ["What should I eat before my walk?", "Swap today's lunch for something lighter"]
    : part === "midday"
      ? ["Healthy evening snack ideas", "How am I doing on protein?"]
      : ["What should I prep for tomorrow?", "How was my week?"];

  const sections: Record<string, ReactNode> = {
    rings: rings.length > 0 ? (
      <Card key="rings" className="rings-card" title={<div><span className="eyebrow">Your rings</span><h2>{closedAll ? "All closed today" : rings.filter((r) => r.closed).length ? `${rings.filter((r) => r.closed).length} of ${rings.length} closed` : "Let's close them"}</h2></div>}
        action={game && streakDays > 0 ? <span className="streak-pill"><Flame size={14} aria-hidden /> {streakDays}-day streak</span> : undefined}>
        <div className="rings-row">
          <RingStack rings={rings} />
          <RingLegend rings={rings} />
        </div>
        <div className="rings-week">
          <span className="xs muted">This week</span>
          <WeekStrip activeDates={activeDates} today={today} />
        </div>
      </Card>
    ) : null,
    energy: (
      <Card key="energy">
        {targets.isLoading ? <Skeleton height={170} /> : targets.error ? (
          <Alert tone="warn" title="Targets unavailable">{(targets.error as Error).message}</Alert>
        ) : t ? (
          <div className="stack">
            <div className="row nowrap" style={{ gap: 22 }}>
              <Ring value={eaten.kcal} max={t.kcal} size={148} stroke={14} color="var(--c-energy)" label={`${Math.round(eaten.kcal)} of ${t.kcal} kilocalories eaten`}>
                <div className="ring-big"><CountUp value={Math.abs(t.kcal - eaten.kcal)} /></div>
                <div className="xs muted">{eaten.kcal > t.kcal ? "kcal over" : "kcal left"}</div>
              </Ring>
              <div className="stack grow" style={{ ["--gap" as string]: "10px" }}>
                <Meter label="Protein" value={eaten.protein_g} max={t.protein_g} color="var(--c-protein)" />
                <Meter label="Carbs" value={eaten.carbs_g} max={t.carbs_g} color="var(--c-carbs)" />
                <Meter label="Fat" value={eaten.fat_g} max={t.fat_g} color="var(--c-fat)" />
                <Meter label="Fibre" value={eaten.fibre_g} max={t.fibre_g} color="var(--c-fibre)" />
              </div>
            </div>
            <Link to="/health/weight" className="xs" style={{ textDecoration: "none" }}>{targets.data?.source === "adaptive" ? "Adapted to your progress" : "How your target is set"} →</Link>
          </div>
        ) : null}
      </Card>
    ),
    next: (
      <Card key="next" title={<div><span className="eyebrow">Next meal</span>{nextMeal && <h2 style={{ fontSize: "1.15rem" }}>{nextMeal.title}</h2>}</div>} action={<Link to="/food">Full plan</Link>}>
        {plan.isLoading ? <Skeleton height={80} /> : !plan.data ? (
          <div className="stack">
            <p className="muted small">No plan for today yet.</p>
            <Link to="/food" className="btn secondary">Make today's plan</Link>
          </div>
        ) : nextMeal ? (
          <div className="stack">
            <div className="row between small"><span className="chip you">{SLOT_LABEL[nextMeal.slot]} · {nextMeal.time}</span>
              {foods && <span className="muted tnum">{fmt(mealNutrients(nextMeal, uid, foods).kcal)} kcal</span>}</div>
            {foods && portionFor(nextMeal, uid).map(({ dish, portion }) => (
              <div key={dish} className="small"><span className="bold">{dish}</span>{portion.serving_hint ? ` · ${portion.serving_hint}` : ""}<br /><span className="muted">{describeIngredients(portion, foods)}</span></div>
            ))}
            <div className="row">
              <Button onClick={() => ateAsPlanned(nextMeal)} loading={logging === nextMeal.slot}><Check size={18} aria-hidden /> Ate as planned</Button>
              <Link className="btn ghost" to={`/food/log?slot=${nextMeal.slot}`}>Log something else</Link>
            </div>
          </div>
        ) : <p className="muted small">All of today's planned meals are logged. Nice work.</p>}
      </Card>
    ),
    water: (
      <Card key="water" className="tinted" style={{ scrollMarginTop: 24, ["--c" as string]: "var(--c-water)" }}><span id="water" />
        <div className="row nowrap" style={{ ["--c" as string]: "var(--c-water)", gap: 16 }}>
          <WaterBottle value={waterTotal} max={waterGoal} />
          <div className="grow">
            <div className="bold">Water</div>
            <div className="small muted tnum">{(waterTotal / 1000).toFixed(1)} of {(waterGoal / 1000).toFixed(1)} L {waterTotal >= waterGoal ? "· goal reached" : ""}</div>
            <div className="row" style={{ marginTop: 8 }}>
              <Button size="sm" variant="secondary" onClick={() => addWater(250)}>+ Glass</Button>
              <Button size="sm" variant="secondary" onClick={() => addWater(500)}>+ Bottle</Button>
            </div>
          </div>
        </div>
      </Card>
    ),
    play: (
      <section key="play" className="stack" style={{ ["--gap" as string]: "10px" }}>
        <h2 className="group-title">Play</h2>
        <PlayRow played={todayChecks} />
      </section>
    ),
    rituals: (() => {
      const habits = habitsForDate(today);
      const done = habits.filter((h) => todayChecks.has(h.key)).length;
      const g = garden(activeDates, today);
      const days = streakDays;
      return (
        <Link key="rituals" to="/move/mind" className="card pressable">
          <div className="row nowrap" style={{ ["--c" as string]: "var(--c-fibre)", gap: 14 }}>
            <span className="tile-icon lg"><Sprout size={24} aria-hidden /></span>
            <div className="grow">
              <div className="bold">Today's rituals</div>
              <div className="small muted">{done} of 3 habits{game ? ` · ${g.plants.filter((p) => p.stage === 4).length} plants in bloom` : ""}</div>
            </div>
            {game && days > 0 && <span className="streak"><Flame size={14} aria-hidden /> {days}</span>}
            <ChevronRight size={18} className="faint" aria-hidden />
          </div>
          <div className="row" style={{ marginTop: 12, ["--gap" as string]: "6px" }}>
            {habits.map((h) => <span key={h.key} className={`chip ${todayChecks.has(h.key) ? "good" : ""}`}>{todayChecks.has(h.key) ? "✓ " : ""}{h.title}</span>)}
          </div>
        </Link>
      );
    })(),
    body: (
      <Card key="body" title={<div className="row"><Watch size={18} aria-hidden className="muted" /><h2>Body</h2></div>} action={<Link to="/move">Details</Link>}>
        {sync.data?.last_sync_at ? (
          <div className="stack">
            <div className="grid-3">
              <BodyStat icon={<Footprints size={16} aria-hidden />} color="var(--c-move)" label="Steps" value={fmt(steps)} sub={profile?.steps_target ? `of ${fmt(profile.steps_target)}` : ""} pct={steps && profile?.steps_target ? steps / profile.steps_target : null} />
              <BodyStat icon={<Moon size={16} aria-hidden />} color="var(--c-sleep)" label="Sleep" value={minutesText(sleepMin)} sub="last night" pct={sleepMin ? sleepMin / 480 : null} />
              <BodyStat icon={<HeartPulse size={16} aria-hidden />} color="var(--c-heart)" label="Resting" value={restingHr ? fmt(restingHr) : "–"} sub="bpm" pct={null} />
            </div>
            <div className="row xs muted"><Chip tone="wearable">Watch</Chip> Synced {relativeTime(sync.data.last_sync_at)}</div>
          </div>
        ) : (
          <div className="row nowrap small">
            <p className="muted grow">Connect your watch to see steps, sleep and heart rate.</p>
            <Link to="/me/settings#devices" className="btn secondary sm">Connect</Link>
          </div>
        )}
      </Card>
    ),
    weight: (() => {
      const tz = profile?.timezone ?? "Asia/Kolkata";
      const series = trendSeries((weights.data ?? []).map((w) => ({ date: localDate(new Date(w.measured_at), tz), kg: Number(w.weight_kg) })));
      const latest = series.at(-1);
      if (!latest) {
        return (
          <Link key="weight" to="/health/weight" className="card pressable row nowrap" style={{ ["--c" as string]: "var(--c-fat)" }}>
            <span className="tile-icon"><Scale size={18} aria-hidden /></span>
            <span className="grow small"><span className="bold">Log your weight</span><br /><span className="muted">A weekly weigh-in keeps your targets accurate.</span></span>
            <ChevronRight size={18} className="faint" aria-hidden />
          </Link>
        );
      }
      const start = Number(goal?.start_weight_kg ?? latest.trend);
      const target = goal ? Number(goal.target_weight_kg) : null;
      const pct = target != null && start !== target ? Math.max(0, Math.min(1, (start - latest.trend) / (start - target))) : null;
      return (
        <Link key="weight" to="/health/weight" className="card pressable stack" style={{ ["--c" as string]: "var(--c-fat)" }}>
          <div className="row nowrap">
            <span className="tile-icon"><Scale size={18} aria-hidden /></span>
            <div className="grow bold">Weight trend</div>
            <div className="display num" style={{ fontSize: "1.5rem" }}>{latest.trend.toFixed(1)}<span className="small muted"> kg</span></div>
          </div>
          {pct != null && target != null && (
            <>
              <div className="meter"><span style={{ width: `${pct * 100}%` }} /></div>
              <div className="row between xs muted"><span>Start {start.toFixed(1)}</span><span>{Math.round(pct * 100)}% of the way</span><span>Goal {target.toFixed(1)}</span></div>
            </>
          )}
        </Link>
      );
    })(),
    reminders: (() => {
      const upcoming = (reminders.data ?? []).filter((r) => r.enabled && r.next_fire_at).sort((a, b) => String(a.next_fire_at).localeCompare(String(b.next_fire_at))).slice(0, 3);
      if (!upcoming.length) return null;
      return (
        <Card key="reminders" title={<div className="row"><CalendarClock size={18} aria-hidden className="muted" /><h2>Coming up</h2></div>} action={<Link to="/me/reminders">All</Link>}>
          <div className="list">
            {upcoming.map((r) => (
              <div key={r.id} className="list-item small" style={{ minHeight: 48, padding: "8px 2px" }}>
                <span className="grow bold">{r.title}</span>
                <span className="muted tnum">{new Date(String(r.next_fire_at)).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</span>
              </div>
            ))}
          </div>
        </Card>
      );
    })(),
    tomorrow: (
      <Card key="tomorrow" className="soft">
        {tomorrow.data ? (
          <Link to={`/food/plan/${addDays(today, 1)}`} className="row nowrap" style={{ textDecoration: "none", color: "inherit" }}>
            <span className="tile-icon" style={{ ["--c" as string]: "var(--accent)" }}><Check size={18} aria-hidden /></span>
            <span className="grow small"><span className="bold">Tomorrow is planned</span><br /><span className="muted">{tomorrow.data.content?.meals?.slice(0, 2).map((m) => m.title).join(" · ")}</span></span>
            <ChevronRight size={18} className="faint" aria-hidden />
          </Link>
        ) : (
          <p className="small muted">Tomorrow's plan will be prepared this evening. <Link to={`/food/plan/${addDays(today, 1)}`}>Make it now</Link></p>
        )}
      </Card>
    ),
    reports: flagged.length > 0 ? (
      <Card key="reports" title={<div className="row"><FileWarning size={18} aria-hidden style={{ color: "var(--warn)" }} /><h2>Discuss with a doctor</h2></div>} action={<Link to="/health/records">All</Link>}>
        <div className="list">
          {flagged.map((d) => (
            <Link key={d.document_id} to={`/health/records/${d.document_id}`} className="list-item list-link small">
              <span className="grow">{d.medical_documents?.lab_name || d.medical_documents?.file_name || "Report"}<br /><span className="muted xs">{d.medical_documents?.report_date ?? ""}</span></span>
              <Chip tone={d.max_severity === "urgent" ? "bad" : "warn"}>{d.max_severity === "urgent" ? "Prompt attention" : "See a doctor"}</Chip>
            </Link>
          ))}
        </div>
      </Card>
    ) : null,
  };

  const order = ORDER[part];
  const tz = profile?.timezone ?? "Asia/Kolkata";
  const lastWeigh = weights.data?.at(-1);
  const upcoming = (reminders.data ?? []).filter((r) => r.enabled && r.next_fire_at && Date.parse(String(r.next_fire_at)) - clock < 3_600_000 && Date.parse(String(r.next_fire_at)) > clock - 300_000)
    .sort((a, b) => String(a.next_fire_at).localeCompare(String(b.next_fire_at)))[0];
  const top = flagged[0];
  const loadingCore = plan.isLoading || water.isLoading || targets.isLoading;
  const now = priorities({
    part, now: nowHHMM(clock), wake: profile?.wake_time?.slice(0, 5), sleep: profile?.sleep_time?.slice(0, 5),
    flaggedReport: top ? { id: top.document_id, label: top.medical_documents?.lab_name || top.medical_documents?.file_name || "Report", urgent: top.max_severity === "urgent" } : null,
    planToday: !!plan.data, planTomorrow: !!tomorrow.data,
    nextMeal: nextMeal ? { slot: nextMeal.slot, title: nextMeal.title, time: nextMeal.time } : null,
    waterMl: waterTotal, waterGoalMl: waterGoal,
    reminderSoon: upcoming ? { title: upcoming.title, at: localTimeOf(String(upcoming.next_fire_at), tz) } : null,
    daysSinceWeighIn: lastWeigh ? Math.floor((clock - Date.parse(lastWeigh.measured_at)) / 86_400_000) : null,
    syncHoursAgo: sync.data?.last_sync_at ? (clock - Date.parse(sync.data.last_sync_at)) / 3_600_000 : null,
    profileIncomplete: !!profile && !profile.health_profile_at,
    sleepFocus: !!profile && (profile.health_focus?.includes("sleep") || profile.sleep_quality === "poor"),
    labMissing: sugarCondition && hba1c.isSuccess && (!hba1c.data || daysBetween(hba1c.data, today) > 182)
      ? { label: "HbA1c", monthsAgo: hba1c.data ? Math.floor(daysBetween(hba1c.data, today) / 30.4) : null } : null,
    workout: workoutDay && !workoutDone && workoutLogs.isSuccess ? { title: workoutDay.title, minutes: workoutDay.estMin } : null,
  });

  return (
    <div className="stack stack-lg">
      <header className="topbar">
        <div className="grow">
          <span className="eyebrow row nowrap" style={{ ["--gap" as string]: "8px" }}><SkyIcon part={part} />{longDate(today)}</span>
          <h1>{GREETING[part]}{first ? `, ${first}` : ""}</h1>
        </div>
      </header>

      <section className="card stack brief-hero" aria-label="Your briefing from Ojas">
        <div className="agent-card">
          <Mascot size={56} mood={mood} lines={mascotLines} />
          <div className="stack grow" style={{ ["--gap" as string]: "6px" }}>
            <span className="row xs muted" style={{ ["--gap" as string]: "6px" }}><strong style={{ color: "var(--text)" }}>Ojas</strong> · your {part === "morning" ? "morning briefing" : part === "midday" ? "midday check-in" : "evening wrap-up"}</span>
            {brief.map((l) => <p key={l} className="says">{l}</p>)}
            {part === "morning" && focus.length > 0 && (
              <ul className="small" style={{ margin: "2px 0 0", paddingLeft: 18 }}>{focus.slice(0, 3).map((x) => <li key={x}>{x}</li>)}</ul>
            )}
          </div>
        </div>
        <div className="ask-chips">
          {askChips.map((q) => <Link key={q} to={`/ask?q=${encodeURIComponent(q)}`} className="ask-chip">{q}</Link>)}
        </div>
      </section>

      {!loadingCore && (
        <section className="stack" aria-labelledby="now-h">
          <h2 id="now-h" className={now.length ? "group-title" : "sr-only"}>{now.length ? "Now" : "Priorities"}</h2>
          {now.length ? (
            <ol className="list-card priorities" role="list">
              {now.map((p) => {
                const inner = (
                  <>
                    <span className={`prio-dot ${p.tone}`} aria-hidden />
                    <span className="grow"><span className="bold" style={{ display: "block" }}>{p.title}</span><span className="small muted">{p.detail}</span></span>
                    <ChevronRight size={18} className="faint" aria-hidden />
                  </>
                );
                return <li key={p.key}>{p.to.startsWith("#") ? <a href={p.to} className="list-row">{inner}</a> : <Link to={p.to} className="list-row">{inner}</Link>}</li>;
              })}
            </ol>
          ) : <p className="on-track small"><Check size={16} aria-hidden /> You're on track. Nothing needs your attention right now.</p>}
        </section>
      )}

      <div className="flow">{order.map((k) => sections[k])}</div>
    </div>
  );
}

function BodyStat({ icon, color, label, value, sub, pct }: { icon: ReactNode; color: string; label: string; value: string; sub: string; pct: number | null }) {
  return (
    <div className="stat" style={{ ["--c" as string]: color }}>
      <span className="row small" style={{ ["--gap" as string]: "6px", color }}>{icon}<span className="label" style={{ color: "var(--muted)" }}>{label}</span></span>
      <span className="value">{value}</span>
      <span className="xs muted">{sub}</span>
      {pct != null && <div className="meter" style={{ height: 5, marginTop: 4 }}><span style={{ width: `${Math.min(1, pct) * 100}%` }} /></div>}
    </div>
  );
}

function localTimeOf(iso: string, tz: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz });
}

function addMinutes(hhmm: string, delta: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const t = Math.max(0, Math.min(1439, h * 60 + m + delta));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}
