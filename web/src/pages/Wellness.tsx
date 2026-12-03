import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  Apple, Award, Check, ChefHat, Droplets, Egg, Flame, Footprints, GlassWater, Lightbulb, Moon, PersonStanding, Puzzle, Salad, Sprout, Sun, Utensils, Wind,
} from "../components/icons.tsx";
import type { LucideIcon } from "../components/icons.tsx";
import { addDays } from "@core/time.ts";
import type { DietTag } from "@core/nutrition.ts";
import { useProfile, useUserId } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import {
  BADGES, earnedBadges, garden, habitsForDate, streak,
} from "../lib/wellness.ts";
import type { GardenState, HabitDef } from "../lib/wellness.ts";
import { matchRound, quizForDate } from "../lib/quiz.ts";
import type { MatchCard, QuizQuestion } from "../lib/quiz.ts";
import { markRitual, useAchievements, useCheckins, useCoupleChallenges, useGamification, useMindfulCount, usePartner, useToggleCheckin } from "../lib/wellnessData.ts";
import { useToday } from "./Today.tsx";
import { Button, Card, Segmented, Sheet, useToast } from "../components/ui.tsx";
import { PageHeader, useCelebrate } from "../components/brand.tsx";

const HABIT_ICON: Record<HabitDef["icon"], LucideIcon> = {
  salad: Salad, footprints: Footprints, egg: Egg, glass: GlassWater, utensils: Utensils, chef: ChefHat, stretch: PersonStanding, moon: Moon, apple: Apple, sun: Sun,
};

const RITUAL_INFO: Record<string, { title: string; icon: LucideIcon; color: string }> = {
  hydration: { title: "Water goal reached", icon: Droplets, color: "var(--c-water)" },
  logged_meals: { title: "Meals logged", icon: Utensils, color: "var(--c-energy)" },
  breathing: { title: "Breathing session", icon: Wind, color: "var(--c-mind)" },
  quiz: { title: "Food quiz played", icon: Lightbulb, color: "var(--accent)" },
  match: { title: "Protein match played", icon: Puzzle, color: "var(--c-move)" },
};

/** Records newly earned badges and celebrates each one once. */
export function useBadgeSync(today: string) {
  const uid = useUserId();
  const qc = useQueryClient();
  const celebrate = useCelebrate();
  const enabled = useGamification();
  const checkins = useCheckins(addDays(today, -365));
  const mindful = useMindfulCount();
  const achievements = useAchievements();
  const { household } = usePartner();
  const couple = useCoupleChallenges(household);
  const syncing = useRef(false);

  useEffect(() => {
    if (!enabled || !uid || !checkins.data || mindful.data === undefined || !achievements.data || syncing.current) return;
    const coupleEntries = (couple.data?.entries ?? []).filter((e) => e.user_id === uid).length;
    const earned = earnedBadges({ checkins: checkins.data, mindfulCount: mindful.data, coupleEntries, today });
    const have = new Set(achievements.data.map((a) => a.badge));
    const fresh = [...earned].filter((b) => !have.has(b));
    if (!fresh.length) return;
    syncing.current = true;
    void supabase.from("achievements").insert(fresh.map((badge) => ({ user_id: uid, badge }))).then(({ error }) => {
      syncing.current = false;
      if (error) return;
      void qc.invalidateQueries({ queryKey: ["achievements"] });
      const b = BADGES.find((x) => x.key === fresh[0]);
      if (b) celebrate({ title: `New badge: ${b.name}`, body: b.how + ". Lovely work.", icon: <Medal color={b.color} size={84} /> });
    });
  }, [enabled, uid, checkins.data, mindful.data, achievements.data, couple.data, today, qc, celebrate]);
}

function Medal({ color, size = 56 }: { color: string; size?: number }) {
  return (
    <span className="badge" style={{ ["--c" as string]: color, padding: 0, border: 0, background: "none" }}>
      <span className="medal" style={{ width: size, height: size }}><Award size={size * 0.48} aria-hidden /></span>
    </span>
  );
}

export function GardenView({ state, compact }: { state: GardenState; compact?: boolean }) {
  const colors = ["var(--accent)", "var(--c-energy)", "var(--c-sleep)", "var(--c-heart)", "var(--accent)", "var(--c-water)", "var(--c-energy)"];
  const n = state.plants.length;
  return (
    <div className="garden" role="img" aria-label={`Wellness garden: ${state.plants.filter((p) => p.stage === 4).length} plants in bloom from ${state.activeDays} active days in the last four weeks.`}>
      <svg viewBox="0 0 360 150" style={{ maxHeight: compact ? 130 : 190 }}>
        <circle cx="318" cy="34" r="16" fill="var(--accent)" opacity=".85" />
        <path d="M0 122 C80 104 140 112 200 116 S300 104 360 112 V150 H0Z" fill="color-mix(in srgb, var(--c-fibre) 35%, var(--surface))" />
        <path d="M0 132 C90 120 170 128 240 130 S320 122 360 126 V150 H0Z" fill="color-mix(in srgb, var(--c-fibre) 55%, var(--surface))" />
        {state.plants.map((p, i) => {
          const x = 180 + (i - (n - 1) / 2) * 44;
          return <Plant key={p.key} x={x} stage={p.stage} color={colors[i % colors.length]} />;
        })}
      </svg>
    </div>
  );
}

function Plant({ x, stage, color }: { x: number; stage: number; color: string }) {
  const h = [0, 14, 30, 44, 54][stage];
  const base = 124;
  return (
    <g className="plant grow-in">
      <path d={`M${x} ${base} V${base - h}`} stroke="var(--primary)" strokeWidth="3.5" strokeLinecap="round" />
      <path d={`M${x} ${base - h * 0.35} c-10 0 -16 -6 -17 -14 c10 0 16 6 17 14Z`} fill="var(--c-fibre)" />
      {stage >= 2 && <path d={`M${x} ${base - h * 0.6} c10 0 16 -6 17 -14 c-10 0 -16 6 -17 14Z`} fill="var(--primary)" />}
      {stage === 3 && <circle cx={x} cy={base - h - 4} r="6" fill={color} opacity=".7" />}
      {stage === 4 && (
        <g transform={`translate(${x} ${base - h - 6})`}>
          {[0, 72, 144, 216, 288].map((a) => <ellipse key={a} cx="0" cy="-8" rx="5.5" ry="8.5" fill={color} transform={`rotate(${a})`} />)}
          <circle r="5" fill="#FFF3D6" />
        </g>
      )}
    </g>
  );
}

export function Wellness() {
  const uid = useUserId();
  const today = useToday();
  const toast = useToast();
  const celebrate = useCelebrate();
  const game = useGamification();
  const { data: profile } = useProfile();
  const checkins = useCheckins(addDays(today, -365));
  const achievements = useAchievements();
  const toggle = useToggleCheckin();
  // Today's "Play" cards link here with ?play=breathe|quiz|match to open that activity straight away.
  const [params, setParams] = useSearchParams();
  const play = params.get("play");
  const [breathing, setBreathingState] = useState(play === "breathe");
  const [quiz, setQuizState] = useState(play === "quiz");
  const [match, setMatchState] = useState(play === "match");
  const clearPlay = () => { if (play) setParams({}, { replace: true }); };
  const setBreathing = (v: boolean) => { setBreathingState(v); if (!v) clearPlay(); };
  const setQuiz = (v: boolean) => { setQuizState(v); if (!v) clearPlay(); };
  const setMatch = (v: boolean) => { setMatchState(v); if (!v) clearPlay(); };
  const [busy, setBusy] = useState<string | null>(null);
  useBadgeSync(today);

  const all = useMemo(() => checkins.data ?? [], [checkins.data]);
  const todayDone = new Set(all.filter((c) => c.checkin_date === today).map((c) => c.habit));
  const activeDates = useMemo(() => new Set(all.map((c) => c.checkin_date)), [all]);
  const days = streak(activeDates, today);
  const g = garden(activeDates, today);
  const habits = habitsForDate(today);
  const doneCount = habits.filter((h) => todayDone.has(h.key)).length;
  const earnedSet = new Set((achievements.data ?? []).map((a) => a.badge));
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));

  async function tickHabit(h: HabitDef) {
    setBusy(h.key);
    try {
      const nowDone = await toggle(h.key, today, todayDone.has(h.key));
      if (nowDone) {
        navigator.vibrate?.(10);
        if (game && doneCount + 1 === habits.length) celebrate({ title: "All three done!", body: "Small habits, big difference. Your garden grows.", icon: <Sprout size={64} color="var(--c-fibre)" /> });
      }
    } catch {
      toast("Couldn't save that. Check your connection.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Wellness" title="Your rituals"
        actions={game && days > 0 ? <span className="streak" title="Days in a row with at least one habit"><Flame size={16} aria-hidden /> {days}</span> : undefined} />

      {game && (
        <Card className="stack" >
          <GardenView state={g} />
          <div className="row between">
            <div>
              <div className="bold">Your garden</div>
              <div className="small muted">{g.activeDays} active {g.activeDays === 1 ? "day" : "days"} in the last 4 weeks · next bloom in {g.nextIn} {g.nextIn === 1 ? "day" : "days"}</div>
            </div>
            <div className="week-dots" aria-label="This week">
              {week.map((d) => (
                <span key={d} className={`${activeDates.has(d) ? "on" : ""} ${d === today ? "today" : ""}`} title={d}>{"SMTWTFS"[new Date(`${d}T12:00:00`).getDay()]}</span>
              ))}
            </div>
          </div>
        </Card>
      )}

      <section className="stack">
        <div className="row between"><h2>Today's three</h2><span className="small muted">{doneCount} of 3</span></div>
        {habits.map((h) => {
          const Icon = HABIT_ICON[h.icon];
          const done = todayDone.has(h.key);
          return (
            <div key={h.key} className={`challenge ${done ? "done" : ""}`} style={{ ["--c" as string]: h.color }}>
              <span className="tile-icon lg"><Icon size={22} aria-hidden /></span>
              <div className="grow">
                <div className="bold">{h.title}</div>
                <div className="small muted">{h.detail}</div>
              </div>
              <button type="button" className="tick" aria-pressed={done} aria-label={`${h.title}: ${done ? "done, tap to undo" : "mark done"}`} disabled={busy === h.key} onClick={() => tickHabit(h)}>
                <Check size={18} strokeWidth={3} aria-hidden />
              </button>
            </div>
          );
        })}
        <div className="grid-2">
          {Object.entries(RITUAL_INFO).map(([k, r]) => (
            <div key={k} className={`challenge ${todayDone.has(k) ? "done" : ""}`} style={{ ["--c" as string]: r.color, padding: 12 }}>
              <span className="tile-icon"><r.icon size={18} aria-hidden /></span>
              <div className="grow small"><div className="bold">{r.title}</div><div className="xs muted">{todayDone.has(k) ? "Done today" : "Not yet today"}</div></div>
            </div>
          ))}
        </div>
      </section>

      <section className="stack">
        <h2>Activities</h2>
        <div className="grid-2">
          <button type="button" className="card pressable stack" style={{ ["--c" as string]: "var(--c-mind)", textAlign: "left", cursor: "pointer" }} onClick={() => setBreathing(true)}>
            <span className="tile-icon lg"><Wind size={22} aria-hidden /></span>
            <span className="bold">Breathe</span>
            <span className="small muted">Slow, calming breaths for 1 to 3 minutes.</span>
          </button>
          <button type="button" className="card pressable stack" style={{ ["--c" as string]: "var(--accent)", textAlign: "left", cursor: "pointer" }} onClick={() => setQuiz(true)}>
            <span className="tile-icon lg"><Lightbulb size={22} aria-hidden /></span>
            <span className="bold">Food quiz</span>
            <span className="small muted">Five quick questions from real nutrition data.</span>
          </button>
          <button type="button" className="card pressable stack" style={{ ["--c" as string]: "var(--c-move)", textAlign: "left", cursor: "pointer" }} onClick={() => setMatch(true)}>
            <span className="tile-icon lg"><Puzzle size={22} aria-hidden /></span>
            <span className="bold">Protein match</span>
            <span className="small muted">Race the clock: pair foods with their protein.</span>
          </button>
        </div>
      </section>

      {game && (
        <section className="stack">
          <div className="row between"><h2>Badges</h2><span className="small muted">{earnedSet.size} of {BADGES.length}</span></div>
          <div className="badges">
            {BADGES.map((b) => (
              <div key={b.key} className={`badge ${earnedSet.has(b.key) ? "" : "locked"}`} style={{ ["--c" as string]: b.color }} title={b.how} aria-label={`${b.name}: ${earnedSet.has(b.key) ? "earned" : b.how}`}>
                <span className="medal"><Award size={26} aria-hidden /></span>
                <span className="name">{b.name}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {!game && <p className="xs muted center">Garden, streaks and badges are switched off. <Link to="/me/settings">Turn them on in Settings</Link>.</p>}

      <BreathingSheet open={breathing} onClose={() => setBreathing(false)} onDone={async (seconds) => {
        await supabase.from("mindful_sessions").insert({ user_id: uid, seconds });
        await markRitual(uid, "breathing", today);
        void checkins.refetch();
        if (game) celebrate({ title: "Calm and centred", body: `${Math.round(seconds / 60)} minute${seconds >= 120 ? "s" : ""} of slow breathing.`, icon: <Wind size={64} color="var(--c-mind)" /> });
      }} />
      <QuizSheet open={quiz} onClose={() => setQuiz(false)} date={today} diet={(profile?.diet_type as DietTag) ?? "nonveg"} onDone={async (score) => {
        await markRitual(uid, "quiz", today);
        void checkins.refetch();
        if (game) celebrate({ title: `${score} of 5`, body: score >= 4 ? "Sharp! You know your food." : "Every question teaches something. Try again tomorrow.", icon: <Lightbulb size={64} color="var(--accent)" /> });
      }} />
      <MatchSheet open={match} onClose={() => setMatch(false)} date={today} diet={(profile?.diet_type as DietTag) ?? "nonveg"} onDone={async (seconds, _misses, best) => {
        await markRitual(uid, "match", today);
        void checkins.refetch();
        if (game && best) celebrate({ title: "New best time!", body: `All four pairs in ${seconds.toFixed(1)} seconds.`, icon: <Puzzle size={64} color="var(--c-move)" /> });
      }} />
    </div>
  );
}

function BreathingSheet({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (seconds: number) => Promise<void> }) {
  const [minutes, setMinutes] = useState<"1" | "2" | "3">("2");
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState<"in" | "out">("in");
  const [left, setLeft] = useState(0);
  const IN = 4000, OUT = 6000;

  useEffect(() => {
    if (!running) return;
    let phaseTimer: ReturnType<typeof setTimeout>;
    const cycle = (p: "in" | "out") => {
      setPhase(p);
      phaseTimer = setTimeout(() => cycle(p === "in" ? "out" : "in"), p === "in" ? IN : OUT);
    };
    cycle("in");
    const tick = setInterval(() => setLeft((s) => s - 1), 1000);
    return () => { clearTimeout(phaseTimer); clearInterval(tick); };
  }, [running]);

  useEffect(() => {
    if (running && left <= 0) {
      const total = Number(minutes) * 60;
      const t = setTimeout(() => { setRunning(false); void onDone(total); }, 0);
      return () => clearTimeout(t);
    }
  }, [left, running, minutes, onDone]);

  function start() {
    setLeft(Number(minutes) * 60);
    setRunning(true);
  }
  function close() {
    setRunning(false);
    onClose();
  }

  return (
    <Sheet open={open} onClose={close} title="Breathe">
      <div className="stack center">
        <div className="breath-stage">
          <div className={`breath-circle ${running ? phase : ""}`} style={{ ["--breath-ms" as string]: `${phase === "in" ? IN : OUT}ms` }} aria-live="polite">
            {running ? (phase === "in" ? "Breathe in" : "Breathe out slowly") : "Ready"}
          </div>
        </div>
        {running ? (
          <>
            <p className="display num" style={{ fontSize: "1.6rem" }}>{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</p>
            <Button variant="secondary" onClick={() => setRunning(false)}>Stop</Button>
          </>
        ) : (
          <>
            <p className="small muted">In for 4 seconds, out for 6. A longer out-breath helps your body settle.</p>
            <div><Segmented label="Length" value={minutes} onChange={setMinutes} options={[{ value: "1", label: "1 min" }, { value: "2", label: "2 min" }, { value: "3", label: "3 min" }]} /></div>
            <Button block onClick={start}><Wind size={18} aria-hidden /> Begin</Button>
          </>
        )}
      </div>
    </Sheet>
  );
}

function QuizSheet({ open, onClose, date, diet, onDone }: { open: boolean; onClose: () => void; date: string; diet: DietTag; onDone: (score: number) => Promise<void> }) {
  const questions: QuizQuestion[] = useMemo(() => quizForDate(date, diet), [date, diet]);
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [finished, setFinished] = useState(false);
  const q = questions[i];

  function pick(key: string) {
    if (picked) return;
    setPicked(key);
    if (key === q.answer) setScore((s) => s + 1);
    navigator.vibrate?.(key === q.answer ? 10 : [8, 30, 8]);
  }
  function next() {
    if (i + 1 >= questions.length) {
      setFinished(true);
      void onDone(score);
      return;
    }
    setI(i + 1);
    setPicked(null);
  }
  function close() {
    setI(0); setPicked(null); setScore(0); setFinished(false);
    onClose();
  }

  return (
    <Sheet open={open} onClose={close} title="Food quiz">
      {!q ? <p className="muted">No questions today.</p> : finished ? (
        <div className="stack center">
          <p className="display" style={{ fontSize: "2.4rem" }}>{score} / {questions.length}</p>
          <p className="muted">New questions tomorrow.</p>
          <Button block onClick={close}>Done</Button>
        </div>
      ) : (
        <div className="stack">
          <div className="row between xs muted"><span>Question {i + 1} of {questions.length}</span><span>Score {score}</span></div>
          <div className="meter"><span style={{ width: `${(i / questions.length) * 100}%` }} /></div>
          <h3 className="display" style={{ fontSize: "1.3rem", margin: "6px 0" }}>{q.prompt}</h3>
          {q.options.map((o) => (
            <button key={o.key} type="button" className={`quiz-option ${picked ? (o.key === q.answer ? "right" : o.key === picked ? "wrong" : "") : ""}`} onClick={() => pick(o.key)} aria-pressed={picked === o.key}>
              <span>{o.name}</span>
              {picked && <span className="small tnum muted">{o.value} g</span>}
            </button>
          ))}
          {picked && (
            <>
              <p className="small" role="status"><strong>{picked === q.answer ? "Correct." : "Not quite."}</strong> {q.explain}</p>
              <Button block onClick={next}>{i + 1 >= questions.length ? "See score" : "Next"}</Button>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

const MATCH_BEST = "ojas-match-best";
/** Wall-clock time for the game timer (only read in event handlers and effects). */
const nowMs = () => Date.now();

function MatchSheet({ open, onClose, date, diet, onDone }: { open: boolean; onClose: () => void; date: string; diet: DietTag; onDone: (seconds: number, misses: number, best: boolean) => Promise<void> }) {
  const [round, setRound] = useState(0);
  const { cards, foods } = useMemo(() => matchRound(date, diet, round), [date, diet, round]);
  const [sel, setSel] = useState<MatchCard | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [wrong, setWrong] = useState<string[]>([]);
  const [misses, setMisses] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<{ seconds: number; best: boolean } | null>(null);
  const [best, setBest] = useState<number | null>(() => Number(localStorage.getItem(MATCH_BEST)) || null);

  useEffect(() => {
    if (startedAt == null || result) return;
    const t = window.setInterval(() => setElapsed((nowMs() - startedAt) / 1000), 100);
    return () => window.clearInterval(t);
  }, [startedAt, result]);

  function reset(nextRound: number) {
    setRound(nextRound); setSel(null); setDone(new Set()); setWrong([]); setMisses(0); setStartedAt(null); setElapsed(0); setResult(null);
  }
  function close() { reset(0); onClose(); }

  function tap(c: MatchCard) {
    if (done.has(c.pair) || wrong.length) return;
    if (startedAt == null) setStartedAt(nowMs());
    if (!sel) { setSel(c); return; }
    if (sel.id === c.id) { setSel(null); return; }
    if (sel.kind === c.kind) { setSel(c); return; }
    if (sel.pair === c.pair) {
      navigator.vibrate?.(12);
      const nextDone = new Set(done).add(c.pair);
      setDone(nextDone);
      setSel(null);
      if (nextDone.size === foods.length) {
        const seconds = Math.round(((nowMs() - (startedAt ?? nowMs())) / 1000) * 10) / 10;
        const isBest = best == null || seconds < best;
        if (isBest) { localStorage.setItem(MATCH_BEST, String(seconds)); setBest(seconds); }
        setElapsed(seconds);
        setResult({ seconds, best: isBest });
        void onDone(seconds, misses, isBest);
      }
    } else {
      navigator.vibrate?.([8, 30, 8]);
      setMisses((m) => m + 1);
      setWrong([sel.id, c.id]);
      setSel(null);
      window.setTimeout(() => setWrong([]), 520);
    }
  }

  return (
    <Sheet open={open} onClose={close} title="Protein match">
      {result ? (
        <div className="stack center match-result">
          <span className="match-trophy" aria-hidden><Award size={44} /></span>
          <p className="display tnum" style={{ fontSize: "2.6rem", margin: 0 }}>{result.seconds.toFixed(1)} s</p>
          <p className="muted" style={{ margin: 0 }}>{result.best ? "New personal best!" : `Best ${best?.toFixed(1)} s`} · {misses} {misses === 1 ? "miss" : "misses"}</p>
          <ul className="match-recap small">
            {foods.map((f) => <li key={f.key}><span>{f.name}</span><span className="tnum bold">{f.protein} g</span></li>)}
          </ul>
          <p className="xs muted">Protein per 100 g as listed in the food table (IFCT 2017 / USDA, approximate).</p>
          <div className="row" style={{ justifyContent: "center" }}>
            <Button variant="ghost" onClick={close}>Done</Button>
            <Button onClick={() => reset(round + 1)}>Play again</Button>
          </div>
        </div>
      ) : (
        <div className="stack">
          <div className="row between small muted">
            <span>Tap a food, then its protein per 100 g.</span>
            <span className="tnum bold" style={{ color: "var(--accent)" }}>{elapsed.toFixed(1)} s</span>
          </div>
          <div className="match-grid" key={round}>
            {cards.map((c, i) => (
              <button key={c.id} type="button" style={{ animationDelay: `${i * 45}ms` }}
                className={`match-card ${c.kind}${sel?.id === c.id ? " sel" : ""}${done.has(c.pair) ? " done" : ""}${wrong.includes(c.id) ? " wrong" : ""}`}
                onClick={() => tap(c)} disabled={done.has(c.pair)} aria-pressed={sel?.id === c.id}>
                {c.text}
              </button>
            ))}
          </div>
          <p className="xs muted center" role="status">{done.size} of {foods.length} matched{misses ? ` · ${misses} ${misses === 1 ? "miss" : "misses"}` : ""}{best != null ? ` · best ${best.toFixed(1)} s` : ""}</p>
        </div>
      )}
    </Sheet>
  );
}
