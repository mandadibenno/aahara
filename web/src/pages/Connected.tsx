import { lazy, Suspense, useState } from "react";
import type { FormEvent } from "react";
import { useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Briefcase, Camera, CircleSlash, Dumbbell, Home as HomeIcon, MapPin, Mic, Pause, Play, Search, Smartphone, Speaker } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { supabase } from "../lib/supabase.ts";
import { useConsents } from "../lib/hooks.ts";
import { relativeTime } from "../lib/format.ts";
import { contextCall, hubOnline, useHub, useHubDevices, usePlaces, useUserContext } from "../lib/connected.ts";
import type { AnswerResult, UserContext } from "../lib/connected.ts";
import { Alert, Button, Card, Loading, Segmented, Switch, useToast } from "../components/ui.tsx";
import { Orb, PageHeader } from "../components/brand.tsx";

const PlacesTab = lazy(() => import("./connected/PlacesTab.tsx").then((m) => ({ default: m.PlacesTab })));
const TimelineTab = lazy(() => import("./connected/TimelineTab.tsx").then((m) => ({ default: m.TimelineTab })));
const HubTab = lazy(() => import("./connected/HubTab.tsx").then((m) => ({ default: m.HubTab })));
const AlexaTab = lazy(() => import("./connected/AlexaTab.tsx").then((m) => ({ default: m.AlexaTab })));
const RulesTab = lazy(() => import("./connected/RulesTab.tsx").then((m) => ({ default: m.RulesTab })));

type Tab = "overview" | "places" | "timeline" | "hub" | "alexa" | "rules";
const TABS: { value: Tab; label: string }[] = [
  { value: "overview", label: "Overview" }, { value: "places", label: "Places" }, { value: "timeline", label: "Timeline" },
  { value: "hub", label: "Cameras" }, { value: "alexa", label: "Alexa" }, { value: "rules", label: "Automations" },
];

export const MODE: Record<UserContext["mode"], { label: string; icon: LucideIcon; color: string }> = {
  home: { label: "Home", icon: HomeIcon, color: "var(--c-fibre)" },
  office: { label: "Office", icon: Briefcase, color: "var(--c-water)" },
  gym: { label: "Gym", icon: Dumbbell, color: "var(--c-move)" },
  away: { label: "Out", icon: MapPin, color: "var(--c-sleep)" },
  none: { label: "No mode yet", icon: CircleSlash, color: "var(--faint)" },
};

export function Connected() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.value === params.get("tab"))?.value ?? "overview") as Tab;
  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Connected" title="Your world" />
      <div className="tabs-scroll"><Segmented label="Section" value={tab} onChange={(v) => setParams(v === "overview" ? {} : { tab: v }, { replace: true })} options={TABS} /></div>
      <Suspense fallback={<Loading />}>
        {tab === "overview" && <Overview go={(t) => setParams({ tab: t }, { replace: true })} />}
        {tab === "places" && <PlacesTab />}
        {tab === "timeline" && <TimelineTab />}
        {tab === "hub" && <HubTab />}
        {tab === "alexa" && <AlexaTab />}
        {tab === "rules" && <RulesTab />}
      </Suspense>
    </div>
  );
}

function Overview({ go }: { go: (t: Tab) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const ctx = useUserContext();
  const places = usePlaces();
  const hub = useHub();
  const devices = useHubDevices(hub.data?.id);
  const consents = useConsents();
  const c = ctx.data;
  const h = hub.data;
  const m = MODE[c?.mode ?? "none"];
  const place = places.data?.find((p) => p.id === c?.place_id);
  const cams = (devices.data ?? []).filter((d) => d.kind === "camera");
  const speakers = (devices.data ?? []).filter((d) => d.kind === "speaker" && d.enabled);
  const everythingPaused = !!c?.location_paused && !!c?.announcements_paused && (!h || (h.recording_paused && h.vision_paused && h.announcements_paused));

  async function setCtx(patch: Partial<UserContext>) {
    const { error } = await supabase.from("user_context").update(patch).eq("user_id", c?.user_id ?? "");
    if (error) return toast("Couldn't save that.");
    void qc.invalidateQueries({ queryKey: ["user_context"] });
  }
  async function setHub(patch: Record<string, unknown>) {
    if (!h) return;
    const { error } = await supabase.from("hubs").update(patch).eq("id", h.id);
    if (error) return toast("Couldn't save that.");
    void qc.invalidateQueries({ queryKey: ["hub"] });
  }
  async function pauseAll(on: boolean) {
    await setCtx({ location_paused: on, announcements_paused: on });
    if (h) await setHub({ recording_paused: on, vision_paused: on, announcements_paused: on });
    toast(on ? "Everything paused." : "Resumed.");
  }

  if (ctx.isLoading) return <Loading />;
  return (
    <div className="stack stack-lg">
      <section className="hero">
        <div className="row nowrap" style={{ gap: "var(--s-4)" }}>
          <span className="tile-icon lg" style={{ ["--c" as string]: "var(--accent)", background: "rgb(255 255 255 / 14%)" }}><m.icon size={24} aria-hidden /></span>
          <div className="grow">
            <span className="eyebrow" style={{ color: "var(--accent)" }}>Current mode</span>
            <div className="display" style={{ fontSize: "1.7rem", lineHeight: 1.1 }}>{m.label}</div>
            <div className="small muted">{place ? `${place.name} · ` : ""}{c?.mode_since ? `since ${relativeTime(c.mode_since)}` : "Set up places to switch automatically"}</div>
          </div>
        </div>
        <div className="row" style={{ marginTop: "var(--s-4)" }}>
          <Button size="sm" variant={everythingPaused ? "accent" : "secondary"} className={everythingPaused ? "" : "on-hero"} onClick={() => pauseAll(!everythingPaused)}>
            {everythingPaused ? <><Play size={16} aria-hidden /> Resume everything</> : <><Pause size={16} aria-hidden /> Pause everything</>}
          </Button>
        </div>
      </section>

      <div className="grid-2 status-grid">
        <StatusTile icon={Smartphone} label="Location" value={c?.location_paused ? "Paused" : consents.data?.location_tracking ? `${places.data?.length ?? 0} places` : "Off"} tone={c?.location_paused || !consents.data?.location_tracking ? "off" : "on"} onClick={() => go("places")} />
        <StatusTile icon={Camera} label="Cameras" value={!h ? "Not set up" : !hubOnline(h) ? "Hub offline" : h.vision_paused ? "Paused" : `${cams.filter((d) => d.enabled && d.compatible).length} active`} tone={!h || !hubOnline(h) || h.vision_paused ? "off" : "on"} onClick={() => go("hub")} />
        <StatusTile icon={Speaker} label="Alexa" value={!h || h.alexa_provider === "none" ? "Not connected" : c?.announcements_paused || h.announcements_paused ? "Muted" : `${speakers.length} speaker${speakers.length === 1 ? "" : "s"}`} tone={!h || h.alexa_provider === "none" || c?.announcements_paused || h.announcements_paused ? "off" : "on"} onClick={() => go("alexa")} />
        <StatusTile icon={Mic} label="Automations" value="Rules & history" tone="neutral" onClick={() => go("rules")} />
      </div>

      <Card title="Privacy switches">
        <div className="stack" style={{ ["--gap" as string]: "var(--s-2)" }}>
          <Switch checked={!c?.location_paused} onChange={(v) => setCtx({ location_paused: !v })} label="Place tracking" description="Arrivals and departures at your saved places" />
          <Switch checked={!c?.announcements_paused} onChange={(v) => setCtx({ announcements_paused: !v })} label="Speak to me on Alexa" />
          <Switch checked={!!c?.office_focus} onChange={(v) => setCtx({ office_focus: v })} label="Fewer notifications at work" />
          {h && <>
            <hr className="divider" />
            <Switch checked={!h.recording_paused} onChange={(v) => setHub({ recording_paused: !v })} label="Camera recording" description="Whole household" />
            <Switch checked={!h.vision_paused} onChange={(v) => setHub({ vision_paused: !v })} label="Camera AI" description="Whole household" />
            <Switch checked={!h.announcements_paused} onChange={(v) => setHub({ announcements_paused: !v })} label="Household announcements" />
          </>}
        </div>
      </Card>

      <AskOjas />
    </div>
  );
}

function StatusTile({ icon: Icon, label, value, tone, onClick }: { icon: LucideIcon; label: string; value: string; tone: "on" | "off" | "neutral"; onClick: () => void }) {
  return (
    <button type="button" className="card pressable status-tile" onClick={onClick} style={{ ["--c" as string]: tone === "on" ? "var(--good)" : tone === "off" ? "var(--faint)" : "var(--primary)" }}>
      <span className="tile-icon"><Icon size={18} aria-hidden /></span>
      <span className="label">{label}</span>
      <span className="value">{value}</span>
    </button>
  );
}

const QUESTIONS = ["What happened today?", "How much time did I spend at the office this week?", "How many times did I visit the gym this week?", "Summarise our weekly wellness activities", "What is my plan for tomorrow?"];

function AskOjas() {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function ask(question: string) {
    if (!question.trim()) return;
    setBusy(true); setError(null);
    try { setResult(await contextCall<AnswerResult>("ask", { question })); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Card>
      <div className="row nowrap" style={{ marginBottom: "var(--s-3)" }}><Orb size={32} state={busy ? "thinking" : "live"} /><h2>Ask about your days</h2></div>
      <form className="row nowrap" onSubmit={(e: FormEvent) => { e.preventDefault(); void ask(q); }}>
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="What happened today?" aria-label="Question" />
        <button className="icon-btn" type="submit" aria-label="Ask" disabled={busy}><Search size={18} aria-hidden /></button>
      </form>
      <div className="ask-chips" style={{ marginTop: "var(--s-3)" }}>
        {QUESTIONS.map((x) => <button key={x} type="button" className="ask-chip" onClick={() => { setQ(x); void ask(x); }}>{x}</button>)}
      </div>
      {error && <div style={{ marginTop: "var(--s-3)" }}><Alert tone="bad">{error}</Alert></div>}
      {result && (
        <div className="stack" style={{ marginTop: "var(--s-4)", ["--gap" as string]: "var(--s-3)" }}>
          <div>
            <span className="eyebrow">Confirmed · {result.range.label}</span>
            <ul className="answer-list">{result.confirmed.map((s) => <li key={s}>{s}</li>)}</ul>
          </div>
          {result.interpretation && (
            <div className="interpretation"><span className="chip ai">AI interpretation</span><p className="small">{result.interpretation}</p></div>
          )}
        </div>
      )}
    </Card>
  );
}
