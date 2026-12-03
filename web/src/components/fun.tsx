// Playful, data-driven pieces for Today: activity rings, the water bottle, the week strip and the sky icon.
// Everything here draws real numbers; nothing is decorative-only data.
import { useId } from "react";
import type { CSSProperties } from "react";
import { Check, Moon, Sun } from "./icons.tsx";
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
