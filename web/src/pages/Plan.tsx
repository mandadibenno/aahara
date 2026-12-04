import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChefHat, RefreshCw, ShoppingBasket, Sparkles } from "../components/icons.tsx";
import { addDays } from "@core/time.ts";
import { formatAmount } from "@core/nutrition.ts";
import type { FoodLike } from "@core/nutrition.ts";
import type { MealSlot, PlanDish, PlanMeal } from "@core/planner.ts";
import { prepTasks } from "@core/briefing.ts";
import { useFoodLogs, useHousehold, usePlan, useUserId } from "../lib/hooks.ts";
import { useScrollFade } from "../lib/scrollFade.ts";
import { retryRequest, statusForDate, usePlanJobs } from "../lib/planJobs.ts";
import type { PlanJob } from "../lib/planJobs.ts";
import { callFunction } from "../lib/api.ts";
import { fmt, shortDate, SLOT_LABEL } from "../lib/format.ts";
import { describeIngredients, foodsFor, logPlannedMeal, mealNutrients, portionFor } from "../lib/planLog.ts";
import { Alert, Button, Card, Empty, Field, Loading, ProvenanceChip, Segmented, Sheet, useToast } from "../components/ui.tsx";
import { useToday } from "./Today.tsx";
import { PageHeader } from "../components/brand.tsx";

function cookTotals(d: PlanDish, foods: Map<string, FoodLike>): string {
  const acc = new Map<string, number>();
  for (const p of d.portions) for (const i of p.ingredients) acc.set(i.food_key, (acc.get(i.food_key) ?? 0) + i.amount);
  return [...acc.entries()].map(([k, amt]) => {
    const f = foods.get(k);
    return f ? `${f.unit === "pc" ? "" : `${f.name.split(",")[0].split("(")[0].trim().toLowerCase()} `}${formatAmount(f, amt)}` : k;
  }).join(" · ");
}

export function PlanPage() {
  const uid = useUserId();
  const today = useToday();
  const params = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const date = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : today;
  const plan = usePlan(date);
  const logs = useFoodLogs(date);
  const household = useHousehold();
  const [view, setView] = useState<string>("me");
  const [foods, setFoods] = useState<Map<string, FoodLike> | null>(null);
  const [sheet, setSheet] = useState(false);
  const [notes, setNotes] = useState("");
  const [pantry, setPantry] = useState("");
  const [scope, setScope] = useState<"household" | "me">("household");
  const [span, setSpan] = useState<"day" | "week">("day");
  const [changeSlot, setChangeSlot] = useState<MealSlot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [logging, setLogging] = useState<string | null>(null);
  const jobs = usePlanJobs();
  const dayRow = useRef<HTMLDivElement>(null);
  useScrollFade(dayRow, "[aria-pressed=\"true\"]", date);

  const content = plan.data?.content;
  useEffect(() => {
    if (!content) return;
    void foodsFor(content.meals.flatMap((m) => m.dishes.flatMap((d) => d.portions.flatMap((p) => p.ingredients.map((i) => i.food_key))))).then(setFoods);
  }, [content]);

  // Generation status comes from the server's job queue, per date, so it survives navigation,
  // reloads and the phone locking; the plan itself loads as soon as its job finishes.
  const status = statusForDate(jobs.data ?? [], date, plan.data?.created_at ?? null);
  const generating = !!status.active;
  const blocked = generating || busy || jobs.isLoading;
  const taskError = status.failed ? status.failed.last_error ?? "The plan couldn't be generated. Please try again." : null;
  const doneToast = useRef<string | null>(null);
  useEffect(() => {
    // Announce a job that finished while this screen was watching, once its plan is on screen.
    if (status.active) doneToast.current = status.active.id;
    else if (doneToast.current && plan.data) {
      doneToast.current = null;
      toast(status.kind === "meal" ? "Your new meal is ready." : "Your plan is ready.");
    }
  }, [status.active, status.kind, plan.data, toast]);

  const days = useMemo(() => Array.from({ length: 9 }, (_, i) => addDays(today, i - 1)), [today]);
  // A week plan runs from this date up to a week from today (the furthest a plan can be made).
  const weekDays = date < today ? 0 : Math.min(7, Math.round((Date.parse(addDays(today, 7)) - Date.parse(date)) / 86_400_000) + 1);
  const members = plan.data ? plan.data.member_ids : [uid];
  const nameOf = (id: string) => (id === uid ? "Me" : plan.data?.member_totals[id]?.name?.split(" ")[0] ?? "Partner");
  const shown = view === "cook" ? null : view === "me" ? uid : view;
  const loggedSlots = new Set((logs.data ?? []).map((l) => l.meal_slot));
  const inHousehold = (household.data?.length ?? 0) > 1 && household.data?.[0]?.shared_planning;

  async function retry(job: PlanJob) {
    if (blocked) return;
    setBusy(true);
    setError(null);
    try {
      const r = await callFunction<{ task_id: string; existing?: boolean }>("generate-plan", retryRequest(job));
      if (r.existing) toast("This plan is already being prepared.");
      await qc.invalidateQueries({ queryKey: ["plan_jobs"] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function generate() {
    if (blocked) return;
    setBusy(true);
    setError(null);
    try {
      const week = !changeSlot && span === "week" && weekDays > 1;
      const r = await callFunction<{ task_id: string; existing?: boolean }>("generate-plan", changeSlot
        ? { date, slot: changeSlot, notes: notes || undefined }
        : { date, scope, notes: notes || undefined, available_ingredients: pantry || undefined, days: week ? weekDays : 1 });
      if (r.existing) toast("This plan is already being prepared.");
      await qc.invalidateQueries({ queryKey: ["plan_jobs"] });
      setSheet(false);
      setNotes("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function ate(meal: PlanMeal) {
    if (!plan.data) return;
    setLogging(meal.slot);
    try {
      await logPlannedMeal(uid, date, plan.data.id, meal);
      void qc.invalidateQueries({ queryKey: ["food_logs"] });
      toast(`${SLOT_LABEL[meal.slot]} logged.`);
    } catch {
      toast("Couldn't log that meal.");
    } finally {
      setLogging(null);
    }
  }

  const totals = shown ? plan.data?.member_totals[shown] : null;
  // Plans list their own prep; older plans fall back to soaking and batter worked out from the ingredients.
  const prep = plan.data ? { night: prepTasks(plan.data.content, "night_before"), morning: prepTasks(plan.data.content, "morning") } : { night: [], morning: [] };

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Nourish" title="Meal plan" sub="Indian home food, balanced for both of you."
        actions={<Link to="/food/grocery" className="btn secondary sm"><ShoppingBasket size={16} aria-hidden /> Grocery</Link>} />

      <div ref={dayRow} className="pill-row" role="group" aria-label="Day">
        {days.map((d) => (
          <button key={d} className="pill" aria-pressed={d === date} onClick={() => nav(`/food/plan/${d}`)}>
            {d === today ? "Today" : d === addDays(today, 1) ? "Tomorrow" : shortDate(d)}
          </button>
        ))}
      </div>

      {generating && (
        <Alert tone="info" title={status.kind === "meal" && status.slot ? `Changing ${SLOT_LABEL[status.slot].toLowerCase()}…` : status.waiting ? "Waiting for the days before…" : status.kind === "week" ? "Planning your week…" : "Preparing your plan…"}>
          {status.kind === "meal"
            ? "Choosing a different meal that fits the rest of the day and your targets. This usually takes under a minute."
            : status.waiting
              ? "Days are planned one after another so meals vary through the week. This day starts when the day before it is ready."
              : status.kind === "week"
                ? "Days are planned one after another so meals vary through the week. Each day takes one to two minutes; you'll get a notification when the whole week is ready."
                : "Reading your targets, yesterday's intake, activity and preferences. This usually takes one to two minutes; you can leave this screen."}
        </Alert>
      )}
      {error && <Alert tone="bad">{error}</Alert>}
      {!error && status.failed && (
        <Alert tone="bad" title={status.kind === "meal" ? "Couldn't change the meal" : "Couldn't prepare the plan"}>
          <div className="stack" style={{ ["--gap" as string]: "var(--s-2)" }}>
            <span>{taskError}</span>
            <div><Button size="sm" variant="secondary" onClick={() => retry(status.failed!)} loading={busy}><RefreshCw size={15} aria-hidden /> Try again</Button></div>
          </div>
        </Alert>
      )}

      {plan.isLoading || (jobs.isLoading && !plan.data) ? <Loading /> : !plan.data ? (generating ? null : 
        <Card>
          <Empty illo="calendar" title={`No plan for ${date === today ? "today" : shortDate(date)}`}
            action={!blocked && !status.failed && <Button onClick={() => { setChangeSlot(null); setSheet(true); }}><Sparkles size={18} aria-hidden /> Make a plan</Button>}>
            Plans are prepared automatically every evening for the next day. You can also make one now.
          </Empty>
        </Card>
      ) : (
        <>
          {members.length > 1 && (
            <Segmented label="Whose plan" value={view} onChange={setView}
              options={[...members.map((m) => ({ value: m === uid ? "me" : m, label: nameOf(m) })), { value: "cook", label: <><ChefHat size={15} aria-hidden /> Cook for two</> }]} />
          )}

          <Card className="brief stack">
            <div className="row between">
              <div className="row"><Sparkles size={16} aria-hidden /><ProvenanceChip value="ai_generated" /></div>
              {!blocked && <Button size="sm" variant="ghost" onClick={() => { setChangeSlot(null); setSheet(true); }}><RefreshCw size={15} aria-hidden /> Remake</Button>}
            </div>
            {plan.data.rationale && <p>{plan.data.rationale}</p>}
            {totals && (
              <div className="grid-3 small">
                <div><span className="bold tnum">{fmt(totals.totals.kcal)}</span> <span className="muted">/ {fmt(totals.target.kcal)} kcal</span></div>
                <div><span className="bold tnum">{fmt(totals.totals.protein_g)} g</span> <span className="muted">protein</span></div>
                <div><span className="bold tnum">{fmt(totals.totals.fibre_g)} g</span> <span className="muted">fibre</span></div>
              </div>
            )}
            {view === "cook" && <p className="small muted">Quantities are the total to cook for everyone. Weigh raw rice, dal, atta and meat; serve each person their portion.</p>}
          </Card>

          {(prep.night.length > 0 || prep.morning.length > 0) && (
            <Card title="Prepare ahead">
              <div className="stack" style={{ ["--gap" as string]: "var(--s-2)" }}>
                {prep.night.length > 0 && <div className="small"><span className="bold">The night before:</span> {prep.night.join("; ")}.</div>}
                {prep.morning.length > 0 && <div className="small"><span className="bold">In the morning:</span> {prep.morning.join("; ")}.</div>}
              </div>
            </Card>
          )}

          <div className="stack">
            {plan.data.content.meals.map((meal) => {
              const mine = shown ? portionFor(meal, shown) : [];
              if (shown && !mine.length) return null;
              const done = shown === uid && loggedSlots.has(meal.slot);
              const n = shown && foods ? mealNutrients(meal, shown, foods) : null;
              return (
                <Card key={`${meal.slot}-${meal.time}`} as="article" className={`meal ${done ? "done" : ""}`}>
                  <div className="row between nowrap">
                    <div>
                      <span className="xs muted tnum">{meal.time} · {SLOT_LABEL[meal.slot]}</span>
                      <h3>{meal.title}</h3>
                    </div>
                    {n && <span className="small tnum muted" style={{ textAlign: "right" }}>{fmt(n.kcal)} kcal<br />P {fmt(n.protein_g)} · F {fmt(n.fat_g)} · fib {fmt(n.fibre_g)}</span>}
                  </div>
                  <div style={{ marginTop: 8 }}>
                    {(shown ? mine.map((x) => ({ name: x.dish, portion: x.portion, dish: null as PlanDish | null })) : meal.dishes.map((d) => ({ name: d.name, portion: null, dish: d }))).map((row) => (
                      <div className="dish small" key={row.name}>
                        <span className="bold">{row.name}</span>
                        {row.portion?.serving_hint && <span className="chip you" style={{ marginLeft: 6 }}>{row.portion.serving_hint}</span>}
                        {foods && (
                          <div className="muted">
                            {row.portion ? describeIngredients(row.portion, foods) : row.dish ? cookTotals(row.dish, foods) : null}
                          </div>
                        )}
                        {row.dish && row.dish.portions.length > 1 && (
                          <div className="xs" style={{ color: "var(--primary)" }}>
                            Serve: {row.dish.portions.map((p) => `${nameOf(p.member_id)} ${p.serving_hint ?? ""}`.trim()).join(" · ")}
                          </div>
                        )}
                        {(() => {
                          const steps = (row.dish ?? meal.dishes.find((d) => d.name === row.name))?.steps ?? [];
                          return steps.length > 0 && (
                            <details style={{ marginTop: 4 }}>
                              <summary className="xs" style={{ cursor: "pointer", color: "var(--primary)" }}>How to cook</summary>
                              <ol className="xs" style={{ margin: "4px 0 0", paddingLeft: 18 }}>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                            </details>
                          );
                        })()}
                      </div>
                    ))}
                  </div>
                  {meal.swap && <p className="xs muted" style={{ marginTop: 8 }}><span className="bold">Swap:</span> {meal.swap}</p>}
                  {!blocked && date >= today && !done && (
                    <button type="button" className="btn ghost sm" style={{ marginTop: 6, paddingLeft: 0 }} onClick={() => { setChangeSlot(meal.slot); setSheet(true); }}>
                      <RefreshCw size={14} aria-hidden /> Change this meal
                    </button>
                  )}
                  {shown === uid && date <= today && date >= addDays(today, -1) && (
                    <div className="row" style={{ marginTop: 10 }}>
                      {done ? <span className="chip good"><Check size={14} aria-hidden /> Logged</span> : (
                        <>
                          <Button size="sm" onClick={() => ate(meal)} loading={logging === meal.slot}>Ate as planned</Button>
                          <Link className="btn ghost sm" to={`/food/log?slot=${meal.slot}`}>Log something else</Link>
                        </>
                      )}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
          <p className="xs muted center">Nutrition is calculated from the food table (IFCT 2017 / USDA). Portions were scaled to each person's targets.</p>
        </>
      )}

      <Sheet open={sheet} onClose={() => setSheet(false)} title={changeSlot ? `Change ${SLOT_LABEL[changeSlot].toLowerCase()}` : plan.data ? "Remake this plan" : "Make a plan"}>
        <div className="stack">
          {changeSlot && <p className="small muted">The rest of the day stays as it is. Portions across the day are rebalanced to your targets.</p>}
          {!changeSlot && weekDays > 1 && (
            <Field label="How long">{() => (
              <Segmented label="How long" value={span} onChange={setSpan} options={[{ value: "day", label: "This day" }, { value: "week", label: `${weekDays} days` }]} />
            )}</Field>
          )}
          {!changeSlot && inHousehold && (
            <Field label="Plan for">{() => (
              <Segmented label="Plan for" value={scope} onChange={setScope} options={[{ value: "household", label: "Both of us" }, { value: "me", label: "Just me" }]} />
            )}</Field>
          )}
          <Field label="Anything to change? (optional)" hint={changeSlot ? "e.g. 'something quicker', 'no rice', 'use the paneer'" : "e.g. 'lighter dinner', 'no fish today', 'guests for lunch'"}>{(id) => (
            <textarea id={id} className="input" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={600} />
          )}</Field>
          {!changeSlot && (
            <Field label="Ingredients to use up (optional)">{(id) => (
              <input id={id} className="input" placeholder="spinach, paneer, 2 tomatoes" value={pantry} onChange={(e) => setPantry(e.target.value)} maxLength={600} />
            )}</Field>
          )}
          <Button block onClick={generate} loading={busy} disabled={generating}><Sparkles size={18} aria-hidden /> {changeSlot ? "Change meal" : span === "week" && weekDays > 1 ? `Plan ${weekDays} days` : plan.data ? "Remake plan" : "Make plan"}</Button>
          <p className="xs muted">Uses AI (counts toward your monthly AI budget){!changeSlot && span === "week" && weekDays > 1 ? `: one plan per day, ${weekDays} in all` : ""}.</p>
        </div>
      </Sheet>
    </div>
  );
}
