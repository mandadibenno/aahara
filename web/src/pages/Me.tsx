// You: profile, the people you care for, connected devices and voice, privacy and settings.
import { Link } from "react-router";
import { Bell, ChevronRight, Database, Download, HeartPulse, LogOut, Mic, Settings, ShieldCheck, Smartphone, Sparkles, UserRound, Users } from "../components/icons.tsx";
import type { LucideIcon } from "../components/icons.tsx";
import { useAuth } from "../auth/AuthProvider.tsx";
import { useProfile, useSyncStatus } from "../lib/hooks.ts";
import { useVoiceLinked } from "../lib/voice.ts";
import { useIsAdmin } from "../lib/aiAdmin.ts";
import { initials, relativeTime } from "../lib/format.ts";
import { supabase } from "../lib/supabase.ts";
import { Button } from "../components/ui.tsx";

interface Row { to: string; label: string; sub?: string; icon: LucideIcon; color: string }

function Group({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <section className="stack" aria-label={title}>
      <h2 className="group-title">{title}</h2>
      <ul className="list-card" role="list">
        {rows.map(({ to, label, sub, icon: Icon, color }) => (
          <li key={to + label}>
            <Link to={to} className="list-row">
              <span className="tile-icon" style={{ ["--c" as string]: color }}><Icon size={18} aria-hidden /></span>
              <span className="grow"><span className="bold" style={{ display: "block" }}>{label}</span>{sub && <span className="small muted">{sub}</span>}</span>
              <ChevronRight size={18} className="faint" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Me() {
  const { session } = useAuth();
  const { data: profile } = useProfile();
  const sync = useSyncStatus();
  const voice = useVoiceLinked();
  const synced = sync.data?.last_sync_at;
  const alexaLinked = (voice.data?.length ?? 0) > 0;
  const admin = useIsAdmin();

  return (
    <div className="stack stack-lg">
      <header className="me-head">
        <span className="avatar lg" aria-hidden>{initials(profile?.display_name)}</span>
        <div className="grow">
          <h1 className="me-name">{profile?.display_name ?? "You"}</h1>
          <span className="small muted">{session?.user.email}</span>
        </div>
      </header>

      <Group title="You and your people" rows={[
        { to: "/me/settings#profile", label: "Profile and goals", sub: "Your details and goals", icon: UserRound, color: "var(--gold)" },
        { to: "/me/health-profile", label: "Health profile", sub: profile?.health_profile_at ? "Focus, conditions, medicines, lifestyle" : "Two minutes: helps Ojas plan for you", icon: HeartPulse, color: "var(--c-heart)" },
        { to: "/me/family", label: "Family and sharing", sub: "Who can see what, always your choice", icon: Users, color: "var(--c-mind)" },
        { to: "/me/reminders", label: "Reminders", sub: "Meals, water, medicines, routines", icon: Bell, color: "var(--accent)" },
      ]} />

      <Group title="Connections" rows={[
        { to: "/me/connections", label: "Devices and apps", sub: synced ? `Health Connect · synced ${relativeTime(synced)}` : "Phone, watch and connected apps; sync history", icon: Smartphone, color: "var(--c-water)" },
        { to: "/me/alexa", label: "Alexa", sub: alexaLinked ? "Linked" : "Ask Ojas on your Echo", icon: Mic, color: "var(--c-sleep)" },
      ]} />

      <Group title="Privacy and data" rows={[
        { to: "/me/settings#privacy", label: "Consent and privacy", sub: "What Ojas may use, and for what", icon: ShieldCheck, color: "var(--good)" },
        { to: "/me/settings#memory", label: "What Ojas remembers", sub: "Preferences learned in conversation", icon: Sparkles, color: "var(--c-mind)" },
        { to: "/me/settings#data", label: "Your data", sub: "Export everything, or delete your account", icon: Download, color: "var(--muted)" },
        { to: "/me/settings", label: "All settings", sub: "Appearance, AI usage and limits", icon: Database, color: "var(--muted)" },
      ]} />

      {admin.data && (
        <Group title="Administration" rows={[
          { to: "/admin/ai", label: "AI administration", sub: "Usage, cost, providers, routing, budgets, benchmark", icon: Settings, color: "var(--gold)" },
        ]} />
      )}

      <Button variant="secondary" onClick={() => supabase.auth.signOut()}><LogOut size={16} aria-hidden /> Sign out</Button>
    </div>
  );
}
