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

  async function provider(alexa_provider: Hub["alexa_provider"]) {
    await supabase.from("hubs").update({ alexa_provider }).eq("id", hub.id);
    void qc.invalidateQueries({ queryKey: ["hub"] });
  }
  async function test() {
    setBusy(true);
    try {
      const r = await contextCall<{ hub_online: boolean }>("test_announcement", text.trim() ? { text } : {});
      toast(r.hub_online ? "Sent to the hub. Listen for your Echo." : "Queued, but the hub looks offline.");
      setText("");
      setTimeout(() => void qc.invalidateQueries({ queryKey: ["announcements"] }), 12_000);
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <>
      <Card title="How Alexa speaks">
        <div className="stack">
          <Segmented label="Voice route" value={hub.alexa_provider} onChange={provider} options={[{ value: "none", label: "Off" }, { value: "voicemonkey", label: "Voice Monkey" }, { value: "alexa_media", label: "Home Assistant" }]} />
          <p className="xs muted">Amazon's official tools can't start speaking on their own, so the hub uses Voice Monkey or Home Assistant's Alexa Media Player. Health details are never spoken.</p>
        </div>
      </Card>

      {hub.alexa_provider !== "none" && (
        <Card title="Echo devices">
          {speakers.length === 0 ? (
            <Empty illo="chat" title={hubOnline(hub) ? "No Echo found yet" : "Hub offline"}>{hub.alexa_provider === "voicemonkey" ? "Add your Voice Monkey token and devices to the hub's .env." : "Sign in to Amazon in Home Assistant's Alexa Media Player, and add a Home Assistant token to the hub's .env."}</Empty>
          ) : (
            <div className="stack" style={{ ["--gap" as string]: "var(--s-2)" }}>
              {speakers.map((s) => (
                <Switch key={s.id} checked={s.enabled} label={s.name} description={s.status === "online" ? "Available" : "Unavailable"}
                  onChange={async (enabled) => { await supabase.from("hub_devices").update({ enabled }).eq("id", s.id); void qc.invalidateQueries({ queryKey: ["hub_devices"] }); }} />
              ))}
            </div>
          )}
          {speakers.some((s) => s.enabled) && (
            <form className="row nowrap" style={{ marginTop: "var(--s-4)" }} onSubmit={(e) => { e.preventDefault(); void test(); }}>
              <input className="input" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} placeholder="Test message (optional)" aria-label="Test message" />
              <Button type="submit" loading={busy} aria-label="Send test"><Send size={18} aria-hidden /></Button>
            </form>
          )}
        </Card>
      )}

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
