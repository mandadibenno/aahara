import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Check, Droplets, Footprints, HeartPulse, Moon, Sparkles, Watch } from "lucide-react";
import { addDays } from "@core/time.ts";
import type { FoodLike } from "@core/nutrition.ts";
import type { PlanMeal } from "@core/planner.ts";
import {
  useDailySummary, useFoodLogs, useNotifications, usePlan, useProfile, useSleep, useSyncStatus, useTargets, useUserId, useWater, useWearableDaily,
} from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { fmt, longDate, minutesText, relativeTime, SLOT_LABEL, todayLocal } from "../lib/format.ts";
import { describeIngredients, foodsFor, logPlannedMeal, mealNutrients, portionFor } from "../lib/planLog.ts";
import { Alert, Button, Card, Chip, Meter, ProvenanceChip, Ring, Skeleton, Stat, useToast } from "../components/ui.tsx";

export function useToday(): string {
  const { data: profile } = useProfile();
  return todayLocal(profile?.timezone);
}

function nowHHMM() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function Today() {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const today = useToday();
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
  const flaggedQ = useQuery({
    queryKey: ["analysis", "flagged", uid],
    enabled: !!uid,
    queryFn: async () => (await supabase.from("document_analyses").select("document_id, max_severity, created_at, medical_documents(file_name, lab_name, report_date)").eq("user_id", uid).in("max_severity", ["see_doctor", "urgent"]).order("created_at", { ascending: false }).limit(3)).data ?? [],
  });
  const notes = useNotifications();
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
  const metric = (k: string, date = today) => wear.data?.find((w) => w.metric === k && w.date === date)?.value ?? null;
  const restingHr = [...(wear.data ?? [])].reverse().find((w) => w.metric === "resting_hr")?.value ?? null;
  const sleepMin = (sleep.data ?? []).reduce((s, x) => s + x.asleep_minutes, 0) || null;
  const unread = (notes.data ?? []).filter((n) => !n.read_at && n.status !== "skipped").length;
  const flagged = (flaggedQ.data ?? []) as unknown as { document_id: string; max_severity: string; medical_documents: { file_name: string; lab_name: string | null; report_date: string | null } | null }[];

  async function addWater(ml: number) {
    const { data, error } = await supabase.from("water_logs").insert({ user_id: uid, amount_ml: ml, log_date: today }).select("id").single();
    if (error) return toast("Couldn't save water.");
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

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <div className="stack stack-lg">
      <div className="topbar">
        <div>
          <h1>{greeting}{profile?.display_name ? `, ${profile.display_name.split(" ")[0]}` : ""}</h1>
          <span className="sub">{longDate(today)}</span>
        </div>
        <Link to="/inbox" className="icon-btn" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}>
          <Bell size={20} aria-hidden />
          {unread > 0 && <span className="chip bad" style={{ position: "absolute", transform: "translate(14px,-14px)" }}>{unread}</span>}
        </Link>
      </div>

      {(plan.data?.rationale || summary.data) && (
        <Card className="brief stack">
          <div className="row"><Sparkles size={18} aria-hidden style={{ color: "var(--primary)" }} /><span className="bold">Today's brief</span><ProvenanceChip value="ai_generated" /></div>
          {plan.data?.rationale && <p>{plan.data.rationale}</p>}
          {summary.data?.content.note.tomorrow_focus?.length ? (
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
              {summary.data.content.note.tomorrow_focus.map((x) => <li key={x}>{x}</li>)}
            </ul>
          ) : null}
        </Card>
      )}

      <div className="wide-2">
        <div className="stack">
          <Card>
            {targets.isLoading ? <Skeleton height={140} /> : targets.error ? (
              <Alert tone="warn" title="Targets unavailable">{(targets.error as Error).message}</Alert>
            ) : t ? (
              <div className="row nowrap" style={{ gap: 20 }}>
                <Ring value={eaten.kcal} max={t.kcal} label={`${Math.round(eaten.kcal)} of ${t.kcal} kilocalories eaten`}>
                  <div className="tnum bold" style={{ fontSize: "1.5rem" }}>{fmt(Math.abs(t.kcal - eaten.kcal))}</div>
                  <div className="xs muted">{eaten.kcal > t.kcal ? "kcal over" : "kcal left"}</div>
                </Ring>
                <div className="stack grow">
                  <Meter label="Protein" value={eaten.protein_g} max={t.protein_g} />
                  <Meter label="Carbs" value={eaten.carbs_g} max={t.carbs_g} />
                  <Meter label="Fat" value={eaten.fat_g} max={t.fat_g} />
                  <Meter label="Fibre" value={eaten.fibre_g} max={t.fibre_g} />
                </div>
              </div>
            ) : null}
            {t && <p className="xs muted" style={{ marginTop: 10 }}>{fmt(eaten.kcal)} eaten of {fmt(t.kcal)} kcal · target {targets.data?.source === "adaptive" ? "adapted to your real data" : targets.data?.source === "manual" ? "set by you" : "from formulas"} · <Link to="/progress">how it's calculated</Link></p>}
          </Card>

          <Card title="Next meal" action={<Link to="/plan" className="small">Full plan</Link>}>
            {plan.isLoading ? <Skeleton height={80} /> : !plan.data ? (
              <div className="stack">
                <p className="muted small">No plan for today yet.</p>
                <Link to="/plan" className="btn secondary">Make today's plan</Link>
              </div>
            ) : nextMeal ? (
              <div className="stack">
                <div className="row between"><span className="bold">{SLOT_LABEL[nextMeal.slot]} · {nextMeal.time}</span>
                  {foods && <span className="small muted tnum">{fmt(mealNutrients(nextMeal, uid, foods).kcal)} kcal</span>}</div>
                <p>{nextMeal.title}</p>
                {foods && portionFor(nextMeal, uid).map(({ dish, portion }) => (
                  <div key={dish} className="small"><span className="bold">{dish}</span>{portion.serving_hint ? ` · ${portion.serving_hint}` : ""}<br /><span className="muted">{describeIngredients(portion, foods)}</span></div>
                ))}
                <div className="row">
                  <Button onClick={() => ateAsPlanned(nextMeal)} loading={logging === nextMeal.slot}><Check size={18} aria-hidden /> Ate as planned</Button>
                  <Link className="btn secondary" to={`/log?slot=${nextMeal.slot}`}>Log something else</Link>
                </div>
              </div>
            ) : <p className="muted small">All of today's planned meals are logged. Nice work.</p>}
          </Card>
        </div>

        <div className="stack">
          <Card title={<div className="row"><Droplets size={18} aria-hidden style={{ color: "var(--chart-4)" }} /><h2>Water</h2></div>}>
            <div className="stack">
              <Meter label="Today" value={waterTotal} max={t?.water_ml ?? 2500} unit="ml" />
              <div className="row">
                <Button variant="secondary" onClick={() => addWater(250)}>+ 250 ml</Button>
                <Button variant="secondary" onClick={() => addWater(500)}>+ 500 ml</Button>
              </div>
            </div>
          </Card>

          <Card title={<div className="row"><Watch size={18} aria-hidden /><h2>Body</h2></div>} action={<Link to="/activity" className="small">Details</Link>}>
            {sync.data?.last_sync_at ? (
              <div className="stack">
                <div className="grid-3">
                  <Stat label="Steps" value={fmt(metric("steps"))} sub={<><Footprints size={12} aria-hidden /> goal {fmt(profile?.steps_target)}</>} />
                  <Stat label="Sleep" value={minutesText(sleepMin)} sub={<><Moon size={12} aria-hidden /> last night</>} />
                  <Stat label="Resting HR" value={restingHr ? `${fmt(restingHr)}` : "–"} sub={<><HeartPulse size={12} aria-hidden /> bpm</>} />
                </div>
                <div className="row xs muted"><ProvenanceChip value="wearable" /> Synced {relativeTime(sync.data.last_sync_at)}</div>
              </div>
            ) : (
              <div className="stack small">
                <p className="muted">Connect your Galaxy Watch, Pixel Watch or Fitbit through the Android companion to see steps, sleep and heart data here.</p>
                <Link to="/settings#devices" className="btn secondary sm">Connect a watch</Link>
              </div>
            )}
          </Card>

          {flagged.length > 0 && (
            <Card title="Reports to discuss with a doctor" action={<Link to="/reports" className="small">All</Link>}>
              <div className="list">
                {flagged.map((d) => (
                  <Link key={d.document_id} to={`/reports/${d.document_id}`} className="list-item list-link small">
                    <span className="grow">{d.medical_documents?.lab_name || d.medical_documents?.file_name || "Report"}<br /><span className="muted xs">{d.medical_documents?.report_date ?? ""}</span></span>
                    <Chip tone={d.max_severity === "urgent" ? "bad" : "warn"}>{d.max_severity === "urgent" ? "Prompt attention" : "See a doctor"}</Chip>
                  </Link>
                ))}
              </div>
            </Card>
          )}

          <Card className="soft">
            {tomorrow.data ? (
              <div className="row between"><span className="small"><Check size={14} aria-hidden /> Tomorrow's plan is ready.</span><Link className="small" to={`/plan/${addDays(today, 1)}`}>See it</Link></div>
            ) : (
              <p className="small muted">Tomorrow's plan will be prepared this evening automatically. <Link to={`/plan/${addDays(today, 1)}`}>Make it now</Link></p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

function addMinutes(hhmm: string, delta: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const t = Math.max(0, Math.min(1439, h * 60 + m + delta));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}
