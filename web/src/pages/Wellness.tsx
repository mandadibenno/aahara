import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  Apple, Award, Check, ChefHat, Droplets, Egg, Flame, Footprints, GlassWater, HeartHandshake, Lightbulb, Moon, PersonStanding, Salad, Sprout, Sun, Utensils, Wind,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { addDays } from "@core/time.ts";
import type { DietTag } from "@core/nutrition.ts";
import { useProfile, useUserId } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import {
  BADGES, earnedBadges, garden, habitsForDate, streak,
} from "../lib/wellness.ts";
import type { GardenState, HabitDef } from "../lib/wellness.ts";
import { quizForDate } from "../lib/quiz.ts";
import type { QuizQuestion } from "../lib/quiz.ts";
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
  const { partner, household } = usePartner();
  const couple = useCoupleChallenges(household);
  const [breathing, setBreathing] = useState(false);
  const [quiz, setQuiz] = useState(false);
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
  const activeChallenge = (couple.data?.challenges ?? []).find((c) => c.starts_on <= today && c.ends_on >= today);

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
      <PageHeader eyebrow="Wellness" title="Your rituals" sub="Small, kind habits. No pressure, nothing to lose."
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
          <p className="xs muted">Missed days never wilt anything. Every active day helps a plant grow.</p>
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
        </div>
        <Link to="/together" className="card pressable row nowrap" style={{ ["--c" as string]: "var(--c-heart)" }}>
          <span className="tile-icon lg"><HeartHandshake size={22} aria-hidden /></span>
          <span className="grow">
            <span className="bold" style={{ display: "block" }}>{activeChallenge ? activeChallenge.title : "Together"}</span>
            <span className="small muted">{!partner ? "Invite your partner to share challenges." : activeChallenge ? `${(couple.data?.entries ?? []).filter((e) => e.challenge_id === activeChallenge.id).length} of ${activeChallenge.target} done this week` : "Start a couple challenge for this week."}</span>
          </span>
        </Link>
      </section>

      {game && (
        <section className="stack">
          <div className="row between"><h2>Badges</h2><span className="small muted">{earnedSet.size} of {BADGES.length}</span></div>
          <div className="badges">
            {BADGES.map((b) => (
              <div key={b.key} className={`badge ${earnedSet.has(b.key) ? "" : "locked"}`} style={{ ["--c" as string]: b.color }} title={b.how}>
                <span className="medal"><Award size={26} aria-hidden /></span>
                <span className="name">{b.name}</span>
                <span className="xs muted" style={{ lineHeight: 1.3 }}>{b.how}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {!game && <p className="xs muted center">Garden, streaks and badges are switched off. <Link to="/settings">Turn them on in Settings</Link>.</p>}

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
