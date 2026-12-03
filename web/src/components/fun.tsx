// Playful, data-driven pieces for Today: activity rings, the water bottle, the week strip and the sky icon.
// Everything here draws real numbers; nothing is decorative-only data.
import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Check, Lightbulb, Moon, Puzzle, Sun, Wind } from "./icons.tsx";
import { Link } from "react-router";
import { CountUp } from "./brand.tsx";
import type { RingState } from "../lib/rings.ts";
import { weekStrip } from "../lib/rings.ts";
import type { DayPart } from "../lib/wellness.ts";

const num = (n: number, digits = 0) => n.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: digits });

/** Concentric activity rings, outermost first, drawn in on arrival. */
export function RingStack({ rings, size = 156, stroke = 15, gap = 4 }: { rings: RingState[]; size?: number; stroke?: number; gap?: number }) {
  const c = size / 2;
  const label = rings.map((r) => `${r.label} ${num(r.value, r.digits)} of ${num(r.max, r.digits)} ${r.unit}`).join(", ");
  return (
    <div className="ring-stack" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: "rotate(-90deg)" }}>
        {rings.map((r, i) => {
          const radius = c - stroke / 2 - i * (stroke + gap);
          const len = 2 * Math.PI * radius;
          return (
            <g key={r.key} style={{ ["--c" as string]: r.color }}>
              <circle cx={c} cy={c} r={radius} fill="none" strokeWidth={stroke} className="rs-track" />
              <circle cx={c} cy={c} r={radius} fill="none" strokeWidth={stroke} strokeLinecap="round" className="rs-value"
                strokeDasharray={len} strokeDashoffset={len * (1 - r.progress)}
                style={{ ["--dash" as string]: len, animationDelay: `${i * 120}ms` } as CSSProperties} />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** The legend beside the rings: a coloured dot, the number and a tick when closed. */
export function RingLegend({ rings }: { rings: RingState[] }) {
  return (
    <ul className="ring-legend">
      {rings.map((r) => (
        <li key={r.key} style={{ ["--c" as string]: r.color }}>
          <span className="rl-label">{r.label}{r.closed && <Check size={13} aria-label="closed" className="rl-done" />}</span>
          <span className="rl-value tnum"><CountUp value={r.value} digits={r.digits ?? 0} /><span className="rl-of"> / {num(r.max, r.digits)} {r.unit}</span></span>
        </li>
      ))}
    </ul>
  );
}

/** Monday to Sunday: gold for days you showed up. */
export function WeekStrip({ activeDates, today }: { activeDates: Iterable<string>; today: string }) {
  const days = weekStrip(activeDates, today);
  const count = days.filter((d) => d.active).length;
  return (
    <div className="week-strip" aria-label={`Active on ${count} of 7 days this week`}>
      {days.map((d) => (
        <span key={d.date} className={`ws-day${d.active ? " on" : ""}${d.isToday ? " today" : ""}${d.future ? " future" : ""}`} aria-hidden>{d.letter}</span>
      ))}
    </div>
  );
}

/** A bottle that fills with a gently moving wave. */
export function WaterBottle({ value, max, height = 92 }: { value: number; max: number; height?: number }) {
  const id = `wb${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const pct = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const top = 26, bottom = 116; // fillable area inside the bottle, in viewBox units
  const level = bottom - (bottom - top) * pct;
  return (
    <svg className="water-bottle" width={height * 0.6} height={height} viewBox="0 0 72 120" role="img" aria-label={`${Math.round(pct * 100)}% of your water goal`}>
      <defs>
        <clipPath id={`${id}c`}><path d="M26 6h20v10c0 4 12 8 12 20v72a8 8 0 0 1-8 8H22a8 8 0 0 1-8-8V36c0-12 12-16 12-20Z" /></clipPath>
      </defs>
      <g clipPath={`url(#${id}c)`}>
        <rect x="0" y="0" width="72" height="120" className="wb-glass" />
        <g className="wb-water" style={{ transform: `translateY(${level}px)` }}>
          <path className="wb-wave wb-wave-back" d="M-72 0q9 -6 18 0t18 0t18 0t18 0t18 0t18 0t18 0t18 0V140H-72Z" />
          <path className="wb-wave" d="M-72 2q9 -5 18 0t18 0t18 0t18 0t18 0t18 0t18 0t18 0V140H-72Z" />
        </g>
        <path d="M22 40v58" className="wb-shine" />
      </g>
      <path d="M26 6h20v10c0 4 12 8 12 20v72a8 8 0 0 1-8 8H22a8 8 0 0 1-8-8V36c0-12 12-16 12-20Z" className="wb-outline" />
      <rect x="24" y="1" width="24" height="7" rx="2.5" className="wb-cap" />
    </svg>
  );
}

/** Sun by day, moon by night, gently alive. */
export function SkyIcon({ part }: { part: DayPart }) {
  const night = part === "night" || part === "evening";
  return <span className={`sky-icon ${night ? "moon" : "sun"}`} aria-hidden>{night ? <Moon size={22} /> : <Sun size={22} />}</span>;
}

export type MascotMood = "calm" | "happy" | "cheer" | "sleepy";

/**
 * Ojas with a face. Blinks, glances toward your finger or cursor, and wears a mood picked from your real day.
 * Tap it and it hops and tells you one true thing about today (lines come from the caller's data).
 */
export function Mascot({ size = 56, mood, lines }: { size?: number; mood: MascotMood; lines: string[] }) {
  const id = `m${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const ref = useRef<HTMLButtonElement>(null);
  const eyes = useRef<SVGGElement>(null);
  const [hop, setHop] = useState(0);
  const [say, setSay] = useState<{ text: string; n: number } | null>(null);

  // Glance toward the pointer. Written straight to the DOM (no re-render) and at most once a frame.
  useEffect(() => {
    if (mood === "sleepy" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const el = ref.current, g = eyes.current;
        if (!el || !g) return;
        const r = el.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
        const d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 240) * 2.6;
        g.style.transform = `translate(${(dx / d) * k}px, ${(dy / d) * k}px)`;
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onMove, { passive: true });
    return () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerdown", onMove); cancelAnimationFrame(frame); };
  }, [mood]);

  useEffect(() => {
    if (!say) return;
    const t = window.setTimeout(() => setSay(null), 3800);
    return () => window.clearTimeout(t);
  }, [say]);

  function tap() {
    setHop((h) => h + 1);
    navigator.vibrate?.(8);
    if (lines.length) setSay((s) => ({ text: lines[(s ? s.n + 1 : 0) % lines.length], n: s ? s.n + 1 : 0 }));
  }

  const smile = mood === "cheer" ? "M24 39q8 9 16 0Z" : mood === "happy" ? "M24 38q8 7 16 0" : mood === "sleepy" ? "M28 41q4 2 8 0" : "M26 39q6 4 12 0";
  return (
    <span className="mascot-wrap">
      <button ref={ref} type="button" className={`mascot ${mood}`} style={{ width: size, height: size }} onClick={tap} aria-label="Ojas. Tap for a quick update.">
        <svg key={hop} className={hop ? "hop" : undefined} width={size} height={size} viewBox="0 0 64 64" aria-hidden>
          <defs>
            <linearGradient id={`${id}a`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#F6E3B0" /><stop offset="0.55" stopColor="#C9A055" /><stop offset="1" stopColor="#6E521E" />
            </linearGradient>
            <radialGradient id={`${id}b`} cx="35%" cy="22%" r="55%"><stop offset="0" stopColor="#fff" stopOpacity=".65" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
          </defs>
          <g className="m-body">
            <circle cx="32" cy="33" r="28" fill={`url(#${id}a)`} />
            <circle cx="32" cy="33" r="28" fill={`url(#${id}b)`} />
            <circle cx="32" cy="33" r="27.25" fill="none" stroke="#FFF1CC" strokeOpacity=".5" strokeWidth="1.5" />
            <circle cx="18.5" cy="38" r="4" className="m-cheek" /><circle cx="45.5" cy="38" r="4" className="m-cheek" />
            {mood === "sleepy" ? (
              <g className="m-closed"><path d="M20 30q4 3 8 0" /><path d="M36 30q4 3 8 0" /></g>
            ) : mood === "cheer" ? (
              <g className="m-closed"><path d="M20 31q4-5 8 0" /><path d="M36 31q4-5 8 0" /></g>
            ) : (
              <g ref={eyes} className="m-eyes"><g className="m-blink"><ellipse cx="24" cy="29" rx="3" ry="4" /><ellipse cx="40" cy="29" rx="3" ry="4" /><circle cx="25" cy="27.5" r="1.1" className="m-glint" /><circle cx="41" cy="27.5" r="1.1" className="m-glint" /></g></g>
            )}
            <path d={smile} className={`m-mouth${mood === "cheer" ? " open" : ""}`} />
          </g>
          {mood === "sleepy" && <g className="m-zzz"><text x="50" y="14">z</text><text x="56" y="7">z</text></g>}
          {mood === "cheer" && <g className="m-sparks"><path d="M6 10l2 4 4 2-4 2-2 4-2-4-4-2 4-2Z" /><path d="M56 4l1.5 3 3 1.5-3 1.5L56 13l-1.5-3-3-1.5 3-1.5Z" /></g>}
        </svg>
      </button>
      {say && <span key={say.n} className="mascot-say" role="status">{say.text}</span>}
    </span>
  );
}

const PLAYS = [
  { key: "breathe", title: "Breathe", sub: "1 minute calm", icon: Wind, color: "var(--c-mind)", ritual: "breathing" },
  { key: "quiz", title: "Food quiz", sub: "5 questions", icon: Lightbulb, color: "var(--accent)", ritual: "quiz" },
  { key: "match", title: "Protein match", sub: "Beat your time", icon: Puzzle, color: "var(--c-move)", ritual: "match" },
] as const;

/** Quick games and calm-downs, one tap from Today. A tick shows what you've already played today. */
export function PlayRow({ played }: { played: Set<string> }) {
  return (
    <section className="play-row" aria-label="Play">
      {PLAYS.map((p) => (
        <Link key={p.key} to={`/move/mind?play=${p.key}`} className={`play-tile ${p.key}`} style={{ ["--c" as string]: p.color }}>
          <span className="play-art" aria-hidden><p.icon size={26} /></span>
          <span className="bold">{p.title}</span>
          <span className="xs muted">{played.has(p.ritual) ? "Played today ✓" : p.sub}</span>
        </Link>
      ))}
    </section>
  );
}
