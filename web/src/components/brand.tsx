// Ojas brand: logo, the companion orb, page header, illustrations, celebrations.
// Everything is inline SVG coloured by CSS variables, so it themes for light and dark and costs no requests.
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";

const RING = "M374.2 247.2 A120 120 0 1 1 276.8 149.8";
const SPARK = "M0-60C6-18 18-6 60 0C18 6 6 18 0 60C-6 18-18 6-60 0C-18-6-6-18 0-60Z";

/** The mark: a black glass tile, a rainbow ring (your daily rhythm, almost closed) and a white spark of energy. */
export function Mark({ size = 32, tile = true }: { size?: number; tile?: boolean }) {
  const id = `mk${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden focusable="false">
      <defs>
        <linearGradient id={`${id}r`} x1="0.1" y1="0.1" x2="0.9" y2="0.9">
          <stop offset="0" stopColor="#7C5CFF" /><stop offset="0.5" stopColor="#FF4FA3" /><stop offset="1" stopColor="#FFB020" />
        </linearGradient>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".22" /><stop offset="0.5" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      {tile && <rect width="512" height="512" rx="120" fill="#0A0A0B" />}
      {tile && <rect width="512" height="512" rx="120" fill={`url(#${id}g)`} />}
      <path d={RING} fill="none" stroke={`url(#${id}r)`} strokeWidth="50" strokeLinecap="round" />
      <path transform="translate(346 170) scale(1.05)" d={SPARK} fill={tile ? "#FFFFFF" : "currentColor"} />
    </svg>
  );
}

export function Logo({ size = 30 }: { size?: number }) {
  return (
    <span className="row nowrap" style={{ gap: 10 }}>
      <Mark size={size} />
      <strong className="display" style={{ fontSize: size * 0.82, letterSpacing: "-0.04em" }}>ojas</strong>
    </span>
  );
}

/** Ojas, the companion: a softly breathing glass orb. "thinking" spins it while the AI works. */
export function Orb({ size = 40, state = "live" }: { size?: number; state?: "live" | "thinking" | "still" }) {
  const id = `orb${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <span className={`orb ${state}`} style={{ width: size, height: size }} aria-hidden>
      <svg width={size} height={size} viewBox="0 0 64 64">
        <defs>
          <linearGradient id={`${id}a`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#7C5CFF" />
            <stop offset="0.55" stopColor="#FF4FA3" />
            <stop offset="1" stopColor="#FFB020" />
          </linearGradient>
          <radialGradient id={`${id}b`} cx="35%" cy="25%" r="60%">
            <stop offset="0" stopColor="#fff" stopOpacity=".75" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g className="orb-core">
          <circle cx="32" cy="32" r="28" fill={`url(#${id}a)`} />
          <circle cx="32" cy="32" r="28" fill={`url(#${id}b)`} />
          <circle cx="32" cy="32" r="27.25" fill="none" stroke="#fff" strokeOpacity=".45" strokeWidth="1.5" />
          <path transform="translate(40 38) scale(.17)" d={SPARK} fill="#fff" />
        </g>
      </svg>
    </span>
  );
}

export function PageHeader({ title, eyebrow, sub, actions, back }: { title: ReactNode; eyebrow?: string; sub?: ReactNode; actions?: ReactNode; back?: string }) {
  return (
    <header className="topbar">
      <div className="grow">
        {back && <Link to={back} className="xs bold" style={{ textDecoration: "none", display: "inline-block", marginBottom: 6 }}>← Back</Link>}
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        {sub && <span className="page-sub">{sub}</span>}
      </div>
      {actions && <div className="header-actions">{actions}</div>}
    </header>
  );
}

// ---------- Illustrations ----------
// One family: a soft blob ground, rounded shapes, black and white with bright domain colours.
export type IlloName = "bowl" | "sprout" | "report" | "watch" | "moon" | "drop" | "chat" | "couple" | "bell" | "trend" | "basket" | "trophy" | "calendar";

const Ground = () => <ellipse cx="80" cy="104" rx="62" ry="10" fill="var(--surface-3)" />;
const Blob = () => <path d="M30 58c0-26 22-44 50-44s52 14 52 40-18 44-50 44-52-14-52-40Z" fill="var(--surface-2)" />;

const ILLOS: Record<IlloName, ReactNode> = {
  bowl: (<>
    <Blob /><Ground />
    <path d="M40 60h80c0 24-18 40-40 40S40 84 40 60Z" fill="var(--primary)" />
    <path d="M40 60h80" stroke="var(--primary-strong)" strokeWidth="4" strokeLinecap="round" />
    <circle cx="62" cy="56" r="9" fill="var(--accent)" /><circle cx="80" cy="52" r="10" fill="var(--c-fibre)" /><circle cx="98" cy="56" r="8" fill="var(--c-energy)" />
    <path d="M66 36c0-6 6-6 6-12M84 34c0-6 6-6 6-12" stroke="var(--faint)" strokeWidth="3" fill="none" strokeLinecap="round" opacity=".6" />
  </>),
  sprout: (<>
    <Blob /><Ground />
    <path d="M80 100V58" stroke="var(--primary)" strokeWidth="5" strokeLinecap="round" />
    <path d="M80 66C64 66 52 56 50 40c16 0 28 10 30 26Z" fill="var(--c-fibre)" />
    <path d="M80 58c2-18 16-30 34-30-2 18-14 30-34 30Z" fill="var(--primary)" />
    <path d="M58 100h44l-4-14H62Z" fill="var(--accent)" />
    <circle cx="116" cy="30" r="4" fill="var(--accent)" />
  </>),
  report: (<>
    <Blob /><Ground />
    <rect x="50" y="22" width="60" height="78" rx="10" fill="var(--surface)" stroke="var(--border-strong)" strokeWidth="2" />
    <path d="M60 40h30M60 50h40M60 60h22" stroke="var(--faint)" strokeWidth="4" strokeLinecap="round" />
    <path d="M60 86l10-10 8 6 14-16" stroke="var(--primary)" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="112" cy="30" r="12" fill="var(--accent)" /><path d="M107 30l4 4 6-8" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </>),
  watch: (<>
    <Blob /><Ground />
    <rect x="66" y="18" width="28" height="84" rx="10" fill="var(--primary-strong)" opacity=".35" />
    <rect x="54" y="36" width="52" height="52" rx="16" fill="var(--primary)" />
    <rect x="60" y="42" width="40" height="40" rx="11" fill="var(--surface)" />
    <path d="M64 63h8l4-9 6 17 4-8h10" stroke="var(--c-heart)" strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </>),
  moon: (<>
    <Blob /><Ground />
    <path d="M96 32a32 32 0 1 0 18 46A28 28 0 0 1 96 32Z" fill="var(--c-sleep)" />
    <circle cx="112" cy="36" r="3" fill="var(--accent)" /><circle cx="52" cy="36" r="2.5" fill="var(--accent)" /><circle cx="122" cy="58" r="2" fill="var(--accent)" />
  </>),
  drop: (<>
    <Blob /><Ground />
    <path d="M80 22c16 20 28 36 28 52a28 28 0 0 1-56 0c0-16 12-32 28-52Z" fill="var(--c-water)" />
    <path d="M68 76a12 12 0 0 0 12 12" stroke="#fff" strokeOpacity=".7" strokeWidth="4" fill="none" strokeLinecap="round" />
  </>),
  chat: (<>
    <Blob /><Ground />
    <rect x="34" y="30" width="62" height="40" rx="16" fill="var(--surface)" stroke="var(--border-strong)" strokeWidth="2" />
    <path d="M46 46h36M46 56h22" stroke="var(--faint)" strokeWidth="4" strokeLinecap="round" />
    <rect x="70" y="58" width="56" height="34" rx="15" fill="var(--primary)" />
    <circle cx="86" cy="75" r="3.5" fill="var(--primary-ink)" /><circle cx="98" cy="75" r="3.5" fill="var(--primary-ink)" /><circle cx="110" cy="75" r="3.5" fill="var(--primary-ink)" />
    <path d="M124 30l3 7 7 3-7 3-3 7-3-7-7-3 7-3Z" fill="var(--accent)" />
  </>),
  couple: (<>
    <Blob /><Ground />
    <circle cx="64" cy="50" r="13" fill="var(--c-energy)" /><path d="M42 100c0-18 10-30 22-30s22 12 22 30Z" fill="var(--c-energy)" />
    <circle cx="96" cy="50" r="13" fill="var(--primary)" /><path d="M74 100c0-18 10-30 22-30s22 12 22 30Z" fill="var(--primary)" />
    <path d="M80 26c-3-6-12-4-12 2 0 6 12 12 12 12s12-6 12-12c0-6-9-8-12-2Z" fill="var(--accent)" />
  </>),
  bell: (<>
    <Blob /><Ground />
    <path d="M80 26c-16 0-26 12-26 28v18l-8 12h68l-8-12V54c0-16-10-28-26-28Z" fill="var(--accent)" />
    <circle cx="80" cy="92" r="7" fill="var(--primary)" />
    <path d="M114 36c6 6 8 14 6 22M46 36c-6 6-8 14-6 22" stroke="var(--faint)" strokeWidth="3" fill="none" strokeLinecap="round" />
  </>),
  trend: (<>
    <Blob /><Ground />
    <rect x="38" y="28" width="84" height="66" rx="14" fill="var(--surface)" stroke="var(--border-strong)" strokeWidth="2" />
    <path d="M50 76c10-2 14-18 24-18s12 10 22 8 12-20 16-24" stroke="var(--primary)" strokeWidth="4" fill="none" strokeLinecap="round" />
    <circle cx="112" cy="42" r="6" fill="var(--accent)" />
  </>),
  basket: (<>
    <Blob /><Ground />
    <circle cx="66" cy="48" r="12" fill="var(--c-energy)" /><path d="M86 30c10 4 14 14 10 26-10-4-14-14-10-26Z" fill="var(--c-fibre)" /><circle cx="98" cy="54" r="9" fill="var(--accent)" />
    <path d="M42 60h76l-8 38H50Z" fill="var(--primary)" />
    <path d="M58 70v18M80 70v18M102 70v18" stroke="var(--primary-ink)" strokeOpacity=".35" strokeWidth="3" strokeLinecap="round" />
  </>),
  trophy: (<>
    <Blob /><Ground />
    <path d="M56 26h48v18a24 24 0 0 1-48 0Z" fill="var(--accent)" />
    <path d="M56 32H44a12 12 0 0 0 14 16M104 32h12a12 12 0 0 1-14 16" stroke="var(--accent)" strokeWidth="5" fill="none" />
    <rect x="74" y="66" width="12" height="16" fill="var(--accent)" /><rect x="60" y="82" width="40" height="12" rx="4" fill="var(--primary)" />
    <path d="M80 36l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z" fill="#fff" fillOpacity=".8" />
  </>),
  calendar: (<>
    <Blob /><Ground />
    <rect x="42" y="28" width="76" height="68" rx="14" fill="var(--surface)" stroke="var(--border-strong)" strokeWidth="2" />
    <path d="M42 46h76" stroke="var(--border-strong)" strokeWidth="2" /><rect x="42" y="28" width="76" height="18" rx="14" fill="var(--primary)" />
    <circle cx="62" cy="62" r="5" fill="var(--accent)" /><circle cx="80" cy="62" r="5" fill="var(--c-fibre)" /><circle cx="98" cy="62" r="5" fill="var(--surface-3)" />
    <circle cx="62" cy="80" r="5" fill="var(--surface-3)" /><circle cx="80" cy="80" r="5" fill="var(--c-energy)" />
  </>),
};

export function Illustration({ name, size = 132 }: { name: IlloName; size?: number }) {
  return (
    <svg className="illo" width={size} height={size * 0.75} viewBox="0 0 160 120" aria-hidden focusable="false">{ILLOS[name]}</svg>
  );
}

// ---------- Motion helpers ----------
const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Animates a number from its previous value to the new one. */
export function CountUp({ value, digits = 0 }: { value: number; digits?: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (prefersReducedMotion() || !Number.isFinite(value)) {
      from.current = value;
      const t = setTimeout(() => setShown(value), 0);
      return () => clearTimeout(t);
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / 900);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(a + (value - a) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{shown.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: digits })}</>;
}

// ---------- Celebration ----------
interface Celebration { title: string; body?: string; icon?: ReactNode }
const CelebrateCtx = createContext<(c: Celebration) => void>(() => undefined);
export const useCelebrate = () => useContext(CelebrateCtx);

/** Light confetti (leaves and drops) on a canvas, plus a card. Skipped under reduced motion. */
export function CelebrateProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Celebration | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  const celebrate = useCallback((c: Celebration) => {
    setCurrent(c);
    navigator.vibrate?.([12, 40, 18]);
  }, []);

  useEffect(() => {
    if (!current) return;
    const close = setTimeout(() => setCurrent(null), 3200);
    const el = canvas.current;
    if (!el || prefersReducedMotion()) return () => clearTimeout(close);
    const ctx = el.getContext("2d");
    if (!ctx) return () => clearTimeout(close);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    el.width = innerWidth * dpr; el.height = innerHeight * dpr;
    ctx.scale(dpr, dpr);
    const colors = ["#7C5CFF", "#FF4FA3", "#FF5E57", "#FFB020", "#19C98F", "#2F9BFF", "#0A0A0B"];
    const parts = Array.from({ length: 70 }, () => ({
      x: innerWidth / 2 + (Math.random() - 0.5) * 80, y: innerHeight * 0.38,
      vx: (Math.random() - 0.5) * 9, vy: -Math.random() * 11 - 4, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
      s: 5 + Math.random() * 6, c: colors[Math.floor(Math.random() * colors.length)], leaf: Math.random() > 0.5,
    }));
    let raf = 0;
    const t0 = performance.now();
    const draw = (now: number) => {
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (const p of parts) {
        p.vy += 0.32; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
        ctx.globalAlpha = Math.max(0, 1 - (now - t0) / 2600);
        if (p.leaf) { ctx.beginPath(); ctx.ellipse(0, 0, p.s, p.s / 2.2, 0, 0, Math.PI * 2); ctx.fill(); }
        else { ctx.beginPath(); ctx.arc(0, 0, p.s / 2.4, 0, Math.PI * 2); ctx.fill(); }
        ctx.restore();
      }
      if (now - t0 < 2600) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); clearTimeout(close); };
  }, [current]);

  return (
    <CelebrateCtx.Provider value={celebrate}>
      {children}
      {current && (
        <>
          <canvas ref={canvas} className="celebrate" aria-hidden style={{ width: "100vw", height: "100vh" }} />
          <div className="celebrate-card" role="status" onClick={() => setCurrent(null)}>
            <div style={{ display: "grid", placeItems: "center", marginBottom: 8 }}>{current.icon ?? <Illustration name="trophy" size={110} />}</div>
            <div className="display" style={{ fontSize: "1.35rem" }}>{current.title}</div>
            {current.body && <p className="small muted" style={{ marginTop: 6 }}>{current.body}</p>}
          </div>
        </>
      )}
    </CelebrateCtx.Provider>
  );
}
