import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, CircleAlert, Cpu, HardDrive, Play, Server, ShieldCheck } from "lucide-react";
import { supabase } from "../../lib/supabase.ts";
import { useConsents, useHousehold } from "../../lib/hooks.ts";
import { relativeTime } from "../../lib/format.ts";
import { contextCall, hubFetch, hubOnline, useHomeEvents, useHub, useHubDevices } from "../../lib/connected.ts";
import type { Hub, HubDevice } from "../../lib/connected.ts";
import { Alert, Button, Card, Chip, Empty, Field, Segmented, Sheet, Switch, useToast } from "../../components/ui.tsx";
import { Eye, ScanFace } from "lucide-react";

const gb = (b: number) => `${(b / 1e9).toFixed(b > 1e11 ? 0 : 1)} GB`;

export function HubTab() {
  const hub = useHub();
  if (hub.isLoading) return null;
  return hub.data ? <HubView hub={hub.data} /> : <HubSetup />;
}

function HubSetup() {
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack stack-lg">
      <Card>
        <Empty illo="watch" title="Connect your home hub">
          Your always-on laptop runs camera AI (Frigate), recording and the Alexa bridge locally. Video never leaves your home.
        </Empty>
      </Card>
      <Card title="Set up the laptop">
        <ol className="steps small">
          <li>On the laptop, open PowerShell as administrator in <code>aahara\hub\scripts</code>.</li>
          <li>Get a pairing code below, then run <code>.\install.ps1 -PairCode CODE</code>.</li>
          <li>Add your cameras to <code>D:\OjasHub\agent-data\cameras.yaml</code> and run <code>.\hub.ps1 probe</code>.</li>
        </ol>
        <div style={{ marginTop: "var(--s-4)" }}>
          {code ? (
            <div className="code-box"><span className="display num" style={{ fontSize: "1.8rem", letterSpacing: "0.08em" }}>{code.code}</span><span className="xs muted">Valid for 15 minutes</span></div>
          ) : (
            <Button loading={busy} onClick={async () => { setBusy(true); try { setCode(await contextCall("hub_code")); } finally { setBusy(false); } }}>Get pairing code</Button>
          )}
        </div>
      </Card>
    </div>
  );
}

function HubView({ hub }: { hub: Hub }) {
  const qc = useQueryClient();
  const toast = useToast();
  const devices = useHubDevices(hub.id);
  const consents = useConsents();
  const household = useHousehold();
  const [since] = useState(() => new Date(Date.now() - 86_400_000).toISOString());
  const events = useHomeEvents(hub.id, since);
  const [player, setPlayer] = useState<HubDevice | null>(null);
  const [approve, setApprove] = useState<HubDevice | null>(null);
  const online = hubOnline(hub);
  const s = hub.status ?? {};
  const cams = (devices.data ?? []).filter((d) => d.kind === "camera");
  const partner = (household.data ?? []).find((m) => !m.is_me);

  async function set(patch: Record<string, unknown>) {
    const { error } = await supabase.from("hubs").update(patch).eq("id", hub.id);
    if (error) return toast(error.message);
    void qc.invalidateQueries({ queryKey: ["hub"] });
    // Ask the hub to apply it now (works when this device can reach the hub privately).
    void hubFetch(hub, "/api/apply", { method: "POST" }).catch(() => {});
  }
  async function setDevice(d: HubDevice, patch: Partial<HubDevice>) {
    const { error } = await supabase.from("hub_devices").update(patch).eq("id", d.id);
    if (error) return toast(error.message);
    void qc.invalidateQueries({ queryKey: ["hub_devices"] });
    void hubFetch(hub, "/api/apply", { method: "POST" }).catch(() => {});
  }
  async function consentCameras() {
    await supabase.rpc("set_consent", { p_kind: "camera_vision", p_granted: true });
    void qc.invalidateQueries({ queryKey: ["consents"] });
  }

  return (
    <div className="stack stack-lg">
      <Card>
        <div className="row nowrap" style={{ gap: "var(--s-4)" }}>
          <span className="tile-icon lg" style={{ ["--c" as string]: online ? "var(--good)" : "var(--faint)" }}><Server size={22} aria-hidden /></span>
          <div className="grow">
            <div className="bold">{hub.name}</div>
            <div className="small muted">{online ? "Online" : hub.last_seen_at ? `Offline · last seen ${relativeTime(hub.last_seen_at)}` : "Waiting for the laptop"}</div>
          </div>
          <Chip tone={online ? "good" : "warn"}>{online ? "Online" : "Offline"}</Chip>
        </div>
        {online && (
          <div className="stat-row">
            <span><Cpu size={14} aria-hidden /> {s.gpu ? "GPU decoding" : "CPU only"}</span>
            <span className={s.frigate ? "" : "warn-text"}>Frigate {s.frigate ? "OK" : "down"}</span>
            {s.home_assistant !== null && s.home_assistant !== undefined && <span className={s.home_assistant ? "" : "warn-text"}>Home Assistant {s.home_assistant ? "OK" : "down"}</span>}
          </div>
        )}
      </Card>

      {s.storage && (
        <Card title={<div className="row"><HardDrive size={18} aria-hidden className="muted" /><h2>Storage</h2></div>}>
          <div className="meter" style={{ height: 10 }}><span style={{ width: `${Math.min(100, ((s.storage.total_bytes - s.storage.free_bytes) / s.storage.total_bytes) * 100)}%` }} /></div>
          <p className="small muted" style={{ marginTop: "var(--s-2)" }}>{gb(s.storage.recordings_bytes)} recordings · {gb(s.storage.free_bytes)} free of {gb(s.storage.total_bytes)}</p>
        </Card>
      )}

      <Card title="Recording">
        <div className="stack">
          <Switch checked={!hub.recording_paused} onChange={(v) => set({ recording_paused: !v })} label="Record" />
          <Segmented label="Mode" value={hub.record_mode} onChange={(record_mode) => set({ record_mode })} options={[{ value: "events", label: "Activity" }, { value: "continuous", label: "Always" }, { value: "off", label: "Off" }]} />
          <Field label={`Keep for ${hub.retain_days} day${hub.retain_days === 1 ? "" : "s"}`} hint="Older recordings are deleted automatically.">
            {(id) => <input id={id} type="range" className="range" min={1} max={30} value={hub.retain_days} onChange={(e) => set({ retain_days: Number(e.target.value) })} />}
          </Field>
          <Segmented label="Quality" value={hub.record_quality} onChange={(record_quality) => set({ record_quality })} options={[{ value: "sub", label: "Standard" }, { value: "main", label: "High" }]} />
        </div>
      </Card>

      <AiFeatures hub={hub} cameraOn={cams.some((c) => c.enabled && c.approved_area)} />

      {consents.data && !consents.data.camera_vision && (
        <Alert tone="info" title="Camera AI needs everyone's yes">
          <p>Detection runs only on cameras in shared areas, with no face recognition, and only after {partner ? `you and ${partner.display_name.split(" ")[0]} both agree` : "everyone in the home agrees"}.</p>
          <div style={{ marginTop: "var(--s-3)" }}><Button size="sm" onClick={consentCameras}><ShieldCheck size={16} aria-hidden /> I agree</Button></div>
        </Alert>
      )}

      <section className="stack">
        <h2>Cameras</h2>
        {cams.length === 0 ? (
          <Card><Empty illo="watch" title="No cameras found yet">Add your cameras' RTSP addresses on the laptop. Each one is checked before it can be used.</Empty></Card>
        ) : cams.map((d) => (
          <Card key={d.id}>
            <div className="row nowrap" style={{ gap: "var(--s-4)" }}>
              <span className="tile-icon" style={{ ["--c" as string]: d.compatible ? "var(--c-water)" : "var(--faint)" }}><Camera size={18} aria-hidden /></span>
              <div className="grow">
                <div className="bold">{d.name}</div>
                <div className="xs muted">{d.compatibility_note ?? "Checking…"}</div>
              </div>
              <Chip tone={d.status === "online" ? "good" : d.status === "incompatible" ? "bad" : "warn"}>{d.status === "online" ? "Compatible" : d.status === "incompatible" ? "Not compatible" : d.status === "offline" ? "Offline" : "Checking"}</Chip>
            </div>
            {d.compatible && (
              <div className="stack" style={{ marginTop: "var(--s-4)", ["--gap" as string]: "var(--s-2)" }}>
                <Switch checked={d.enabled} onChange={(v) => (v && !d.approved_area ? setApprove(d) : setDevice(d, { enabled: v }))} label="Use this camera" description={d.approved_area ? `Approved common area${d.room ? `: ${d.room.replace(/_/g, " ")}` : ""}` : "You'll confirm it covers a shared area"} />
                {d.enabled && hub.local_url && <Button size="sm" variant="secondary" onClick={() => setPlayer(d)}><Play size={16} aria-hidden /> Recordings</Button>}
              </div>
            )}
          </Card>
        ))}
        {!hub.local_url && cams.some((c) => c.enabled) && <p className="xs muted">To watch recordings in the app, install Tailscale on the laptop and your phone, then run install.ps1 again.</p>}
      </section>

      {(events.data?.length ?? 0) > 0 && (
        <Card title="Last 24 hours">
          <div className="list">
            {events.data!.slice(0, 12).map((e) => (
              <div key={e.id} className="list-item small" style={{ minHeight: 44 }}>
                <span className="grow">Person {e.zone ? `in ${e.zone.replace(/_/g, " ")}` : `· ${e.hub_devices?.name ?? "camera"}`}</span>
                <span className="muted tnum">{new Date(e.started_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Sheet open={!!approve} onClose={() => setApprove(null)} title="Approve this camera">
        {approve && <ApproveCamera device={approve} onDone={async (room) => { await setDevice(approve, { approved_area: true, enabled: true, room }); setApprove(null); }} />}
      </Sheet>
      <Sheet open={!!player} onClose={() => setPlayer(null)} title={player ? `${player.name}: recordings` : "Recordings"}>
        {player && <Recordings hub={hub} camera={player} />}
      </Sheet>
    </div>
  );
}

function ApproveCamera({ device, onDone }: { device: HubDevice; onDone: (room: string) => void }) {
  const [room, setRoom] = useState(device.room ?? "living_room");
  const [ok, setOk] = useState(false);
  return (
    <div className="stack">
      <Field label="Area">{(id) => (
        <select id={id} className="input" value={room} onChange={(e) => setRoom(e.target.value)}>
          {["living_room", "kitchen", "dining", "entrance", "balcony", "workout_area"].map((r) => <option key={r} value={r}>{r.replace(/_/g, " ")}</option>)}
        </select>
      )}</Field>
      <label className="check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
        <span className="small">This camera only sees a shared common area. It does not see a bedroom, bathroom or anywhere private, and everyone at home knows it's there.</span></label>
      <Alert tone="info"><span className="small">Draw privacy masks over anything that shouldn't be seen in Frigate's settings on the laptop (http://localhost:8971).</span></Alert>
      <Button disabled={!ok} onClick={() => onDone(room)}>Approve and turn on</Button>
    </div>
  );
}

interface Segment { start_time: number; end_time: number }

function Recordings({ hub, camera }: { hub: Hub; camera: HubDevice }) {
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10));
  const [hours, setHours] = useState<number[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const start = new Date(`${day}T00:00:00`).getTime() / 1000;
    let cancelled = false;
    hubFetch(hub, `/api/recordings/${camera.external_id}?after=${start}&before=${start + 86_400}`)
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `Hub returned ${r.status}`);
        const segs = (await r.json()) as Segment[];
        if (!cancelled) setHours([...new Set(segs.map((s) => new Date(s.start_time * 1000).getHours()))].sort((a, b) => a - b));
      })
      .catch((e) => !cancelled && setError(e.message === "Failed to fetch" ? "Can't reach the hub. Is Tailscale on this device?" : e.message));
    return () => { cancelled = true; };
  }, [day, hub, camera.external_id]);

  async function play(hour: number) {
    const start = new Date(`${day}T${String(hour).padStart(2, "0")}:00:00`).getTime() / 1000;
    const src = `${hub.local_url}/vod/${camera.external_id}/start/${start}/end/${start + 3600}/index.m3u8`;
    const { data } = await supabase.auth.getSession();
    const { default: Hls } = await import("hls.js");
    const el = video.current;
    if (!el) return;
    if (Hls.isSupported()) {
      const hls = new Hls({ xhrSetup: (xhr) => xhr.setRequestHeader("Authorization", `Bearer ${data.session?.access_token ?? ""}`) });
      hls.loadSource(src);
      hls.attachMedia(el);
      hls.on(Hls.Events.ERROR, (_e, d) => d.fatal && setError("Playback failed. The hub may be busy; try again."));
    } else {
      setError("This browser can't play hub recordings.");
    }
    void el.play().catch(() => {});
  }

  return (
    <div className="stack">
      <Field label="Day">{(id) => <input id={id} type="date" className="input" value={day} max={new Date().toISOString().slice(0, 10)} onChange={(e) => { setDay(e.target.value); setHours(null); setError(null); }} />}</Field>
      {error && <Alert tone="warn"><CircleAlert size={16} aria-hidden /> {error}</Alert>}
      {hours && (hours.length ? (
        <div className="pill-row" style={{ flexWrap: "wrap" }}>
          {hours.map((h) => <button key={h} type="button" className="pill" onClick={() => play(h)}>{new Date(2000, 0, 1, h).toLocaleTimeString("en-IN", { hour: "numeric" })}</button>)}
        </div>
      ) : <p className="small muted">No recordings that day.</p>)}
      <video ref={video} className="player" controls playsInline muted />
    </div>
  );
}

/** Look now (Gemini describes one snapshot) and household face recognition (on the laptop only). */
function AiFeatures({ hub, cameraOn }: { hub: Hub; cameraOn: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const consents = useConsents();
  const [look, setLook] = useState<{ ok: boolean; text: string; at?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function set(patch: Record<string, unknown>) {
    const { error } = await supabase.from("hubs").update(patch).eq("id", hub.id);
    if (error) return toast(error.message);
    void qc.invalidateQueries({ queryKey: ["hub"] });
  }
  async function lookNow() {
    setBusy(true); setLook(null);
    try { setLook(await contextCall<{ ok: boolean; text: string; at?: string }>("look_home")); } catch (e) { setLook({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  }
  async function faceConsent(v: boolean) {
    await supabase.rpc("set_consent", { p_kind: "face_recognition", p_granted: v });
    void qc.invalidateQueries({ queryKey: ["consents"] });
  }
  if (!cameraOn) return null;
  return (
    <Card title="Camera AI features">
      <div className="stack stack-lg">
        <div className="stack">
          <Switch checked={hub.scene_ai} onChange={(v) => set({ scene_ai: v })} label="Look now" description="Ask what's happening at home; Ojas describes one fresh snapshot." />
          {hub.scene_ai && <p className="xs muted">Each look sends one snapshot to Google Gemini. On Gemini's free tier, Google may use it to improve its products and reviewers may see it. Only the text description is kept in Ojas; the image isn't stored.</p>}
          {hub.scene_ai && (
            <div className="stack" style={{ ["--gap" as string]: "var(--s-2)" }}>
              <Button variant="secondary" loading={busy} onClick={lookNow}><Eye size={16} aria-hidden /> Look now</Button>
              {look && (look.ok
                ? <div className="interpretation"><span className="chip ai">Camera · {look.at ? new Date(look.at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "now"}</span><p className="small">{look.text}</p></div>
                : <Alert tone="warn">{look.text}</Alert>)}
            </div>
          )}
        </div>
        <hr className="divider" />
        <div className="stack">
          <Switch checked={hub.face_recognition} onChange={(v) => set({ face_recognition: v })} label="Recognise household members" description="On the laptop only. Guests are never identified and no face images are kept." />
          {hub.face_recognition && (
            <>
              <Switch checked={!!consents.data?.face_recognition} onChange={faceConsent} label="Recognise me" description="Only people who switch this on in their own account are recognised." />
              {consents.data?.face_recognition && (
                <div className="code-box" style={{ justifyItems: "stretch" }}>
                  <span className="row small bold"><ScanFace size={16} aria-hidden /> Add your face (on the laptop)</span>
                  <ol className="steps small">
                    <li>Open <code>http://localhost:8971</code> → <b>Face Library</b>.</li>
                    <li>Create a face named exactly your first name in Ojas.</li>
                    <li>Upload 3 to 5 clear, front-facing photos of yourself.</li>
                  </ol>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </Card>
  );
}
