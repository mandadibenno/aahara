import { NavLink, Outlet } from "react-router";
import { Activity, Bell, CalendarDays, FileText, Home, Menu, MessageCircle, Plus, Settings, TrendingUp, Users } from "lucide-react";

const ITEMS = [
  { to: "/", label: "Today", icon: Home, end: true },
  { to: "/plan", label: "Plan", icon: CalendarDays },
  { to: "/log", label: "Log", icon: Plus, primary: true },
  { to: "/progress", label: "Progress", icon: TrendingUp },
  { to: "/more", label: "More", icon: Menu, mobileOnly: true },
  { to: "/activity", label: "Activity", icon: Activity, desktopOnly: true },
  { to: "/reports", label: "Reports", icon: FileText, desktopOnly: true },
  { to: "/assistant", label: "Assistant", icon: MessageCircle, desktopOnly: true },
  { to: "/reminders", label: "Reminders", icon: Bell, desktopOnly: true },
  { to: "/household", label: "Partner", icon: Users, desktopOnly: true },
  { to: "/settings", label: "Settings", icon: Settings, desktopOnly: true },
];

export function Layout() {
  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <span className="brand">Aahara</span>
        {ITEMS.map(({ to, label, icon: Icon, end, primary, mobileOnly, desktopOnly }) => (
          <NavLink key={to} to={to} end={end} className={`${primary ? "primary-tab" : ""} ${mobileOnly ? "mobile-only" : ""} ${desktopOnly ? "desktop-only" : ""}`}>
            <span className="icon-wrap"><Icon size={primary ? 24 : 21} aria-hidden /></span>
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
      <main className="main" id="main">
        <Outlet />
      </main>
    </div>
  );
}
