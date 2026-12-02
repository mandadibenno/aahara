import { Link } from "react-router";
import { Activity, Bell, ChevronRight, Dumbbell, FileText, HeartHandshake, Inbox as InboxIcon, Radar, Settings, ShoppingBasket, Sprout, TrendingUp, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useProfile } from "../lib/hooks.ts";
import { Orb, PageHeader } from "../components/brand.tsx";
import { initials } from "./Together.tsx";

const FEATURED: { to: string; label: string; sub: string; icon: LucideIcon; color: string }[] = [
  { to: "/wellness", label: "Wellness", sub: "Rituals, garden, breathing, quiz", icon: Sprout, color: "var(--c-fibre)" },
  { to: "/together", label: "Together", sub: "Couple challenges and cheers", icon: HeartHandshake, color: "var(--c-heart)" },
  { to: "/connected", label: "Connected", sub: "Places, cameras, Alexa", icon: Radar, color: "var(--c-water)" },
  { to: "/coach", label: "Coach", sub: "Camera rep counting", icon: Dumbbell, color: "var(--c-move)" },
];

const LINKS: { to: string; label: string; sub: string; icon: LucideIcon; color: string }[] = [
  { to: "/progress", label: "Progress", sub: "Weight trend and targets", icon: TrendingUp, color: "var(--c-fat)" },
  { to: "/activity", label: "Activity & sleep", sub: "Steps, heart, sleep", icon: Activity, color: "var(--c-move)" },
  { to: "/reports", label: "Medical reports", sub: "Upload and understand reports", icon: FileText, color: "var(--info)" },
  { to: "/grocery", label: "Grocery list", sub: "Combined list from your plans", icon: ShoppingBasket, color: "var(--accent)" },
  { to: "/reminders", label: "Reminders", sub: "Meals, water, walks, medicines", icon: Bell, color: "var(--c-water)" },
  { to: "/inbox", label: "Notifications", sub: "Everything Ojas sent you", icon: InboxIcon, color: "var(--c-sleep)" },
  { to: "/household", label: "Partner & sharing", sub: "Link accounts, choose what to share", icon: Users, color: "var(--c-heart)" },
  { to: "/settings", label: "Settings", sub: "Profile, privacy, devices, data", icon: Settings, color: "var(--muted)" },
];

export function More() {
  const { data: profile } = useProfile();
  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Explore" title="More" />
      <Link to="/settings" className="card pressable row nowrap">
        <span className="avatar" style={{ width: 52, height: 52, fontSize: "1.1rem" }}>{initials(profile?.display_name ?? undefined)}</span>
        <span className="grow"><span className="bold" style={{ display: "block", fontSize: "1.05rem" }}>{profile?.display_name || "Your profile"}</span><span className="small muted">Profile, goals and preferences</span></span>
        <ChevronRight size={18} aria-hidden className="faint" />
      </Link>
      <Link to="/assistant" className="card pressable row nowrap">
        <Orb size={44} />
        <span className="grow"><span className="bold" style={{ display: "block" }}>Talk to Ojas</span><span className="small muted">Your AI companion for food, health and habits</span></span>
        <ChevronRight size={18} aria-hidden className="faint" />
      </Link>
      <div className="grid-2">
        {FEATURED.map(({ to, label, sub, icon: Icon, color }) => (
          <Link key={to} to={to} className="card pressable stack" style={{ ["--c" as string]: color, ["--gap" as string]: "8px" }}>
            <span className="tile-icon lg"><Icon size={22} aria-hidden /></span>
            <span className="bold">{label}</span>
            <span className="xs muted">{sub}</span>
          </Link>
        ))}
      </div>
      <nav className="card list" aria-label="More" style={{ padding: "6px 16px" }}>
        {LINKS.map(({ to, label, sub, icon: Icon, color }) => (
          <Link key={to} to={to} className="list-item list-link">
            <span className="tile-icon" style={{ ["--c" as string]: color }}><Icon size={18} aria-hidden /></span>
            <span className="grow">
              <span className="title" style={{ display: "block" }}>{label}</span>
              <span className="small muted">{sub}</span>
            </span>
            <ChevronRight size={18} aria-hidden className="faint" />
          </Link>
        ))}
      </nav>
      <p className="xs faint center">Ojas · vitality, in rhythm</p>
    </div>
  );
}
