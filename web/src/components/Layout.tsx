import { Suspense, useRef } from "react";
import { useScrollFade } from "../lib/scrollFade.ts";
import type { CSSProperties } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { AndroidUpdateBanner } from "./AndroidApp.tsx";
import { Bell, Footprints, HeartPulse, Home, Salad, Settings, UserRound, Users } from "./icons.tsx";
import type { LucideIcon } from "./icons.tsx";
import { Logo, Orb } from "./brand.tsx";
import { Loading } from "./ui.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { useNotifications, useProfile } from "../lib/hooks.ts";
import { initials } from "../lib/format.ts";

/** The five places everything lives. Order is the mobile tab bar, Ojas in the middle. */
interface Item { to: string; label: string; icon?: LucideIcon; orb?: boolean; end?: boolean; color?: string }
const ITEMS: Item[] = [
  { to: "/", label: "Today", icon: Home, end: true, color: "var(--gold)" },
  { to: "/food", label: "Food", icon: Salad, color: "var(--lime)" },
  { to: "/ask", label: "Ojas", orb: true },
  { to: "/move", label: "Move", icon: Footprints, color: "var(--cyan)" },
  { to: "/health", label: "Health", icon: HeartPulse, color: "var(--red)" },
];

/** Desktop-only shortcuts under the main sections. */
const ME_ITEMS: Item[] = [
  { to: "/me/family", label: "Family & sharing", icon: Users, color: "var(--pink)" },
  { to: "/me/reminders", label: "Reminders", icon: Bell, color: "var(--orange)" },
  { to: "/me", label: "Profile & devices", icon: UserRound, end: true },
  { to: "/me/settings", label: "Settings", icon: Settings },
];

/** Tabs inside a section, shown at the top of each of its screens. */
const SECTIONS: { prefix: string; label: string; tabs: { to: string; label: string; end?: boolean }[] }[] = [
  { prefix: "/food", label: "Food", tabs: [{ to: "/food", label: "Plan", end: true }, { to: "/food/log", label: "Log" }, { to: "/food/recipes", label: "Recipes" }, { to: "/food/grocery", label: "Grocery" }, { to: "/food/kitchen", label: "Kitchen" }] },
  { prefix: "/move", label: "Move", tabs: [{ to: "/move", label: "Activity & sleep", end: true }, { to: "/move/workouts", label: "Workouts" }, { to: "/move/coach", label: "Coach" }, { to: "/move/mind", label: "Mind & habits" }] },
  { prefix: "/health", label: "Health", tabs: [{ to: "/health", label: "Overview", end: true }, { to: "/health/logs", label: "Logs" }, { to: "/health/records", label: "Records" }, { to: "/health/weight", label: "Weight" }] },
];

function SectionTabs({ path }: { path: string }) {
  const s = SECTIONS.find((x) => path === x.prefix || path.startsWith(`${x.prefix}/`));
  // Day pages of the plan (/food/plan/2026-12-04) belong to the Plan tab.
  const planDay = path.startsWith("/food/plan/");
  const ref = useRef<HTMLElement>(null);
  useScrollFade(ref, "a.active", path);
  if (!s) return null;
  return (
    <nav ref={ref} className="section-tabs" aria-label={`${s.label} sections`}>
      {s.tabs.map((t) => (
        <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => (isActive || (planDay && t.to === "/food") ? "active" : "")}>{t.label}</NavLink>
      ))}
    </nav>
  );
}

function MeButton({ onMe }: { onMe: boolean }) {
  const { data: profile } = useProfile();
  const notes = useNotifications();
  const unread = (notes.data ?? []).filter((n) => !n.read_at && n.status !== "skipped").length;
  return (
    <div className="top-actions mobile-only">
      <Link to="/inbox" className="icon-btn" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
        <Bell size={20} aria-hidden />{unread > 0 && <span className="dot" aria-hidden />}
      </Link>
      {!onMe && <Link to="/me" className="avatar sm" aria-label="Profile and settings">{initials(profile?.display_name)}</Link>}
    </div>
  );
}

export function Layout() {
  const loc = useLocation();
  const { data: profile } = useProfile();
  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <Link to="/" className="brand" aria-label="Ojas home"><Logo size={30} /></Link>
        {ITEMS.map(({ to, label, icon: Icon, orb, end, color }) => (
          <NavLink key={to} to={to} end={end} className={orb ? "orb-tab" : ""} style={color ? ({ "--c": color } as CSSProperties) : undefined}>
            <span className="icon-wrap">{orb ? <Orb size={orb ? 30 : 26} state="still" /> : Icon ? <Icon size={22} strokeWidth={1.9} aria-hidden /> : null}</span>
            <span>{orb ? "Ask Ojas" : label}</span>
          </NavLink>
        ))}
        <span className="nav-section" aria-hidden>You</span>
        {ME_ITEMS.map(({ to, label, icon: Icon, end, color }) => (
          <NavLink key={to} to={to} end={end} className="desktop-only" style={color ? ({ "--c": color } as CSSProperties) : undefined}>
            <span className="icon-wrap">{Icon && <Icon size={20} strokeWidth={1.9} aria-hidden />}</span>
            <span>{label}</span>
          </NavLink>
        ))}
        <Link to="/me" className="nav-me desktop-only">
          <span className="avatar sm" aria-hidden>{initials(profile?.display_name)}</span>
          <span className="grow"><span className="bold">{profile?.display_name ?? "You"}</span><span className="xs muted" style={{ display: "block" }}>Profile, devices, Alexa</span></span>
        </Link>
      </nav>
      <main className="main" id="main">
        <MeButton onMe={loc.pathname === "/me" || loc.pathname.startsWith("/me/")} />
        <SectionTabs path={loc.pathname} />
        <div className="page" key={loc.pathname}>
          <AndroidUpdateBanner />
          <ErrorBoundary resetKey={loc.pathname}>
            <Suspense fallback={<Loading />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </div>
      </main>
    </div>
  );
}
