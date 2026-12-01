import { Link } from "react-router";
import { Activity, Bell, ChevronRight, FileText, Inbox as InboxIcon, MessageCircle, Settings, ShoppingBasket, Users } from "lucide-react";

const LINKS = [
  { to: "/assistant", label: "Assistant", sub: "Ask about food, your reports or your plan", icon: MessageCircle },
  { to: "/activity", label: "Activity & sleep", sub: "Watch data, steps, heart, sleep", icon: Activity },
  { to: "/reports", label: "Medical reports", sub: "Upload and understand reports", icon: FileText },
  { to: "/grocery", label: "Grocery list", sub: "Combined list from your plans", icon: ShoppingBasket },
  { to: "/reminders", label: "Reminders", sub: "Meals, water, walks, medicines", icon: Bell },
  { to: "/household", label: "Partner", sub: "Shared meals and what you share", icon: Users },
  { to: "/inbox", label: "Notifications", sub: "Everything the agent sent you", icon: InboxIcon },
  { to: "/settings", label: "Settings", sub: "Profile, privacy, devices, data", icon: Settings },
];

export function More() {
  return (
    <div className="stack stack-lg">
      <div className="topbar"><h1>More</h1></div>
      <nav className="card list" aria-label="More">
        {LINKS.map(({ to, label, sub, icon: Icon }) => (
          <Link key={to} to={to} className="list-item list-link">
            <Icon size={22} aria-hidden style={{ color: "var(--primary)" }} />
            <span className="grow">
              <span className="title" style={{ display: "block" }}>{label}</span>
              <span className="small muted">{sub}</span>
            </span>
            <ChevronRight size={18} aria-hidden className="muted" />
          </Link>
        ))}
      </nav>
    </div>
  );
}
