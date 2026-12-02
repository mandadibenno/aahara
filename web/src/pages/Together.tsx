import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChefHat, Footprints, GlassWater, Heart, Send, ShoppingBasket, Utensils } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { addDays } from "@core/time.ts";
import { useUserId } from "../lib/hooks.ts";
import { supabase } from "../lib/supabase.ts";
import { relativeTime } from "../lib/format.ts";
import { CHEERS, COUPLE_TEMPLATES, habitsForDate } from "../lib/wellness.ts";
import { useCheckins, useCheers, useCoupleChallenges, useGamification, usePartner } from "../lib/wellnessData.ts";
import { useToday } from "./Today.tsx";
import { Button, Card, Empty, Loading, Sheet, useToast } from "../components/ui.tsx";
import { PageHeader, useCelebrate } from "../components/brand.tsx";

const KIND_ICON: Record<string, LucideIcon> = { walk_together: Footprints, cook_together: ChefHat, hydration: GlassWater, screen_free_dinner: Utensils, custom: Heart };
const KIND_COLOR: Record<string, string> = Object.fromEntries(COUPLE_TEMPLATES.map((t) => [t.kind, t.color]));

const TOGETHER_IDEAS = [
  { title: "Sunday meal prep", detail: "Wash and chop vegetables for three days, soak dal and make a batch of chutney together." },
  { title: "Market walk", detail: "Walk to the vegetable market with your grocery list. Steps and fresh produce in one trip." },
  { title: "Try a millet recipe", detail: "Pick one millet dish from your plan, ragi dosa or jowar roti, and cook it as a team." },
  { title: "Evening stretch", detail: "Ten minutes of gentle stretching side by side after dinner." },
  { title: "Tea without phones", detail: "A cup of chai together, phones in another room, talking about your week." },
];

export function initials(name: string | undefined): string {
  return (name ?? "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
}

export function Together() {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const celebrate = useCelebrate();
  const game = useGamification();
  const today = useToday();
  const weekStart = addDays(today, -6);
  const { household, me, partner, loading } = usePartner();
  const couple = useCoupleChallenges(household);
  const cheers = useCheers();
  const myChecks = useCheckins(weekStart);
  const theirChecks = useCheckins(weekStart, partner?.member_id);
  const [picker, setPicker] = useState(false);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);

  const challenges = useMemo(() => couple.data?.challenges ?? [], [couple.data]);
  const entries = useMemo(() => couple.data?.entries ?? [], [couple.data]);
  const active = challenges.filter((c) => c.starts_on <= today && c.ends_on >= today);
  const past = challenges.filter((c) => c.ends_on < today).slice(0, 4);
  const inbox = (cheers.data ?? []).filter((c) => c.to_user === uid);
  const unread = inbox.filter((c) => !c.read_at);
  const sharedHabits = habitsForDate(today);
  const partnerSharesSummary = partner?.shared_with_me.includes("summary") ?? false;

  // Mark cheers as read once seen.
  useEffect(() => {
    if (!unread.length) return;
    const ids = unread.map((c) => c.id);
    const t = setTimeout(() => {
      void supabase.from("encouragements").update({ read_at: new Date().toISOString() }).in("id", ids).then(() => qc.invalidateQueries({ queryKey: ["cheers"] }));
    }, 1500);
    return () => clearTimeout(t);
  }, [unread, qc]);

  // Live: a cheer or challenge entry from your partner appears without refreshing.
  useEffect(() => {
    if (!uid) return;
    const ch = supabase.channel(`together-${uid}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "encouragements", filter: `to_user=eq.${uid}` }, () => void qc.invalidateQueries({ queryKey: ["cheers"] }))
      .on("postgres_changes", { event: "*", schema: "public", table: "couple_challenge_entries" }, () => void qc.invalidateQueries({ queryKey: ["couple_challenges"] }))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [uid, qc]);

  if (loading) return <Loading />;
  if (!partner || !household) {
    return (
      <div className="stack stack-lg">
        <PageHeader eyebrow="Together" title="Better, together" />
        <Card>
          <Empty illo="couple" title="Invite your partner" action={<Link to="/household" className="btn primary">Link your accounts</Link>}>
            Share challenges, send encouragement and plan meals as a team. You each choose exactly what the other can see.
          </Empty>
        </Card>
      </div>
    );
  }

  async function start(t: { kind: string; title: string; target: number; days: number }) {
    setBusy(true);
    const { error } = await supabase.from("couple_challenges").insert({
      household_id: household, kind: t.kind, title: t.title, target: t.target, starts_on: today, ends_on: addDays(today, t.days - 1), created_by: uid,
    });
    setBusy(false);
    if (error) return toast("Couldn't start the challenge.");
    setPicker(false);
    setCustom("");
    void qc.invalidateQueries({ queryKey: ["couple_challenges"] });
    toast(`"${t.title}" started for this week.`);
  }

  async function logToday(challengeId: string, title: string, target: number) {
    const mine = entries.find((e) => e.challenge_id === challengeId && e.user_id === uid && e.entry_date === today);
    if (mine) {
      await supabase.from("couple_challenge_entries").delete().eq("id", mine.id);
    } else {
      const { error } = await supabase.from("couple_challenge_entries").insert({ challenge_id: challengeId, user_id: uid, entry_date: today });
      if (error) return toast("Couldn't save that.");
      const days = new Set(entries.filter((e) => e.challenge_id === challengeId).map((e) => e.entry_date));
      days.add(today);
      if (game && days.size === target) celebrate({ title: "Challenge complete!", body: `${title}: you did it together.`, icon: <Heart size={64} color="var(--c-heart)" fill="var(--c-heart)" /> });
    }
    void qc.invalidateQueries({ queryKey: ["couple_challenges"] });
  }

  async function sendCheer(emoji: string, message: string) {
    if (!partner) return;
    const { error } = await supabase.from("encouragements").insert({ household_id: household, from_user: uid, to_user: partner.member_id, emoji, message });
    if (error) return toast("Couldn't send that.");
    navigator.vibrate?.(12);
    toast(`Sent to ${partner.display_name.split(" ")[0]} ${emoji}`);
    void qc.invalidateQueries({ queryKey: ["cheers"] });
  }

  const partnerName = partner.display_name.split(" ")[0];
  const myWeek = new Set((myChecks.data ?? []).map((c) => c.checkin_date)).size;
  const theirWeek = new Set((theirChecks.data ?? []).map((c) => c.checkin_date)).size;
  const together = entries.filter((e) => e.entry_date >= weekStart).length;

  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Together" title={`You & ${partnerName}`} sub="A shared space for encouragement, not comparison."
        actions={<span className="avatar-pair"><span className="avatar" style={{ ["--c" as string]: "var(--c-energy)" }}>{initials(me?.display_name)}</span><span className="avatar">{initials(partner.display_name)}</span></span>} />

      {inbox.slice(0, 2).map((c) => (
        <div key={c.id} className="cheer">
          <span className="emoji" aria-hidden>{c.emoji ?? "💚"}</span>
          <div className="grow"><div className="bold">{c.message}</div><div className="xs muted">From {partnerName} · {relativeTime(c.created_at)}</div></div>
        </div>
      ))}

      <Card className="hero stack">
        <span className="eyebrow" style={{ color: "var(--accent)" }}>This week</span>
        <div className="grid-3" style={{ textAlign: "center" }}>
          <div><div className="ring-big">{myWeek}</div><div className="xs muted">your active days</div></div>
          <div><div className="ring-big">{together}</div><div className="xs muted">shared moments</div></div>
          <div><div className="ring-big">{partnerSharesSummary ? theirWeek : "–"}</div><div className="xs muted">{partnerName}'s active days</div></div>
        </div>
        {!partnerSharesSummary && <p className="xs muted center">{partnerName} hasn't shared their daily summary, so their habits stay private.</p>}
      </Card>

      <section className="stack">
        <div className="row between"><h2>Couple challenges</h2><Button size="sm" variant="secondary" onClick={() => setPicker(true)}>New</Button></div>
        {active.length === 0 && (
          <Card className="soft"><Empty illo="sprout" title="Pick a gentle goal for the week" action={<Button onClick={() => setPicker(true)}>Choose a challenge</Button>}>Walk together, cook together, or have screen-free dinners.</Empty></Card>
        )}
        {active.map((c) => {
          const Icon = KIND_ICON[c.kind] ?? Heart;
          const cEntries = entries.filter((e) => e.challenge_id === c.id);
          const days = new Set(cEntries.map((e) => e.entry_date));
          const pct = Math.min(1, days.size / c.target);
          const mineToday = cEntries.some((e) => e.user_id === uid && e.entry_date === today);
          const theirsToday = cEntries.some((e) => e.user_id === partner.member_id && e.entry_date === today);
          const range = Array.from({ length: Math.min(7, Math.round((Date.parse(c.ends_on) - Date.parse(c.starts_on)) / 864e5) + 1) }, (_, i) => addDays(c.starts_on, i));
          return (
            <Card key={c.id} className="stack" >
              <div className="row nowrap" style={{ ["--c" as string]: KIND_COLOR[c.kind] ?? "var(--c-heart)" }}>
                <span className="tile-icon lg"><Icon size={22} aria-hidden /></span>
                <div className="grow"><div className="bold">{c.title}</div><div className="small muted">{days.size} of {c.target} days · ends {c.ends_on === today ? "today" : new Date(`${c.ends_on}T12:00:00`).toLocaleDateString("en-IN", { weekday: "long" })}</div></div>
              </div>
              <div className="meter" style={{ ["--c" as string]: KIND_COLOR[c.kind] ?? "var(--c-heart)" }}><span style={{ width: `${pct * 100}%` }} /></div>
              <div className="week-dots" style={{ ["--c" as string]: KIND_COLOR[c.kind] ?? "var(--c-heart)" }}>
                {range.map((d) => <span key={d} className={`${days.has(d) ? "on" : ""} ${d === today ? "today" : ""}`}>{"SMTWTFS"[new Date(`${d}T12:00:00`).getDay()]}</span>)}
              </div>
              <div className="row between">
                <span className="xs muted">{theirsToday ? `${partnerName} checked in today` : `Waiting for ${partnerName} today`}</span>
                <Button size="sm" variant={mineToday ? "secondary" : "primary"} onClick={() => logToday(c.id, c.title, c.target)}><Check size={16} aria-hidden /> {mineToday ? "Done today" : "We did it today"}</Button>
              </div>
            </Card>
          );
        })}
      </section>

      <section className="stack">
        <h2>Send some love</h2>
        <div className="ask-chips">
          {CHEERS.map((c) => (
            <button key={c.message} type="button" className="ask-chip" onClick={() => sendCheer(c.emoji, c.message)}>{c.emoji} {c.message}</button>
          ))}
        </div>
        <form className="row nowrap" onSubmit={(e) => { e.preventDefault(); if (custom.trim()) { void sendCheer("💌", custom.trim().slice(0, 140)); setCustom(""); } }}>
          <input className="input" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={`Write to ${partnerName}…`} maxLength={140} aria-label={`Message to ${partnerName}`} />
          <button className="icon-btn" type="submit" aria-label="Send" disabled={!custom.trim()}><Send size={18} aria-hidden /></button>
        </form>
      </section>

      <section className="stack">
        <h2>Today's habits, side by side</h2>
        <Card className="soft small">
          You both get the same three today: <strong>{sharedHabits.map((h) => h.title.toLowerCase()).join(", ")}</strong>. Doing them together makes them stick. <Link to="/wellness">Open rituals</Link>
        </Card>
      </section>

      <section className="stack">
        <h2>Ideas for the two of you</h2>
        <div className="scroll-x">
          {TOGETHER_IDEAS.map((idea) => (
            <Card key={idea.title} className="stack" as="article">
              <div style={{ width: 230 }}>
                <div className="bold">{idea.title}</div>
                <p className="small muted" style={{ marginTop: 6 }}>{idea.detail}</p>
              </div>
            </Card>
          ))}
        </div>
        <div className="grid-2">
          <Link to="/plan" className="card pressable row nowrap" style={{ ["--c" as string]: "var(--accent)" }}><span className="tile-icon"><Utensils size={18} aria-hidden /></span><span className="bold small">Shared meal plan</span></Link>
          <Link to="/grocery" className="card pressable row nowrap" style={{ ["--c" as string]: "var(--c-fibre)" }}><span className="tile-icon"><ShoppingBasket size={18} aria-hidden /></span><span className="bold small">Grocery list</span></Link>
        </div>
      </section>

      {past.length > 0 && (
        <section className="stack">
          <h2>Past challenges</h2>
          <Card className="list">
            {past.map((c) => {
              const days = new Set(entries.filter((e) => e.challenge_id === c.id).map((e) => e.entry_date)).size;
              return (
                <div key={c.id} className="list-item small">
                  <span className="grow bold">{c.title}</span>
                  <span className={`chip ${days >= c.target ? "good" : ""}`}>{days >= c.target ? "Completed" : `${days} of ${c.target}`}</span>
                </div>
              );
            })}
          </Card>
        </section>
      )}

      <p className="xs muted center">Privacy and sharing: <Link to="/household">choose what {partnerName} can see</Link>. No weight or calorie comparisons, ever.</p>

      <Sheet open={picker} onClose={() => setPicker(false)} title="New couple challenge">
        <div className="stack">
          {COUPLE_TEMPLATES.map((t) => {
            const Icon = KIND_ICON[t.kind];
            return (
              <button key={t.kind} type="button" className="challenge" style={{ ["--c" as string]: t.color, cursor: "pointer", textAlign: "left" }} disabled={busy} onClick={() => start(t)}>
                <span className="tile-icon lg"><Icon size={22} aria-hidden /></span>
                <span className="grow"><span className="bold" style={{ display: "block" }}>{t.title}</span><span className="small muted">{t.detail} {t.target} days this week.</span></span>
              </button>
            );
          })}
        </div>
      </Sheet>
    </div>
  );
}
