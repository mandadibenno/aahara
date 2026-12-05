// Small, accessible UI kit built on the tokens in styles.css.
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, OctagonAlert } from "./icons.tsx";
import { PROVENANCE } from "../lib/format.ts";
import { useScrollFade } from "../lib/scrollFade.ts";
import type { Provenance } from "../lib/types.ts";
import { Illustration } from "./brand.tsx";
import type { IlloName } from "./brand.tsx";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "accent";

export function Button({ variant = "primary", block, size, loading, children, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant; block?: boolean; size?: "sm"; loading?: boolean;
}) {
  return (
    <button {...rest} className={`btn ${variant} ${block ? "block" : ""} ${size ?? ""} ${className}`} disabled={rest.disabled || loading} aria-busy={loading || undefined}>
      {loading ? <span className="spinner" aria-hidden /> : null}
      {children}
    </button>
  );
}

export function Card({ children, className = "", title, action, as: Tag = "section", style }: { children: ReactNode; className?: string; title?: ReactNode; action?: ReactNode; as?: "section" | "div" | "article"; style?: CSSProperties }) {
  return (
    <Tag className={`card ${className}`} style={style}>
      {(title || action) && (
        <div className="card-head">
          {typeof title === "string" ? <h2>{title}</h2> : title}
          {action}
        </div>
      )}
      {children}
    </Tag>
  );
}

export function Field({ label, hint, error, children, id }: { label: ReactNode; hint?: ReactNode; error?: string | null; children: (id: string) => ReactNode; id?: string }) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <div className="field">
      <label htmlFor={fid}>{label}</label>
      {children(fid)}
      {hint && <span className="hint">{hint}</span>}
      {error && <span className="error" role="alert">{error}</span>}
    </div>
  );
}

/**
 * A toggle. The whole row is the touch target. When onChange returns a promise (a save), the switch
 * shows the new position at once, ignores further taps until the save settles, and returns to the
 * saved value afterwards: if the save failed, it goes back by itself (the handler shows the error).
 */
export function Switch({ checked, onChange, label, description, disabled, busy }: { checked: boolean; onChange: (v: boolean) => void | Promise<unknown>; label: ReactNode; description?: ReactNode; disabled?: boolean; busy?: boolean }) {
  const id = useId();
  const [pending, setPending] = useState<boolean | null>(null);
  const [settling, setSettling] = useState(false);
  const shown = pending ?? checked;
  // Saved: hold the new position until the refreshed value arrives (no flicker back), at most 4 s.
  if (settling && pending !== null && checked === pending) {
    setSettling(false);
    setPending(null);
  }
  useEffect(() => {
    if (!settling) return;
    const t = window.setTimeout(() => { setSettling(false); setPending(null); }, 4000);
    return () => window.clearTimeout(t);
  }, [settling]);
  async function change(v: boolean) {
    if (pending !== null) return;
    const result = onChange(v);
    if (!result || typeof (result as Promise<unknown>).then !== "function") return;
    setPending(v);
    try {
      await result;
      setSettling(true);
    } catch {
      // The handler reports the error; the switch falls back to the saved value.
      setPending(null);
    }
  }
  return (
    <label htmlFor={id} className="row between nowrap switch-row" style={{ minHeight: 48 }}>
      <span className="grow">
        <span className="bold">{label}</span>
        {description && <span className="muted small" style={{ display: "block" }}>{description}</span>}
      </span>
      <span className="switch">
        <input id={id} type="checkbox" role="switch" checked={shown} disabled={disabled} aria-busy={busy || pending !== null || undefined}
          onChange={(e) => void change(e.target.checked)} />
      </span>
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollFade(ref, '[aria-pressed="true"]', value);
  return (
    <div ref={ref} className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Chip({ children, tone }: { children: ReactNode; tone?: string }) {
  return <span className={`chip ${tone ?? ""}`}>{children}</span>;
}

export function ProvenanceChip({ value }: { value: Provenance | string }) {
  const p = PROVENANCE[value as Provenance];
  if (!p) return null;
  return <span className={`chip ${p.cls}`} title={p.help}>{p.label}</span>;
}

const ALERT_ICON = { info: Info, good: CheckCircle2, warn: AlertTriangle, bad: OctagonAlert };
export function Alert({ tone = "info", children, title }: { tone?: "info" | "good" | "warn" | "bad"; children?: ReactNode; title?: ReactNode }) {
  const Icon = ALERT_ICON[tone];
  return (
    <div className={`alert ${tone === "info" ? "" : tone}`} role={tone === "bad" ? "alert" : "status"}>
      <Icon size={18} aria-hidden />
      <div className="stack" style={{ ["--gap" as string]: "4px" }}>
        {title && <strong>{title}</strong>}
        {children && <div className="small">{children}</div>}
      </div>
    </div>
  );
}

export function Empty({ icon, illo, title, children, action }: { icon?: ReactNode; illo?: IlloName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {illo ? <Illustration name={illo} /> : icon}
      <strong>{title}</strong>
      {children && <div className="small">{children}</div>}
      {action}
    </div>
  );
}

export function Skeleton({ height = 18, width = "100%" }: { height?: number; width?: number | string }) {
  return <div className="skeleton" style={{ height, width }} aria-hidden />;
}

export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div className="stack stack-lg" aria-busy="true" aria-label={label}>
      <Skeleton height={14} width="30%" />
      <Skeleton height={34} width="65%" />
      <Skeleton height={180} />
      <div className="grid-2"><Skeleton height={96} /><Skeleton height={96} /></div>
      <Skeleton height={72} />
    </div>
  );
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="sheet" aria-label={title} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="sheet-handle" aria-hidden />
      <div className="sheet-body stack">
        <div className="row between nowrap">
          <h2>{title}</h2>
          <button className="btn ghost sm" type="button" onClick={onClose}>Close</button>
        </div>
        {open && children}
      </div>
    </dialog>
  );
}

export function Ring({ value, max, size = 132, stroke = 12, children, label, color }: { value: number; max: number; size?: number; stroke?: number; children?: ReactNode; label: string; color?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = max > 0 ? Math.min(1, value / max) : 0;
  const gid = `rg${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <div className="ring-wrap" style={{ width: size, height: size, ...(color ? { ["--c" as string]: color } : {}) }} role="img" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: "rotate(-90deg)" }}>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" className="ring-stop-a" />
            <stop offset="1" className="ring-stop-b" />
          </linearGradient>
        </defs>
        <circle className="ring-track" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} />
        <circle className={`ring-value ${value > max * 1.05 ? "over" : ""}`} cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke}
          stroke={`url(#${gid})`} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct)} />
      </svg>
      <div className="ring-label">{children}</div>
    </div>
  );
}

export function Meter({ value, max, label, unit = "g", color }: { value: number; max: number; label: string; unit?: string; color?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="stack" style={{ ["--gap" as string]: "6px", ...(color ? { ["--c" as string]: color } : {}) }}>
      <div className="row between small">
        <span className="bold">{label}</span>
        <span className="tnum muted">{Math.round(value)} / {Math.round(max)} {unit}</span>
      </div>
      <div className={`meter ${value > max * 1.1 && label !== "Protein" && label !== "Fibre" ? "over" : ""}`} role="progressbar" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={Math.round(max)}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function Stat({ label, value, sub, chip, icon, color }: { label: string; value: ReactNode; sub?: ReactNode; chip?: ReactNode; icon?: ReactNode; color?: string }) {
  return (
    <div className="stat" style={color ? { ["--c" as string]: color } : undefined}>
      {icon && <span className="tile-icon" style={{ width: 30, height: 30, borderRadius: 10, marginBottom: 6 }}>{icon}</span>}
      <span className="label">{label}</span>
      <span className="value">{value}</span>
      {sub && <span className="xs muted">{sub}</span>}
      {chip}
    </div>
  );
}

// ---------- Toasts ----------
interface Toast { id: number; text: string; action?: { label: string; run: () => void } }
const ToastCtx = createContext<(text: string, action?: Toast["action"]) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, action?: Toast["action"]) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 6000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div className="toast" key={t.id}>
            <span className="grow">{t.text}</span>
            {t.action && (
              <button className="btn sm" type="button" onClick={() => { t.action?.run(); setToasts((x) => x.filter((y) => y.id !== t.id)); }}>{t.action.label}</button>
            )}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);
