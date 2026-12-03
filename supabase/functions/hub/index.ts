// The home hub (the always-on laptop running Home Assistant, Frigate and the Ojas agent)
// talks to the cloud only through this endpoint, with its own hub token.
// No video is uploaded. Single snapshots arrive only for Gemini camera AI (presence checks on motion and
// Look now); they are passed to Gemini and dropped. Only text and labels are stored.
import { HttpError, json, randomToken, readJson, serve, sha256Hex } from "../_shared/http.ts";
import { adminClient, hasConsent } from "../_shared/supabase.ts";
import type { Admin } from "../_shared/supabase.ts";
import { handleEvent } from "../_shared/context.ts";
import { cameraGreeting, isArrival } from "../_shared/core/automation.ts";
import type { Purpose } from "../_shared/core/automation.ts";
import { currentPlan } from "../_shared/plans.ts";
import { describeSnapshot } from "../_shared/scene.ts";
import { claimAnnouncements, CLOUD_VOICE, speakNowIfCloud } from "../_shared/voice.ts";
import { localDate, zonedToUtc } from "../_shared/core/time.ts";

const PRESENCE_DAILY_CAP = 300; // Gemini camera checks per home per day

interface Body {
  id?: string;
  image_b64?: string;
  mime?: string;
  names?: string[];
  state?: string;
  camera?: string;
  at?: string;
  result?: Record<string, unknown>;
  error?: string;
  action?: string;
  code?: string;
  name?: string;
  version?: string;
  local_url?: string | null;
  status?: Record<string, unknown>;
  devices?: { kind: "camera" | "speaker"; external_id: string; name: string; status: string; compatible: boolean; compatibility_note?: string; capabilities?: Record<string, unknown> }[];
  events?: { external_id: string; camera: string; label: string; activity?: string; zone?: string; score?: number; started_at: string; ended_at?: string | null; person?: string | null }[];
  results?: { id: string; ok: boolean; reason?: string }[];
  speak_now?: boolean;
}

type Hub = { id: string; owner_id: string; household_id: string | null; vision_paused: boolean; recording_paused: boolean; announcements_paused: boolean; record_mode: string; retain_days: number; record_quality: string; alexa_provider: string; quiet_start: string; quiet_end: string; face_recognition: boolean; scene_ai: boolean };

async function members(a: Admin, hub: Hub): Promise<string[]> {
  if (!hub.household_id) return [hub.owner_id];
  const { data } = await a.from("household_members").select("user_id").eq("household_id", hub.household_id);
  return [...new Set([hub.owner_id, ...(data ?? []).map((m) => m.user_id)])];
}

/** A person seen on an approved camera: record it, and on an arrival run everyone's rules (greeting).
 *  Returns the greeting claimed for the hub to speak now (when it asked for that). */
async function sighting(a: Admin, h: Hub, cam: { id: string; room: string | null }, at: string, activity: string | null, source: string, speakNow: boolean) {
  const zone = (cam.room || "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 40) || null;
  // Greet only someone arriving: nobody seen in this room for the last half hour.
  const { data: last } = await a.from("home_events").select("started_at").eq("hub_id", h.id).eq("camera_id", cam.id).eq("label", "person")
    .lt("started_at", at).order("started_at", { ascending: false }).limit(1).maybeSingle();
  const arrival = isArrival(last?.started_at ?? null, at);
  await a.from("home_events").upsert({
    hub_id: h.id, camera_id: cam.id, external_id: `${source}-${cam.id}-${at.slice(0, 16)}`, label: "person",
    activity, zone, score: null, started_at: at, ended_at: null, person_user_id: null,
  }, { onConflict: "hub_id,external_id" });
  // Everyone's rules at once (the greeting is de-duplicated per household).
  if (arrival) await Promise.all((await members(a, h)).map((uid) => handleEvent(a, uid, { type: "camera.person", at, zone: zone ?? undefined })));
  if (arrival) await speakNowIfCloud(a, h);
  // Hand the greeting straight back so the hub speaks now, instead of on its next collection.
  const announcements = arrival && speakNow && h.alexa_provider !== CLOUD_VOICE ? await claimAnnouncements(a, h) : [];
  return { arrival, announcements };
}

/** Greetings the hub keeps on the laptop and speaks by itself if Ojas's server can't be reached:
 *  the owner's camera greeting rules (time window + wording with today's meals). No health details. */
async function savedGreetings(a: Admin, h: Hub): Promise<{ from: string; to: string; text: string; lang: string }[]> {
  const { data: rules } = await a.from("automation_rules").select("trigger, conditions, actions").eq("user_id", h.owner_id).eq("enabled", true).eq("trigger->>event", "camera.person");
  if (!rules?.length) return [];
  const [{ data: prof }, { data: uc }] = await Promise.all([
    a.from("profiles").select("timezone").eq("id", h.owner_id).maybeSingle(),
    a.from("user_context").select("voice_language").eq("user_id", h.owner_id).maybeSingle(),
  ]);
  const lang = (uc?.voice_language ?? "en") as "en" | "hi";
  const plan = await currentPlan(a, h.owner_id, localDate(new Date(), prof?.timezone ?? "Asia/Kolkata"));
  const meal = (slot: string) => plan?.content.meals.find((m) => m.slot === slot)?.title;
  const out: { from: string; to: string; text: string; lang: string }[] = [];
  for (const r of rules) {
    const say = (r.actions as { type: string; purpose: Purpose; text?: string }[]).find((x) => x.type === "announce");
    if (!say) continue;
    const win = (r.conditions as { type: string; from?: string; to?: string }[] ?? []).find((c) => c.type === "time_between");
    const extra: Record<string, string> = {};
    if (say.purpose === "morning_greeting" && meal("breakfast")) extra.breakfast = meal("breakfast")!;
    if (say.purpose === "welcome_home" && meal("dinner")) extra.dinner = meal("dinner")!;
    const text = say.text || cameraGreeting(say.purpose, lang, extra, new Date().toISOString());
    out.push({ from: win?.from ?? "00:00", to: win?.to ?? "23:59", text: text.slice(0, 300), lang });
  }
  return out;
}

/** Household members who opted in to face recognition, with the first name used in Frigate's face library. */
async function faceMembers(a: Admin, hub: Hub): Promise<{ user_id: string; name: string }[]> {
  if (!hub.face_recognition) return [];
  const out: { user_id: string; name: string }[] = [];
  for (const id of await members(a, hub)) {
    if (!(await hasConsent(a, id, "face_recognition"))) continue;
    const { data: p } = await a.from("profiles").select("display_name").eq("id", id).single();
    const name = (p?.display_name ?? "").trim().split(/\s+/)[0];
    if (name) out.push({ user_id: id, name });
  }
  return out;
}

/** Camera AI runs only when every person in the home has said yes. */
async function visionAllowed(a: Admin, hub: Hub): Promise<{ allowed: boolean; missing: number }> {
  const ids = await members(a, hub);
  let missing = 0;
  for (const id of ids) if (!(await hasConsent(a, id, "camera_vision"))) missing++;
  return { allowed: missing === 0, missing };
}

serve(async (req) => {
  const body = await readJson<Body>(req, 1_000_000);
  const a = adminClient();

  if (body.action === "pair") {
    const code = (body.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length !== 8) throw new HttpError(400, "Enter the 8-character code from Ojas → Connected → Hub.");
    const { data: claimed } = await a.from("hub_pairing_codes").update({ used_at: new Date().toISOString() })
      .eq("code_hash", await sha256Hex(code)).is("used_at", null).gt("expires_at", new Date().toISOString()).select("user_id").maybeSingle();
    if (!claimed) throw new HttpError(400, "That code is wrong or has expired.");
    const { data: hm } = await a.from("household_members").select("household_id").eq("user_id", claimed.user_id).maybeSingle();
    const token = randomToken(32);
    // One hub per owner: pairing again replaces the token (the old laptop stops working).
    const { data: existing } = await a.from("hubs").select("id").eq("owner_id", claimed.user_id).maybeSingle();
    const row = { owner_id: claimed.user_id, household_id: hm?.household_id ?? null, name: (body.name ?? "Home hub").slice(0, 40), token_hash: await sha256Hex(token), version: body.version?.slice(0, 40) ?? null, last_seen_at: new Date().toISOString() };
    const { data: hub, error } = existing
      ? await a.from("hubs").update(row).eq("id", existing.id).select("id").single()
      : await a.from("hubs").insert(row).select("id").single();
    if (error) throw error;
    return json(req, { hub_id: hub.id, token });
  }

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (token.length < 30) throw new HttpError(401, "Missing hub token.");
  const { data: hub } = await a.from("hubs").select("*").eq("token_hash", await sha256Hex(token)).maybeSingle();
  if (!hub) throw new HttpError(401, "This hub is not paired. Run the pairing step again.");
  const h = hub as Hub;

  switch (body.action) {
    case "sync": {
      // Heartbeat: status in, settings out.
      const update: Record<string, unknown> = { last_seen_at: new Date().toISOString() };
      if (body.status) update.status = body.status;
      if (body.version) update.version = body.version.slice(0, 40);
      if (body.local_url !== undefined) update.local_url = body.local_url && /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/.test(body.local_url) ? body.local_url : null;
      const { data: hm } = await a.from("household_members").select("household_id").eq("user_id", h.owner_id).maybeSingle();
      update.household_id = hm?.household_id ?? null;
      await a.from("hubs").update(update).eq("id", h.id);
      for (const d of (body.devices ?? []).slice(0, 40)) {
        const status = ["online", "offline", "incompatible", "pending"].includes(d.status) ? d.status : "pending";
        const { data: prev } = await a.from("hub_devices").select("id, verified_at").eq("hub_id", h.id).eq("kind", d.kind).eq("external_id", d.external_id.slice(0, 120)).maybeSingle();
        const row = {
          hub_id: h.id, kind: d.kind, external_id: d.external_id.slice(0, 120), status, compatible: !!d.compatible,
          compatibility_note: d.compatibility_note?.slice(0, 300) ?? null, capabilities: d.capabilities ?? {}, last_seen_at: new Date().toISOString(),
          verified_at: d.compatible ? prev?.verified_at ?? new Date().toISOString() : null,
        };
        if (prev) await a.from("hub_devices").update(row).eq("id", prev.id);
        else await a.from("hub_devices").insert({ ...row, name: d.name.slice(0, 60) });
      }
      const [{ data: devices }, vision] = await Promise.all([
        a.from("hub_devices").select("id, kind, external_id, name, room, enabled, approved_area, compatible").eq("hub_id", h.id),
        visionAllowed(a, h),
      ]);
      return json(req, {
        hub_id: h.id,
        member_ids: await members(a, h), // who may view recordings through the hub
        vision: { allowed: vision.allowed && !h.vision_paused, paused: h.vision_paused, consent_missing: vision.missing },
        recording: { paused: h.recording_paused, mode: h.record_mode, retain_days: h.retain_days, quality: h.record_quality },
        announcements: { paused: h.announcements_paused, provider: h.alexa_provider, quiet_start: String(h.quiet_start).slice(0, 5), quiet_end: String(h.quiet_end).slice(0, 5) },
        // Only cameras that passed the compatibility check, are switched on, and cover an approved common area.
        cameras: (devices ?? []).filter((d) => d.kind === "camera" && d.compatible && d.enabled && d.approved_area).map((d) => ({ id: d.id, external_id: d.external_id, name: d.name, room: d.room })),
        speakers: (devices ?? []).filter((d) => d.kind === "speaker" && d.compatible && d.enabled).map((d) => ({ id: d.id, external_id: d.external_id, name: d.name, room: d.room })),
        // Face recognition runs only in Frigate on the laptop, only for members who opted in.
        faces: { enabled: h.face_recognition && vision.allowed && !h.vision_paused, members: (await faceMembers(a, h)).map((m) => m.name) },
        scene_ai: h.scene_ai,
        greetings: await savedGreetings(a, h).catch(() => []),
      });
    }

    case "events": {
      const vision = await visionAllowed(a, h);
      if (!vision.allowed || h.vision_paused) return json(req, { accepted: 0, reason: "camera AI is paused or not consented" });
      const { data: cams } = await a.from("hub_devices").select("id, external_id, room, enabled, approved_area").eq("hub_id", h.id).eq("kind", "camera");
      const people = await members(a, h);
      const faces = await faceMembers(a, h);
      let accepted = 0;
      for (const ev of (body.events ?? []).slice(0, 50)) {
        const cam = (cams ?? []).find((c) => c.external_id === ev.camera);
        if (!cam || !cam.enabled || !cam.approved_area) continue;
        if (!["person", "motion", "activity"].includes(ev.label)) continue;
        const zone = (ev.zone || cam.room || "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 40) || null;
        // A recognised name counts only if it is an opted-in household member; anyone else stays "someone".
        const who = ev.person ? faces.find((m) => m.name.toLowerCase() === String(ev.person).toLowerCase()) : undefined;
        const { error } = await a.from("home_events").upsert({
          hub_id: h.id, camera_id: cam.id, external_id: ev.external_id.slice(0, 120), label: ev.label, activity: ev.activity?.slice(0, 40) ?? null,
          zone, score: ev.score ?? null, started_at: ev.started_at, ended_at: ev.ended_at ?? null, person_user_id: who?.user_id ?? null,
        }, { onConflict: "hub_id,external_id" });
        if (error) continue;
        accepted++;
        // New person sightings run each household member's camera rules (greetings are de-duplicated per household).
        if (ev.label === "person" && !ev.ended_at && Date.now() - Date.parse(ev.started_at) < 5 * 60_000) {
          // Recognised: run only that person's rules (greeting by name). Otherwise, everyone's rules, no name.
          for (const uid of who ? [who.user_id] : people) await handleEvent(a, uid, { type: "camera.person", at: ev.started_at, zone: zone ?? undefined, person: who?.name });
        }
      }
      return json(req, { accepted });
    }

    case "claim": {
      // Hand out queued announcements and vision requests (look now, home-camera workouts).
      const now = new Date().toISOString();
      const [announcements, { data: vq }, { data: stops }] = await Promise.all([
        h.alexa_provider === CLOUD_VOICE ? Promise.resolve([]) : claimAnnouncements(a, h),
        a.from("vision_requests").select("id, kind, camera, params").eq("hub_id", h.id).eq("status", "queued").gt("created_at", new Date(Date.now() - 2 * 60_000).toISOString()).order("created_at").limit(3),
        a.from("vision_requests").select("id").eq("hub_id", h.id).eq("status", "running").eq("stop_requested", true),
      ]);
      // Claim atomically: only rows this call moves from "queued" are handed out, so two overlapping
      // claims (or a restarted hub) can never get the same announcement or look request twice.
      let vision: typeof vq = [];
      if (vq?.length) {
        const { data: got } = await a.from("vision_requests").update({ status: "running", updated_at: now }).in("id", vq.map((q) => q.id)).eq("status", "queued").select("id");
        vision = vq.filter((q) => (got ?? []).some((g) => g.id === q.id));
      }
      return json(req, { announcements, vision, stop: (stops ?? []).map((x) => x.id) });
    }

    case "look_image": {
      // One snapshot in, text out. The image is passed to Gemini and then dropped; it is never stored.
      const { data: vr } = await a.from("vision_requests").select("id, user_id, status").eq("id", body.id ?? "").eq("hub_id", h.id).maybeSingle();
      if (!vr || vr.status !== "running") throw new HttpError(404, "Unknown or finished request.");
      if (!h.scene_ai || h.vision_paused) {
        await a.from("vision_requests").update({ status: "failed", error: "Scene descriptions are off.", updated_at: new Date().toISOString() }).eq("id", vr.id);
        return json(req, { ok: false });
      }
      const img = String(body.image_b64 ?? "");
      if (img.length < 1000 || img.length > 1_400_000) throw new HttpError(413, "Snapshot missing or too large.");
      const faces = await faceMembers(a, h);
      const names = (body.names ?? []).filter((n) => faces.some((m) => m.name.toLowerCase() === String(n).toLowerCase())).slice(0, 4);
      try {
        const r = await describeSnapshot(a, vr.user_id, img, body.mime === "image/png" ? "image/png" : "image/jpeg", names);
        await a.from("vision_requests").update({ status: "done", result: { ...r, names }, updated_at: new Date().toISOString() }).eq("id", vr.id);
        return json(req, { ok: true });
      } catch (e) {
        await a.from("vision_requests").update({ status: "failed", error: (e instanceof Error ? e.message : "AI error").slice(0, 300), updated_at: new Date().toISOString() }).eq("id", vr.id);
        return json(req, { ok: false });
      }
    }

    case "presence_local": {
      // The laptop's own person detector saw someone (no image leaves the laptop, no AI call here).
      const vision = await visionAllowed(a, h);
      if (!vision.allowed || h.vision_paused) return json(req, { arrival: false, reason: "camera detection is paused or not consented" });
      const { data: cam } = await a.from("hub_devices").select("id, room, enabled, approved_area").eq("hub_id", h.id).eq("kind", "camera").eq("external_id", String(body.camera ?? "")).maybeSingle();
      if (!cam?.enabled || !cam.approved_area) return json(req, { arrival: false, reason: "camera not approved" });
      const t0 = Date.now();
      const at = body.at && !Number.isNaN(Date.parse(body.at)) && Math.abs(Date.now() - Date.parse(body.at)) < 10 * 60_000 ? new Date(body.at).toISOString() : new Date().toISOString();
      const r = await sighting(a, h, cam, at, null, "local", body.speak_now === true);
      return json(req, { ...r, rules_ms: Date.now() - t0 });
    }

    case "presence_image": {
      // Motion on a camera: Gemini says whether someone is there. Replaces on-laptop object detection.
      // The image is dropped after the call; only "person, living room, 19:42" (and an activity) is kept.
      const vision = await visionAllowed(a, h);
      if (!vision.allowed || h.vision_paused || !h.scene_ai) return json(req, { people: 0, reason: "Gemini camera AI is off or paused" });
      const { data: cam } = await a.from("hub_devices").select("id, room, enabled, approved_area").eq("hub_id", h.id).eq("kind", "camera").eq("external_id", String(body.camera ?? "")).maybeSingle();
      if (!cam?.enabled || !cam.approved_area) return json(req, { people: 0, reason: "camera not approved" });
      const img = String(body.image_b64 ?? "");
      if (img.length < 1000 || img.length > 1_400_000) throw new HttpError(413, "Snapshot missing or too large.");
      // Daily cap kept here, not on the laptop: a hub restart must not reset it.
      const dayStart = zonedToUtc(localDate(new Date(), "Asia/Kolkata"), "00:00", "Asia/Kolkata").toISOString();
      const { count: usedToday } = await a.from("ai_usage").select("id", { count: "exact", head: true }).eq("user_id", h.owner_id).eq("task", "home_look").gte("created_at", dayStart);
      if ((usedToday ?? 0) >= PRESENCE_DAILY_CAP) return json(req, { people: 0, reason: `daily limit of ${PRESENCE_DAILY_CAP} camera checks reached`, capped: true });
      const t0 = Date.now();
      const r = await describeSnapshot(a, h.owner_id, img, body.mime === "image/png" ? "image/png" : "image/jpeg", []);
      const geminiMs = Date.now() - t0;
      const at = body.at && !Number.isNaN(Date.parse(body.at)) ? new Date(body.at).toISOString() : new Date().toISOString();
      const { arrival, announcements } = r.people > 0
        ? await sighting(a, h, cam, at, r.activities[0]?.slice(0, 40) ?? null, "gemini", body.speak_now === true)
        : { arrival: false, announcements: [] };
      // Timings let the hub log where a slow greeting spent its time.
      return json(req, { people: r.people, description: r.description, arrival, announcements, checks_today: (usedToday ?? 0) + 1, gemini_ms: geminiMs, rules_ms: Date.now() - t0 - geminiMs });
    }

    case "vision_result": {
      // Progress or the end of a home-camera workout (counts only).
      const { data: vr } = await a.from("vision_requests").select("id, user_id, kind, params, created_at").eq("id", body.id ?? "").eq("hub_id", h.id).maybeSingle();
      if (!vr) throw new HttpError(404, "Unknown request.");
      const status = ["running", "done", "failed", "stopped"].includes(String(body.state)) ? String(body.state) : "running";
      const result = (body.result ?? {}) as { reps?: number; feedback?: string; duration_s?: number };
      await a.from("vision_requests").update({ status, result, error: body.error?.slice(0, 300) ?? null, updated_at: new Date().toISOString() }).eq("id", vr.id);
      if (vr.kind === "coach" && (status === "done" || status === "stopped") && (result.reps ?? 0) > 0) {
        const exercise = String((vr.params as { exercise?: string }).exercise ?? "squat");
        await a.from("rep_sessions").insert({ user_id: vr.user_id, exercise, reps: Math.min(2000, Math.round(result.reps ?? 0)), duration_s: Math.min(14400, Math.round(result.duration_s ?? 0)), source: "home_camera", started_at: vr.created_at, feedback: result.feedback ? [result.feedback] : [] });
      }
      return json(req, { ok: true });
    }

    case "ack": {
      for (const r of (body.results ?? []).slice(0, 20)) {
        const { data: row } = await a.from("announcements").select("attempts").eq("id", r.id).eq("hub_id", h.id).maybeSingle();
        if (!row) continue;
        const attempts = row.attempts + 1;
        await a.from("announcements").update(
          r.ok
            ? { status: "sent", sent_at: new Date().toISOString(), attempts, reason: null }
            : { status: attempts >= 3 ? "failed" : "queued", attempts, reason: r.reason?.slice(0, 300) ?? "speaker error" },
        ).eq("id", r.id);
      }
      return json(req, { ok: true });
    }

    default:
      throw new HttpError(400, "Unknown action.");
  }
});
