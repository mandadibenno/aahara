import { Suspense } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { Activity, Bell, CalendarDays, Dumbbell, FileText, HeartHandshake, Home, LayoutGrid, Plus, Radar, Settings, Sprout, TrendingUp, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Logo, Orb } from "./brand.tsx";
import { Loading } from "./ui.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";

interface Item { to: string; label: string; icon?: LucideIcon; orb?: boolean; end?: boolean; primary?: boolean; mobileOnly?: boolean; desktopOnly?: boolean; section?: string }

const ITEMS: Item[] = [
  { to: "/", label: "Today", icon: Home, end: true },
  { to: "/plan", label: "Plan", icon: CalendarDays },
  { to: "/log", label: "Log food", icon: Plus, primary: true },
  { to: "/assistant", label: "Ojas", orb: true },
  { to: "/more", label: "More", icon: LayoutGrid, mobileOnly: true },
  { to: "/wellness", label: "Wellness", icon: Sprout, desktopOnly: true, section: "Live well" },
  { to: "/together", label: "Together", icon: HeartHandshake, desktopOnly: true },
  { to: "/coach", label: "Coach", icon: Dumbbell, desktopOnly: true },
  { to: "/connected", label: "Connected", icon: Radar, desktopOnly: true, section: "Home & devices" },
  { to: "/progress", label: "Progress", icon: TrendingUp, desktopOnly: true, section: "Your health" },
  { to: "/activity", label: "Activity & sleep", icon: Activity, desktopOnly: true },
  { to: "/reports", label: "Reports", icon: FileText, desktopOnly: true },
  { to: "/reminders", label: "Reminders", icon: Bell, desktopOnly: true, section: "Settings" },
  { to: "/household", label: "Partner & sharing", icon: Users, desktopOnly: true },
  { to: "/settings", label: "Settings", icon: Settings, desktopOnly: true },
];

export function Layout() {
  const loc = useLocation();
  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <Link to="/" className="brand" aria-label="Ojas home"><Logo size={30} /></Link>
        {ITEMS.map(({ to, label, icon: Icon, orb, end, primary, mobileOnly, desktopOnly, section }) => (
          <span key={to} style={{ display: "contents" }}>
            {section && <span className="nav-section" aria-hidden>{section}</span>}
            <NavLink to={to} end={end} className={`${primary ? "primary-tab" : ""} ${mobileOnly ? "mobile-only" : ""} ${desktopOnly ? "desktop-only" : ""}`}>
              <span className="icon-wrap">{orb ? <Orb size={26} state="still" /> : Icon ? <Icon size={primary ? 24 : 22} strokeWidth={primary ? 2.4 : 2} aria-hidden /> : null}</span>
              <span>{label}</span>
            </NavLink>
          </span>
        ))}
      </nav>
      <main className="main" id="main">
        <div className="page" key={loc.pathname}>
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
