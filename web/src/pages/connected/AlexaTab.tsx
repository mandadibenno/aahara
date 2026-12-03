import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link2, Send, Speaker } from "lucide-react";
import { supabase } from "../../lib/supabase.ts";
import { useConsents } from "../../lib/hooks.ts";
import { relativeTime } from "../../lib/format.ts";
import { contextCall, hubOnline, useAnnouncements, useHub, useHubDevices, useUserContext, useVoiceLinked } from "../../lib/connected.ts";
import type { Hub } from "../../lib/connected.ts";
import { Alert, Button, Card, Chip, Empty, Segmented, Switch, useToast } from "../../components/ui.tsx";

const STATUS_TONE: Record<string, string> = { sent: "good", failed: "bad", skipped: "", expired: "warn", queued: "you", sending: "you" };

export function AlexaTab() {
  const hub = useHub();
  const ctx = useUserContext();
  return (
    <div className="stack stack-lg">
      {hub.data ? <Speaking hub={hub.data} /> : <Alert tone="info" title="Proactive announcements need the home hub">Set up the hub in Cameras first; it speaks through your Echo devices.</Alert>}
      <Card title="Your voice settings">
        <div className="stack">
          <div>
            <span className="label small bold" style={{ display: "block", marginBottom: "var(--s-2)" }}>Language</span>
            <Segmented label="Language" value={ctx.data?.voice_language ?? "en"} onChange={async (voice_language) => { await supabase.from("user_context").update({ voice_language }).eq("user_id", ctx.data?.user_id ?? ""); }} options={[{ value: "en", label: "English" }, { value: "hi", label: "हिन्दी" }]} />
            <p className="xs muted" style={{ marginTop: "var(--s-2)" }}>Alexa has no Telugu voice yet. Hindi needs the Echo's language set to Hindi.</p>
          </div>
        </div>
      </Card>
      <VoiceSkill />
    </div>
  );
}

function Speaking({ hub }: { hub: Hub }) {
  const qc = useQueryClient();
  const toast = useToast();
  const devices = useHubDevices(hub.id);
  const history = useAnnouncements(hub.id);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const speakers = (devices.data ?? []).filter((d) => d.kind === "speaker");
  const cloud = hub.alexa_provider === "voicemonkey_cloud";
  const [finding, setFinding] = useState(false);

  async function findEchos() {
    setFinding(true);
    try {
      const r = await contextCall<{ found: number; error?: string }>("cloud_speakers", {});
      toast(r.error ?? (r.found ? `Found ${r.found} Echo${r.found === 1 ? "" : "s"}. Switch on the ones that should speak.` : "No Echo found on your Voice Monkey account."));
      void qc.invalidateQueries({ queryKey: ["hub_devices"] });
    } catch (e) { toast((e as Error).message); } finally { setFinding(false); }
  }

  async function provider(alexa_provider: Hub["alexa_provider"]) {
    await supabase.from("hubs").update({ alexa_provider }).eq("id", hub.id);
    void qc.invalidateQueries({ queryKey: ["hub"] });
  }
  async function test() {
    setBusy(true);
    try {
      const r = await contextCall<{ hub_online?: boolean; cloud?: boolean; status?: string; reason?: string }>("test_announcement", text.trim() ? { text } : {});
      toast(r.cloud ? (r.status === "sent" ? "Sent. Listen for your Echo." : `Not spoken: ${r.reason ?? "please try again"}`) : r.hub_online ? "Sent to the hub. Listen for your Echo." : "Queued, but the hub looks offline.");
      setText("");
      setTimeout(() => void qc.invalidateQueries({ queryKey: ["announcements"] }), 12_000);
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <>
      <Card title="How Alexa speaks">
        <div className="stack">
          <Segmented label="Voice route" value={hub.alexa_provider} onChange={provider} options={[{ value: "none", label: "Off" }, { value: "voicemonkey_cloud", label: "Voice Monkey (no laptop)" }, { value: "voicemonkey", label: "Voice Monkey via hub" }, { value: "alexa_media", label: "Home Assistant" }]} />
          <p className="xs muted">Amazon's official tools can't start speaking on their own, so Ojas uses Voice Monkey. "No laptop" sends messages from Ojas's server straight to Voice Monkey, so nothing needs to run at home. Health details are never spoken.</p>
        </div>
      </Card>

      {hub.alexa_provider !== "none" && (
        <Card title="Echo devices">
          {speakers.length === 0 ? (
            cloud ? <Empty illo="chat" title="No Echo added yet">Tap "Find my Echo devices" to load the Echos on your Voice Monkey account.</Empty> :
            <Empty illo="chat" title={hubOnline(hub) ? "No Echo found yet" : "Hub offline"}>{hub.alexa_provider === "voicemonkey" ? "Add your Voice Monkey token and devices to the hub's .env." : "Sign in to Amazon in Home Assistant's Alexa Media Player, and add a Home Assistant token to the hub's .env."}</Empty>
          ) : (
            <div className="stack" style={{ ["--gap" as string]: "var(--s-2)" }}>
              {speakers.map((s) => (
                <Switch key={s.id} checked={s.enabled} label={s.name} description={s.status === "online" ? "Available" : "Unavailable"}
                  onChange={async (enabled) => { await supabase.from("hub_devices").update({ enabled }).eq("id", s.id); void qc.invalidateQueries({ queryKey: ["hub_devices"] }); }} />
              ))}
            </div>
          )}
          {cloud && <div style={{ marginTop: "var(--s-3)" }}><Button variant="secondary" loading={finding} onClick={() => void findEchos()}>Find my Echo devices</Button></div>}
          {speakers.some((s) => s.enabled) && (
            <form className="row nowrap" style={{ marginTop: "var(--s-4)" }} onSubmit={(e) => { e.preventDefault(); void test(); }}>
              <input className="input" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} placeholder="Test message (optional)" aria-label="Test message" />
              <Button type="submit" loading={busy} aria-label="Send test"><Send size={18} aria-hidden /></Button>
            </form>
          )}
        </Card>
      )}

      {hub.alexa_provider !== "none" && <DailyUpdates hub={hub} />}

      <Card title="Announcement history">
        {history.data?.length ? (
          <div className="list">
            {history.data.map((a) => (
              <div key={a.id} className="list-item" style={{ alignItems: "flex-start" }}>
                <span className="tile-icon" style={{ ["--c" as string]: "var(--c-sleep)" }}><Speaker size={16} aria-hidden /></span>
                <div className="grow">
                  <div className="small">{a.text}</div>
                  <div className="xs muted">{a.source} · {relativeTime(a.created_at)}{a.reason ? ` · ${a.reason}` : ""}</div>
                </div>
                <Chip tone={STATUS_TONE[a.status]}>{a.status}</Chip>
              </div>
            ))}
          </div>
        ) : <p className="small muted">Nothing announced yet.</p>}
      </Card>
    </>
  );
}

type BriefField = "brief_morning_enabled" | "brief_morning_at" | "brief_evening_enabled" | "brief_evening_at";

/** Morning and evening spoken updates on the shared Echo. Built from saved plans and shared reminders only. */
function DailyUpdates({ hub }: { hub: Hub }) {
  const qc = useQueryClient();
  const toast = useToast();
  async function set(patch: Partial<Pick<Hub, BriefField>>) {
    const { error } = await supabase.from("hubs").update(patch).eq("id", hub.id);
    if (error) return toast(error.message);
    void qc.invalidateQueries({ queryKey: ["hub"] });
  }
  const inQuiet = (t: string) => {
    const [s, e, x] = [hub.quiet_start.slice(0, 5), hub.quiet_end.slice(0, 5), t.slice(0, 5)];
    return s <= e ? x >= s && x < e : x >= s || x < e;
  };
  const row = (kind: "morning" | "evening", title: string, what: string) => {
    const on = hub[`brief_${kind}_enabled`], at = hub[`brief_${kind}_at`].slice(0, 5);
    return (
      <div className="stack" style={{ ["--gap" as string]: "var(--s-2)" }}>
        <Switch checked={on} label={title} description={what} onChange={(v) => void set({ [`brief_${kind}_enabled`]: v })} />
        {on && (
          <div className="row nowrap">
            <label className="small muted" htmlFor={`brief-${kind}`}>Time</label>
            <input id={`brief-${kind}`} className="input" type="time" defaultValue={at} key={at} style={{ maxWidth: 140 }}
              onBlur={(e) => { if (e.target.value && e.target.value !== at) void set({ [`brief_${kind}_at`]: e.target.value }); }} />
          </div>
        )}
        {on && inQuiet(at) && <Alert tone="warn">This time is inside the hub's quiet hours ({hub.quiet_start.slice(0, 5)}–{hub.quiet_end.slice(0, 5)}), so it won't be spoken.</Alert>}
      </div>
    );
  };
  return (
    <Card title="Daily updates">
      <div className="stack">
        {row("morning", "Morning update", "Today's meals, anything to do before cooking, and shared reminders like groceries.")}
        {row("evening", "Evening update", "Tomorrow's meals and what to soak or get ready before bed.")}
        <p className="xs muted">Each update plays once a day on the enabled Echo devices, even if the hub restarts. Weight, reports, medicines and other personal details are never read out. Choose which reminders are read out in Reminders.</p>
      </div>
    </Card>
  );
}

function VoiceSkill() {
  const qc = useQueryClient();
  const consents = useConsents();
  const links = useVoiceLinked();
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const linked = (links.data?.length ?? 0) > 0;
  async function getCode() {
    setBusy(true);
    try {
      if (!consents.data?.voice_assistant) { await supabase.rpc("set_consent", { p_kind: "voice_assistant", p_granted: true }); void qc.invalidateQueries({ queryKey: ["consents"] }); }
      setCode((await contextCall<{ code: string }>("voice_code")).code);
    } finally { setBusy(false); }
  }
  return (
    <Card title="Talk to Ojas on Alexa">
      <div className="stack">
        <p className="small muted">Say "Alexa, open Ojas", then ask what happened today, your office time, gym visits, tomorrow's plan, dinner, groceries or today's habits, or log water.</p>
        {linked ? (
          <div className="row between"><Chip tone="good">Linked</Chip>
            <Button size="sm" variant="ghost" onClick={async () => { await supabase.from("voice_links").delete().neq("alexa_user_id", ""); void qc.invalidateQueries({ queryKey: ["voice_links"] }); }}>Unlink</Button></div>
        ) : code ? (
          <div className="code-box"><span className="small">Say: "Alexa, ask Ojas to link code"</span><span className="display num" style={{ fontSize: "1.8rem", letterSpacing: "0.12em" }}>{code.split("").join(" ")}</span><span className="xs muted">Valid for 10 minutes</span></div>
        ) : (
          <Button variant="secondary" loading={busy} onClick={getCode}><Link2 size={16} aria-hidden /> Link my Alexa</Button>
        )}
      </div>
    </Card>
  );
}
