// Ojas home hub agent. Runs on the always-on laptop next to Frigate, MQTT and Home Assistant.
//
// What it does
//   - Pairs this laptop with Ojas, then syncs every minute: status in, settings out.
//   - Checks each configured camera (ffprobe) and reports compatibility. Credentials never leave this machine.
//   - Writes Frigate's camera config for approved, consented cameras only, keeping zones/masks drawn in Frigate's UI.
//   - Applies pauses instantly over MQTT (recording, detection).
//   - Spots people itself (Frigate's small person detector on the CPU; no image leaves the laptop) and asks
//     Ojas for the greeting; if Ojas can't be reached it speaks a saved greeting. Gemini is only used for "Look now".
//   - Speaks queued announcements through Alexa (Home Assistant Alexa Media Player or Voice Monkey).
//   - Serves recordings to signed-in household members through a private HTTPS address (Tailscale Serve).
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import mqtt from "mqtt";
import YAML from "yaml";

const run = promisify(execFile);
const VERSION = "1.0.0";
const env = (k, d) => process.env[k] ?? d;
const SERVER = env("OJAS_SERVER", "").replace(/\/$/, "");
const PUBLISHABLE_KEY = env("OJAS_PUBLISHABLE_KEY", "");
const DATA = env("HUB_DATA", "/data");
const FRIGATE = env("FRIGATE_URL", "http://frigate:5000");
const FRIGATE_CONFIG = env("FRIGATE_CONFIG", "/frigate-config/config.yml");
const MEDIA = env("MEDIA_DIR", "/media/frigate");
const HA = env("HA_URL", "http://homeassistant:8123");
const HA_TOKEN = env("HA_TOKEN", "");
const VM_TOKEN = env("VOICEMONKEY_TOKEN", "");
const VM_DEVICES = env("VOICEMONKEY_DEVICES", "").split(",").map((s) => s.trim()).filter(Boolean);
const PUBLIC_URL = env("HUB_PUBLIC_URL", "") || null;
const APP_ORIGIN = env("APP_ORIGIN", "https://app.pramodbenno.in");
const PORT = Number(env("PORT", "8790"));
const COACH = env("COACH_URL", "http://coach:8091");
// Gemini presence checks: at most one per camera every few minutes, and a daily cap (Gemini free tier).
const PRESENCE_GAP_S = Number(env("PRESENCE_GAP_S", "45"));
const PRESENCE_DAILY_CAP = Number(env("PRESENCE_DAILY_CAP", "300"));
// Person detection on this laptop (Frigate's small built-in model on the CPU, no image leaves the laptop).
// When on, Gemini is no longer asked "is someone there?"; it is kept only for "Look now".
const LOCAL_DETECT = env("LOCAL_DETECT", "1") === "1";
const HOME_TZ = env("HOME_TZ", "Asia/Kolkata");
const ARRIVAL_GAP_MS = 30 * 60_000; // same rule as the server: nobody seen for 30 minutes
const CAMERAS_FILE = `${DATA}/cameras.yaml`;
const VERIFIED_FILE = `${DATA}/verified.json`;
const STATE_FILE = `${DATA}/hub.json`;

const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Cloud ----------
function state() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch { return {}; }
}
function saveState(s) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2), { mode: 0o600 });
}
// Run the server function next to the database (Sydney): about 4x faster than the nearest region.
const REGION = env("OJAS_REGION", "ap-southeast-2");
async function cloud(action, body = {}, token = state().token) {
  const res = await fetch(`${SERVER}/functions/v1/hub?forceFunctionRegion=${REGION}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(PUBLISHABLE_KEY ? { apikey: PUBLISHABLE_KEY } : {}) },
    body: JSON.stringify({ action, ...body }),
    signal: AbortSignal.timeout(action === "presence_image" || action === "look_image" ? 90_000 : 20_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error ?? `HTTP ${res.status}`), { status: res.status });
  return json;
}

// ---------- Cameras (local list; credentials stay here) ----------
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "camera"; }
function localCameras() {
  if (!fs.existsSync(CAMERAS_FILE)) return [];
  const doc = YAML.parse(fs.readFileSync(CAMERAS_FILE, "utf8")) ?? {};
  return (doc.cameras ?? []).filter((c) => c?.name && c?.main).map((c) => ({ id: slug(c.id ?? c.name), name: c.name, room: c.room ?? "", main: c.main, sub: c.sub ?? c.main }));
}

/** Compatibility = we can actually open the stream and it is H.264/H.265 video. */
const probeCache = new Map();
async function probe(cam) {
  const hit = probeCache.get(cam.id);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.result;
  let result;
  try {
    // Some Wi-Fi cameras take ~20 s to start a stream; allow 40 s and analyse only a little of it.
    const { stdout } = await run("ffprobe", ["-v", "error", "-rtsp_transport", "tcp", "-timeout", "20000000", "-analyzeduration", "2000000", "-probesize", "1000000", "-select_streams", "v:0",
      "-show_entries", "stream=codec_name,width,height,avg_frame_rate", "-of", "json", cam.sub], { timeout: 40_000 });
    const s = JSON.parse(stdout).streams?.[0];
    const ok = s && ["h264", "hevc"].includes(s.codec_name);
    const [num, den] = String(s?.avg_frame_rate ?? "").split("/").map(Number); // "15/1"
    const fps = num && den ? Math.round(num / den) : null;
    result = { status: ok ? "online" : "incompatible", compatible: !!ok, note: s ? `${s.codec_name.toUpperCase()} ${s.width}×${s.height}${fps ? ` @ ${fps} fps` : ""}${ok ? "" : ": needs H.264 or H.265"}` : "No video stream" };
  } catch (e) {
    const msg = String(e.stderr || e.message || e);
    result = { status: "offline", compatible: false, note: /401|Unauthorized/i.test(msg) ? "Wrong camera username or password" : /timed out|Connection refused|No route/i.test(msg) ? "Camera not reachable (is RTSP/ONVIF switched on in its app?)" : "Could not open the stream" };
  }
  probeCache.set(cam.id, { at: Date.now(), result });
  return result;
}

// ---------- Speakers ----------
async function haSpeakers() {
  if (!HA_TOKEN) return [];
  try {
    const res = await fetch(`${HA}/api/states`, { headers: { Authorization: `Bearer ${HA_TOKEN}` }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return [];
    const states = await res.json();
    // Alexa Media Player's Echo entities carry a "last_called" attribute; other media players don't.
    return states.filter((s) => s.entity_id.startsWith("media_player.") && "last_called" in (s.attributes ?? {}))
      .map((s) => ({ kind: "speaker", external_id: s.entity_id, name: s.attributes?.friendly_name ?? s.entity_id, status: s.state === "unavailable" ? "offline" : "online", compatible: s.state !== "unavailable", compatibility_note: "Alexa Media Player" }));
  } catch { return []; }
}
/** Voice Monkey Speakers, discovered from the API token (falls back to VOICEMONKEY_DEVICES). */
async function vmSpeakers() {
  if (!VM_TOKEN) return [];
  try {
    const res = await fetch("https://api-v3.voicemonkey.io/devices", { headers: { Authorization: `Bearer ${VM_TOKEN}` }, signal: AbortSignal.timeout(10_000) });
    if (res.ok) {
      const body = await res.json();
      const list = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : Array.isArray(body?.devices) ? body.devices : [];
      const found = list.map((d) => ({ id: d.id ?? d.device_id ?? d.deviceId, name: d.name ?? d.friendly_name ?? d.id, type: String(d.type ?? d.device_type ?? "") }))
        .filter((d) => d.id && (!d.type || /speaker/i.test(d.type)));
      if (found.length) return found.map((d) => ({ kind: "speaker", external_id: String(d.id), name: String(d.name).slice(0, 60), status: "online", compatible: true, compatibility_note: "Voice Monkey Speaker" }));
    } else if (res.status === 401) {
      return [{ kind: "speaker", external_id: "voicemonkey-token", name: "Voice Monkey", status: "offline", compatible: false, compatibility_note: "Voice Monkey rejected the API token" }];
    }
  } catch { /* fall back below */ }
  return VM_DEVICES.map((d) => ({ kind: "speaker", external_id: d, name: d.replace(/[-_]/g, " "), status: "online", compatible: true, compatibility_note: "Voice Monkey Speaker" }));
}

async function speak(provider, speakers, text, lang) {
  if (provider === "alexa_media") {
    if (!HA_TOKEN) throw new Error("HA_TOKEN not set");
    if (!speakers.length) throw new Error("no Echo enabled in Ojas");
    const res = await fetch(`${HA}/api/services/notify/alexa_media`, {
      method: "POST", headers: { Authorization: `Bearer ${HA_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: text, target: speakers.map((s) => s.external_id), data: { type: "announce" } }), signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Home Assistant ${res.status}`);
    return;
  }
  if (provider === "voicemonkey" || provider === "voicemonkey_cloud") {
    if (!VM_TOKEN) throw new Error("VOICEMONKEY_TOKEN not set");
    const devices = speakers.map((s) => s.external_id);
    if (!devices.length) throw new Error("no Voice Monkey device enabled in Ojas");
    const res = await fetch("https://api-v3.voicemonkey.io/announce", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: VM_TOKEN, device: devices.length === 1 ? devices[0] : devices, speech: text, ...(lang === "hi" ? { language: "hi-IN" } : {}) }), signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))).error ?? res.status;
      throw new Error(err === "MONTHLY_QUOTA_EXCEEDED" ? "Voice Monkey monthly quota used up" : err === "THROTTLED" ? "Voice Monkey busy, will retry" : `Voice Monkey ${err}`);
    }
    return;
  }
  throw new Error("No Alexa voice chosen in Ojas");
}

// ---------- Frigate config (approved cameras only) ----------
let settings = null; // last sync response
let mqttClient = null;

async function writeFrigateConfig() {
  if (!settings) return false;
  const cams = localCameras();
  const approved = new Set(settings.cameras.map((c) => c.external_id));
  const current = fs.existsSync(FRIGATE_CONFIG) ? YAML.parse(fs.readFileSync(FRIGATE_CONFIG, "utf8")) ?? {} : {};
  const visionOn = settings.vision.allowed;
  const rec = settings.recording;
  const recordOn = !rec.paused && rec.mode !== "off" && visionOn;
  const next = {
    mqtt: { enabled: true, host: "mqtt", port: 1883 },
    // Video only: no audio is recorded (privacy, and avoids audio transcoding errors on cheap cameras).
    ffmpeg: { hwaccel_args: env("FRIGATE_HWACCEL", "preset-nvidia"), output_args: { record: "preset-record-generic" } },
    detectors: current.detectors ?? { cpu1: { type: "cpu", num_threads: 2 } },
    // Only people are looked for; low-confidence shapes are ignored.
    objects: { track: ["person"], filters: { person: { min_score: 0.55, threshold: 0.7, min_area: 2500 } } },
    // Person detection runs here (LOCAL_DETECT); face recognition stays off.
    face_recognition: { enabled: false },
    snapshots: { enabled: false },
    // Frigate 0.18 retention: Frigate deletes anything older on its own (rolling window).
    record: {
      enabled: recordOn,
      continuous: { days: rec.mode === "continuous" ? rec.retain_days : 0 },
      // "Activity" mode keeps the footage around motion (there are no object events any more).
      motion: { days: rec.mode === "continuous" ? 0 : rec.retain_days },
      alerts: { retain: { days: rec.retain_days, mode: "motion" } },
      detections: { retain: { days: rec.retain_days, mode: "motion" } },
    },
    go2rtc: { streams: {} },
    cameras: {},
    ...(current.model ? { model: current.model } : {}),
    version: current.version,
  };
  if (!next.version) delete next.version;
  for (const c of cams) {
    if (!approved.has(c.id)) continue;
    const single = c.sub === c.main; // camera has one usable stream: one connection serves both roles
    next.go2rtc.streams[c.id] = [c.main];
    if (!single) next.go2rtc.streams[`${c.id}_sub`] = [c.sub];
    const prev = current.cameras?.[c.id] ?? {};
    next.cameras[c.id] = {
      ffmpeg: {
        inputs: single
          ? [{ path: `rtsp://127.0.0.1:8554/${c.id}`, input_args: "preset-rtsp-restream", roles: ["detect", "record"] }]
          : [
            { path: `rtsp://127.0.0.1:8554/${c.id}${rec.quality === "sub" ? "_sub" : ""}`, input_args: "preset-rtsp-restream", roles: ["record"] },
            { path: `rtsp://127.0.0.1:8554/${c.id}_sub`, input_args: "preset-rtsp-restream", roles: ["detect"] },
          ],
      },
      // Person detection on a small 640x360, 5 fps picture (it only runs where there is motion, so it is light).
      detect: { enabled: LOCAL_DETECT && visionOn, width: 640, height: 360, fps: 5 },
      motion: { ...(prev.motion ?? {}), enabled: true },
      record: { enabled: recordOn },
      // Zones and privacy masks drawn in Frigate's UI are kept.
      ...(prev.zones ? { zones: prev.zones } : {}),
      ...(prev.objects ? { objects: prev.objects } : {}),
      ...(prev.review ? { review: prev.review } : {}),
    };
  }
  if (!Object.keys(next.cameras).length) {
    // Until a camera is approved, Frigate runs with a disabled placeholder (the documented starting point).
    next.cameras.placeholder_disabled = { enabled: false, ffmpeg: { inputs: [{ path: "rtsp://127.0.0.1:8554/none", roles: ["detect"] }] } };
    next.go2rtc = { streams: {} };
  }
  const text = `# Generated by the Ojas hub agent. Edit zones and masks in Frigate's UI; they are kept.\n${YAML.stringify(next)}`;
  const old = fs.existsSync(FRIGATE_CONFIG) ? fs.readFileSync(FRIGATE_CONFIG, "utf8") : "";
  if (old === text) return false;
  await fsp.writeFile(FRIGATE_CONFIG, text);
  log("Frigate config updated; restarting Frigate");
  await fetch(`${FRIGATE}/api/restart`, { method: "POST", signal: AbortSignal.timeout(10_000) }).catch(() => {});
  return true;
}

/** Instant pause/resume without restarting Frigate. */
function applyRuntimeSwitches() {
  if (!mqttClient?.connected || !settings) return;
  const visionOn = settings.vision.allowed;
  const recordOn = !settings.recording.paused && settings.recording.mode !== "off" && visionOn;
  for (const c of settings.cameras) {
    mqttClient.publish(`frigate/${c.external_id}/detect/set`, LOCAL_DETECT && visionOn ? "ON" : "OFF");
    mqttClient.publish(`frigate/${c.external_id}/motion/set`, visionOn ? "ON" : "OFF");
    mqttClient.publish(`frigate/${c.external_id}/recordings/set`, recordOn ? "ON" : "OFF");
  }
}

// ---------- Status ----------
async function storage() {
  try {
    const s = await fsp.statfs(MEDIA);
    const total = s.blocks * s.bsize, free = s.bavail * s.bsize;
    let used = 0;
    try {
      const { stdout } = await run("du", ["-sb", `${MEDIA}/recordings`], { timeout: 60_000 });
      used = Number(stdout.split(/\s/)[0]) || 0;
    } catch { /* no recordings yet */ }
    return { total_bytes: total, free_bytes: free, recordings_bytes: used };
  } catch { return null; }
}
async function reachable(url, headers = {}) {
  try { return (await fetch(url, { headers, signal: AbortSignal.timeout(5000) })).ok; } catch { return false; }
}

let storageCache = { at: 0, value: null };
/** Cameras that once passed the stream check stay verified, so a busy or briefly offline camera isn't dropped from recording. */
function verified() { try { return JSON.parse(fs.readFileSync(VERIFIED_FILE, "utf8")); } catch { return {}; } }
function markVerified(id, note) { const v = verified(); v[id] = { note, at: new Date().toISOString() }; fs.writeFileSync(VERIFIED_FILE, JSON.stringify(v, null, 2)); }

async function frigateCameraStats() {
  try { return (await (await fetch(`${FRIGATE}/api/stats`, { signal: AbortSignal.timeout(8000) })).json()).cameras ?? {}; } catch { return null; }
}

async function syncOnce() {
  const cams = localCameras();
  const devices = [];
  const inFrigate = new Set((settings?.cameras ?? []).map((c) => c.external_id));
  const stats = inFrigate.size ? await frigateCameraStats() : null;
  const ok = verified();
  for (const c of cams) {
    if (inFrigate.has(c.id) && stats && stats[c.id]) {
      // Already streaming into Frigate: read its health instead of opening another connection
      // (many Wi-Fi cameras allow only one or two viewers).
      const fps = Number(stats[c.id].camera_fps ?? 0);
      devices.push({ kind: "camera", external_id: c.id, name: c.name, status: fps > 0 ? "online" : "offline", compatible: true,
        compatibility_note: fps > 0 ? `${ok[c.id]?.note ?? "Streaming"} · live ${fps.toFixed(0)} fps` : "Not sending video right now (Frigate is retrying)", capabilities: { room: c.room } });
      continue;
    }
    const p = await probe(c);
    if (p.compatible) markVerified(c.id, p.note);
    const known = ok[c.id];
    devices.push({ kind: "camera", external_id: c.id, name: c.name,
      status: p.status, compatible: p.compatible || !!known,
      compatibility_note: p.compatible ? p.note : known ? `${known.note} · ${p.note.toLowerCase()}` : p.note, capabilities: { room: c.room } });
  }
  devices.push(...(await haSpeakers()), ...(await vmSpeakers()));
  if (Date.now() - storageCache.at > 10 * 60_000) storageCache = { at: Date.now(), value: await storage() };
  const status = {
    agent: VERSION,
    frigate: await reachable(`${FRIGATE}/api/version`),
    home_assistant: HA_TOKEN ? await reachable(`${HA}/api/`, { Authorization: `Bearer ${HA_TOKEN}` }) : null,
    mqtt: !!mqttClient?.connected,
    storage: storageCache.value,
    voice: VM_TOKEN ? "voicemonkey" : HA_TOKEN ? "alexa_media" : null,
    gpu: env("FRIGATE_HWACCEL", "preset-nvidia").includes("nvidia"),
  };
  const prevSettings = JSON.stringify(settings);
  settings = await cloud("sync", { version: VERSION, local_url: PUBLIC_URL, status, devices });
  if (JSON.stringify(settings) !== prevSettings) {
    await writeFrigateConfig().catch((e) => log("frigate config error", e.message));
    applyRuntimeSwitches();
  }
}

// ---------- Announcements ----------
const coachRuns = new Map(); // request id -> last reported reps
async function handleVision(requests, stops) {
  for (const id of stops ?? []) {
    await fetch(`${COACH}/stop/${id}`, { method: "POST", signal: AbortSignal.timeout(5000) }).catch(() => {});
  }
  for (const r of requests ?? []) {
    try {
      if (r.kind === "look") {
        const snap = await fetch(`${FRIGATE}/api/${r.camera}/latest.jpg?height=720`, { signal: AbortSignal.timeout(15_000) });
        if (!snap.ok) throw new Error(`camera snapshot unavailable (${snap.status})`);
        const image_b64 = Buffer.from(await snap.arrayBuffer()).toString("base64");
        await cloud("look_image", { id: r.id, image_b64, mime: "image/jpeg", names: [] });
        log("look done");
      } else if (r.kind === "coach") {
        const res = await fetch(`${COACH}/start`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: r.id, exercise: r.params?.exercise, stream: `rtsp://frigate:8554/${r.camera}` }), signal: AbortSignal.timeout(10_000) }).catch(() => null);
        if (!res?.ok) throw new Error("Home-camera counting is switched off to keep the laptop light. Use This device in Coach.");
        coachRuns.set(r.id, -1);
        log("coach started:", r.params?.exercise);
      }
    } catch (e) {
      log("vision request failed:", e.message);
      await cloud("vision_result", { id: r.id, state: "failed", error: e.message }).catch(() => {});
    }
  }
}

/** Relays live rep counts from the coach service to Ojas (the app shows them as they change). */
async function coachOnce() {
  for (const [id, last] of coachRuns) {
    const res = await fetch(`${COACH}/status/${id}`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
    if (!res?.ok) { coachRuns.delete(id); continue; }
    const st = await res.json();
    const finished = st.state !== "running";
    if (st.reps !== last || finished) {
      await cloud("vision_result", { id, state: finished ? (st.state === "failed" ? "failed" : "done") : "running", result: { reps: st.reps, feedback: st.feedback, duration_s: st.duration_s }, error: st.error ?? undefined }).catch(() => {});
      coachRuns.set(id, st.reps);
    }
    if (finished) coachRuns.delete(id);
  }
}

let announcing = null;
/** One collection at a time (the poll and "someone just arrived" can both ask). */
function announceOnce() {
  announcing ??= announceRun().finally(() => { announcing = null; });
  return announcing;
}
async function announceRun() {
  if (!settings) return;
  const { announcements, vision, stop } = await cloud("claim");
  if (vision?.length || stop?.length) await handleVision(vision, stop);
  if (announcements?.length) await speakAll(announcements);
}

let speaking = Promise.resolve();
/** Speak claimed announcements one after another (a greeting can arrive while a collection is speaking). */
function speakAll(announcements) {
  const run = speaking.then(() => speakList(announcements));
  speaking = run.catch(() => {});
  return run;
}
async function speakList(announcements) {
  const results = [];
  for (const a of announcements) {
    const speakers = settings.speakers.filter((s) => !a.speaker_ids?.length || a.speaker_ids.includes(s.id));
    try {
      await speak(settings.announcements.provider, speakers, a.text, a.lang);
      results.push({ id: a.id, ok: true });
      log("spoke:", a.text);
    } catch (e) {
      results.push({ id: a.id, ok: false, reason: e.message });
      log("speak failed:", e.message);
    }
  }
  await cloud("ack", { results });
}

// ---------- Motion -> Gemini presence check ----------
const pending = []; // kept for compatibility with flushEvents (no local events any more)
const lastCheck = new Map(); // camera -> { at, people }
const motionOn = new Map(); // camera -> is Frigate reporting movement right now
const motionOffAt = new Map(); // camera -> when movement last stopped
const QUIET_SPELL_MS = 3 * 60_000; // movement after this much stillness counts as "fresh"
let daily = { day: "", count: 0 };
const today = () => new Date().toISOString().slice(0, 10);

async function presenceCheck(camera, trigger = { source: "poll", motionAt: Date.now() }) {
  if (!settings?.scene_ai || !settings.vision.allowed) return;
  if (!settings.cameras.some((c) => c.external_id === camera)) return;
  const prev = lastCheck.get(camera);
  // Someone was just seen: wait longer (they are probably still there). Constant motion with an empty
  // room (a TV, light changes) backs off 45 s -> 1.5 -> 3 -> 6 minutes so it doesn't use up Gemini's quota.
  const gap = prev?.people ? 10 * 60_000 : 2 ** Math.min(prev?.empties ?? 0, 3) * PRESENCE_GAP_S * 1000;
  if (prev?.failedAt && Date.now() - prev.failedAt < 45_000) return; // Gemini was busy: retry soon
  if (prev?.at && Date.now() - prev.at < gap) return;
  if (daily.day !== today()) daily = { day: today(), count: 0 };
  if (daily.count >= PRESENCE_DAILY_CAP) return;
  lastCheck.set(camera, { ...prev, at: Date.now(), people: prev?.people ?? 0 });
  daily.count++;
  try {
    const started = Date.now();
    const snap = await fetch(`${FRIGATE}/api/${camera}/latest.jpg?height=480`, { signal: AbortSignal.timeout(15_000) });
    if (!snap.ok) throw new Error(`snapshot ${snap.status}`);
    const image_b64 = Buffer.from(await snap.arrayBuffer()).toString("base64");
    const r = await cloud("presence_image", { camera, image_b64, mime: "image/jpeg", at: new Date().toISOString(), speak_now: true });
    const people = r.people ?? 0;
    lastCheck.set(camera, { at: Date.now(), people, empties: people ? 0 : (prev?.empties ?? 0) + 1 });
    if (r.checks_today) daily.count = r.checks_today;
    if (r.capped) log("camera checks: daily limit reached, paused until midnight");
    log(`presence check (${daily.count}/${PRESENCE_DAILY_CAP} today): ${r.people ?? "?"} people${r.arrival ? " (arrival)" : ""}. ${r.description ?? ""}`);
    // Where the time went, from the first movement to the answer (seconds).
    const sec = (ms) => (ms / 1000).toFixed(1);
    log(`trace ${trigger.source}: motion->check ${sec(started - trigger.motionAt)}s, gemini ${sec(r.gemini_ms ?? 0)}s, rules ${sec(r.rules_ms ?? 0)}s, total ${sec(Date.now() - trigger.motionAt)}s`);
    if (r.announcements?.length) {
      // The greeting came back with the answer: speak it now.
      await speakAll(r.announcements);
      log(`trace ${trigger.source}: motion->spoken ${sec(Date.now() - trigger.motionAt)}s`);
    } else if (people) {
      setTimeout(() => void announceOnce().catch((e) => log("announce failed:", e.message)), 1500);
    } else if (trigger.source === "motion-start" && trigger.fresh && !trigger.retry && motionOn.get(camera)) {
      // The first snapshot can catch only the door opening: look once more while the movement goes on.
      lastCheck.set(camera, { ...lastCheck.get(camera), at: 0 });
      setTimeout(() => void presenceCheck(camera, { ...trigger, retry: true }), 2500);
    }
  } catch (e) {
    // Not counted as a check: retry in 45 s rather than waiting the full gap.
    lastCheck.set(camera, { ...(prev ?? {}), failedAt: Date.now() });
    daily.count--;
    log("presence check failed:", e.message);
  }
}

// ---------- Local person detection -> greeting ----------
const motionStartAt = new Map(); // camera -> when the current movement began
const personCount = new Map(); // camera -> people Frigate sees right now
const lastSent = new Map(); // camera -> last presence_local call (at most one a minute)
const PRESENCE_FILE = `${DATA}/presence.json`;
function presenceState() { try { return JSON.parse(fs.readFileSync(PRESENCE_FILE, "utf8")); } catch { return { lastSeen: {}, spoken: {} }; } }
function savePresence(p) { try { fs.writeFileSync(PRESENCE_FILE, JSON.stringify(p)); } catch { /* best effort */ } }
const localClock = (d = new Date()) => new Intl.DateTimeFormat("en-GB", { timeZone: HOME_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
const localDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: HOME_TZ }).format(d);
const between = (t, from, to) => (from <= to ? t >= from && t < to : t >= from || t < to);

function onPersonCount(camera, count) {
  const before = personCount.get(camera) ?? 0;
  personCount.set(camera, count);
  if (count <= 0) return;
  const p = presenceState();
  const prevSeen = p.lastSeen[camera] ?? 0;
  p.lastSeen[camera] = Date.now();
  savePresence(p);
  if (before > 0) return; // still the same people
  if (!settings?.vision.allowed || !settings.cameras.some((c) => c.external_id === camera)) return;
  if (Date.now() - (lastSent.get(camera) ?? 0) < 60_000) return;
  lastSent.set(camera, Date.now());
  void localSighting(camera, prevSeen).catch((e) => log("local sighting failed:", e.message));
}

async function localSighting(camera, prevSeen) {
  const detectedAt = Date.now();
  const ms = motionStartAt.get(camera);
  const motionAt = ms && detectedAt - ms < 60_000 ? ms : detectedAt;
  const sec = (x) => (x / 1000).toFixed(1);
  try {
    const r = await cloudQuick("presence_local", { camera, at: new Date(detectedAt).toISOString(), speak_now: true }, 6_000);
    log(`trace local: motion->person ${sec(detectedAt - motionAt)}s, server ${sec(Date.now() - detectedAt)}s (rules ${sec(r.rules_ms ?? 0)}s)${r.arrival ? ", arrival" : ""}`);
    if (r.announcements?.length) {
      await speakAll(r.announcements);
      log(`trace local: motion->spoken ${sec(Date.now() - motionAt)}s`);
    }
  } catch (e) {
    // Ojas's server can't be reached: greet from the saved greetings, with the same arrival rule.
    log(`server unreachable (${e.message}); using a saved greeting if one fits`);
    await offlineGreeting(prevSeen, motionAt);
  }
}

async function offlineGreeting(prevSeen, motionAt) {
  if (!settings || settings.announcements.paused) return;
  if (prevSeen && Date.now() - prevSeen < ARRIVAL_GAP_MS) return log("offline: not an arrival (someone was seen in the last 30 minutes)");
  const t = localClock();
  const { quiet_start, quiet_end } = settings.announcements;
  if (quiet_start && quiet_end && between(t, quiet_start, quiet_end)) return log("offline: quiet hours");
  const g = (settings.greetings ?? []).find((x) => between(t, x.from, x.to));
  if (!g) return log("offline: no greeting for this time of day");
  const p = presenceState();
  const key = `${localDay()}:${g.from}`;
  if (p.spoken?.[key]) return log("offline: this greeting was already spoken today");
  p.spoken = { [key]: true }; // only today's matters
  savePresence(p);
  try {
    await speak(settings.announcements.provider, settings.speakers, g.text, g.lang);
    log(`spoke (saved greeting, server offline): ${g.text}`);
    log(`trace local-offline: motion->spoken ${((Date.now() - motionAt) / 1000).toFixed(1)}s`);
  } catch (e) {
    log("offline speak failed:", e.message);
  }
}

/** A cloud call with a short time limit (someone is standing there waiting for the greeting). */
async function cloudQuick(action, body, ms) {
  if (process.env.SIMULATE_SERVER_DOWN === "1") throw new Error("simulated: server unreachable");
  return await Promise.race([cloud(action, body), sleep(ms).then(() => { throw new Error(`no answer in ${ms / 1000} s`); })]);
}

function startMqtt() {
  mqttClient = mqtt.connect(env("MQTT_URL", "mqtt://mqtt:1883"), { reconnectPeriod: 5000, clientId: `ojas-hub-${Math.random().toString(16).slice(2, 8)}` });
  mqttClient.on("connect", () => { log("MQTT connected"); mqttClient.subscribe(["frigate/+/motion", "frigate/+/person"]); applyRuntimeSwitches(); });
  mqttClient.on("error", (e) => log("MQTT error", e.message));
  mqttClient.on("message", (topic, payload) => {
    const pm = topic.match(/^frigate\/([^/]+)\/person$/);
    if (pm) { onPersonCount(pm[1], Number(payload.toString()) || 0); return; }
    const m = topic.match(/^frigate\/([^/]+)\/motion$/);
    if (m) motionOn.set(m[1], payload.toString() === "ON");
    if (m && payload.toString() !== "ON") motionOffAt.set(m[1], Date.now());
    if (m && payload.toString() === "ON") {
      // Movement after a real quiet spell (3+ minutes still) is "fresh": forget the empty-room back-off
      // and allow a second look. Movement that keeps coming back (the camera turning, light flicker)
      // stays on the back-off, so an empty room doesn't use up the daily Gemini checks.
      const offAt = motionOffAt.get(m[1]);
      const fresh = !offAt || Date.now() - offAt >= QUIET_SPELL_MS;
      const prev = lastCheck.get(m[1]);
      if (fresh && prev && !prev.people) lastCheck.set(m[1], { ...prev, empties: 0 });
      const motionAt = Date.now();
      motionStartAt.set(m[1], motionAt);
      if (!LOCAL_DETECT) setTimeout(() => void presenceCheck(m[1], { source: "motion-start", motionAt, fresh }), 1000);
    }
  });
}

/** Frigate sends "motion ON" only when movement starts. If it never stops (TV, lights), check the
 *  recordings' motion scores instead, so people walking in are still noticed. */
async function motionOnce() {
  if (LOCAL_DETECT || !settings?.scene_ai || !settings.vision.allowed) return;
  const now = Math.floor(Date.now() / 1000);
  for (const c of settings.cameras) {
    const res = await fetch(`${FRIGATE}/api/${c.external_id}/recordings?after=${now - 30}&before=${now}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!res?.ok) continue;
    const segs = await res.json().catch(() => []);
    const moving = Array.isArray(segs) ? segs.filter((x) => (x.motion ?? 0) > 0) : [];
    if (moving.length) await presenceCheck(c.external_id, { source: "recordings", motionAt: Math.min(...moving.map((x) => x.start_time * 1000)) });
  }
}
async function flushEvents() {
  if (!pending.length) return;
  const batch = pending.splice(0, 50);
  try { await cloud("events", { events: batch }); } catch (e) { pending.unshift(...batch); throw e; }
}

// ---------- Local API (recordings for the app) ----------
const userCache = new Map();
async function authorise(req) {
  const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  if (!token || !settings) return null;
  const hit = userCache.get(token);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.id;
  const res = await fetch(`${SERVER}/auth/v1/user`, { headers: { Authorization: `Bearer ${token}`, apikey: PUBLISHABLE_KEY }, signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!res?.ok) return null;
  const user = await res.json();
  if (!(settings.member_ids ?? []).includes(user.id)) return null;
  userCache.set(token, { at: Date.now(), id: user.id });
  return user.id;
}
function send(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}
function startApi() {
  http.createServer(async (req, res) => {
    const cors = { "Access-Control-Allow-Origin": APP_ORIGIN, "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", Vary: "Origin" };
    if (req.method === "OPTIONS") return send(res, 204, "", cors);
    const url = new URL(req.url, "http://hub");
    if (url.pathname === "/health") return send(res, 200, { ok: true, paired: !!state().token }, cors);
    const uid = await authorise(req);
    if (!uid) return send(res, 401, { error: "Sign in to Ojas to view this hub." }, cors);
    try {
      if (url.pathname === "/api/status") {
        return send(res, 200, { storage: storageCache.value ?? (await storage()), recording: settings.recording, vision: settings.vision, cameras: settings.cameras }, cors);
      }
      const allowed = new Set(settings.cameras.map((c) => c.external_id));
      let m = url.pathname.match(/^\/api\/recordings\/([a-z0-9_]+)$/);
      if (m && allowed.has(m[1])) {
        const after = Number(url.searchParams.get("after")), before = Number(url.searchParams.get("before"));
        const r = await fetch(`${FRIGATE}/api/${m[1]}/recordings?after=${after}&before=${before}`, { signal: AbortSignal.timeout(15_000) });
        return send(res, r.status, await r.text(), cors);
      }
      m = url.pathname.match(/^\/vod\/([a-z0-9_]+)\/start\/(\d+(?:\.\d+)?)\/end\/(\d+(?:\.\d+)?)\/(.+)$/);
      if (m && allowed.has(m[1])) {
        // HLS playlist and segments for playback, proxied from Frigate with the viewer's session checked above.
        const r = await fetch(`${FRIGATE}${url.pathname}`, { signal: AbortSignal.timeout(30_000) });
        res.writeHead(r.status, { ...cors, "Content-Type": r.headers.get("content-type") ?? "application/octet-stream", "Cache-Control": "private, max-age=60" });
        if (r.body) for await (const chunk of r.body) res.write(chunk);
        return res.end();
      }
      if (url.pathname === "/api/apply" && req.method === "POST") {
        // The app just changed a pause switch: fetch settings now instead of waiting a minute.
        await syncOnce();
        return send(res, 200, { ok: true }, cors);
      }
      return send(res, 404, { error: "Not found" }, cors);
    } catch (e) {
      return send(res, 502, { error: e.message }, cors);
    }
  }).listen(PORT, () => log(`local API on :${PORT}${PUBLIC_URL ? ` (shared privately as ${PUBLIC_URL})` : ""}`));
}

// ---------- Main ----------
async function loop(name, everyMs, fn) {
  let backoff = everyMs;
  for (;;) {
    try { await fn(); backoff = everyMs; } catch (e) {
      log(`${name} failed:`, e.message);
      if (e.status === 401) { log("Hub token rejected. Pair again: docker compose run --rm agent pair CODE"); await sleep(5 * 60_000); continue; }
      backoff = Math.min(backoff * 2, 5 * 60_000);
    }
    await sleep(backoff);
  }
}

async function main() {
  if (!SERVER) throw new Error("Set OJAS_SERVER in hub/.env");
  fs.mkdirSync(DATA, { recursive: true });
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === "pair") {
    const r = await cloud("pair", { code: arg, name: env("HUB_NAME", "Home hub"), version: VERSION }, null);
    saveState({ token: r.token, hub_id: r.hub_id, paired_at: new Date().toISOString() });
    log("Paired with Ojas. Start the hub with: docker compose up -d");
    return;
  }
  if (cmd === "probe") {
    for (const c of localCameras()) log(c.name, JSON.stringify(await probe(c)));
    return;
  }
  if (!state().token) { log("Not paired yet. Get a code in Ojas → Connected → Hub, then run: docker compose run --rm agent pair CODE"); await sleep(60_000); process.exit(1); }
  startMqtt();
  startApi();
  const night = () => { const h = new Date().getHours(); return h >= 23 || h < 6; };
  loop("sync", 60_000, syncOnce);
  loop("announce", 8_000, async () => { await announceOnce(); if (night() && !coachRuns.size) await sleep(22_000); });
  loop("events", 5_000, flushEvents);
  loop("motion", 10_000, motionOnce);
  loop("coach", 2_000, coachOnce);
}

main().catch((e) => { console.error(e); process.exit(1); });
