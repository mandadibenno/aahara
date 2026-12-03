// Real-world context endpoint.
// - Android app (device token): fetch places to geofence, send transitions and stillness.
// - Web app (signed in): manual check-in/out, ask questions, test the speaker, pairing codes.
import { HttpError, json, randomCode, readJson, serve, sha256Hex } from "../_shared/http.ts";
import { adminClient, hasConsent, requireConsent, requireUser } from "../_shared/supabase.ts";
import type { Admin } from "../_shared/supabase.ts";
import { applyTransition, ensureDefaultRules, hubFor, loadPerson } from "../_shared/context.ts";
import { answer } from "../_shared/answers.ts";
import { speakerSafe } from "../_shared/core/automation.ts";
import { lookBlocked, lookHome } from "../_shared/vision.ts";
import { CLOUD_VOICE, deliverCloud, refreshCloudSpeakers } from "../_shared/voice.ts";

const isJwt = (t: string) => t.split(".").length === 3;

interface DeviceBody {
  action?: string;
  events?: { place_id?: string; kind: string; occurred_at: string; accuracy_m?: number }[];
}

async function deviceRoute(req: Request, token: string, body: DeviceBody) {
  const a = adminClient();
  const { data: device } = await a.from("device_links").select("id, user_id, revoked_at").eq("token_hash", await sha256Hex(token)).maybeSingle();
  if (!device || device.revoked_at) throw new HttpError(401, "This phone is no longer linked. Pair it again from the app.");
  const userId: string = device.user_id;
  await a.from("device_links").update({ last_seen_at: new Date().toISOString() }).eq("id", device.id);
  const allowed = await hasConsent(a, userId, "location_tracking");
  const { data: ctx } = await a.from("user_context").select("location_paused").eq("user_id", userId).maybeSingle();
  const paused = !allowed || !!ctx?.location_paused;

  if (body.action === "places") {
    const { data: places } = paused ? { data: [] } : await a.from("places").select("id, name, kind, lat, lng, radius_m").eq("user_id", userId).eq("active", true).limit(90);
    return json(req, { tracking: !paused, reason: !allowed ? "Location consent is off in Ojas → Settings." : paused ? "Location tracking is paused." : null, places });
  }

  if (body.action === "events") {
    if (paused) return json(req, { accepted: 0, tracking: false });
    const events = (body.events ?? []).slice(0, 50);
    const results: unknown[] = [];
    for (const ev of events) {
      const at = Date.parse(ev.occurred_at);
      if (!Number.isFinite(at) || at > Date.now() + 120_000 || at < Date.now() - 7 * 86_400_000) { results.push({ ignored: "bad time" }); continue; }
      const occurred_at = new Date(at).toISOString();
      if (ev.kind === "still_start" || ev.kind === "still_end") {
        await a.from("location_events").insert({ user_id: userId, kind: ev.kind, occurred_at, device_id: device.id });
        await a.from("user_context").upsert({ user_id: userId, still_since: ev.kind === "still_start" ? occurred_at : null, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
        results.push({ ok: true });
        continue;
      }
      if (!["enter", "exit", "dwell"].includes(ev.kind) || !ev.place_id) { results.push({ ignored: "bad event" }); continue; }
      results.push(await applyTransition(a, userId, { place_id: ev.place_id, kind: ev.kind as "enter" | "exit" | "dwell", occurred_at, device_id: device.id, accuracy_m: ev.accuracy_m }));
    }
    return json(req, { accepted: events.length, results });
  }
  throw new HttpError(400, "Unknown action.");
}

async function manualVisit(a: Admin, userId: string, placeId: string, kind: "enter" | "exit") {
  const { data: place } = await a.from("places").select("id").eq("id", placeId).eq("user_id", userId).maybeSingle();
  if (!place) throw new HttpError(404, "Place not found.");
  if (kind === "enter") {
    // Leaving wherever you were first keeps the timeline tidy.
    const { data: open } = await a.from("place_visits").select("place_id").eq("user_id", userId).is("departed_at", null).neq("place_id", placeId);
    for (const o of open ?? []) await applyTransition(a, userId, { place_id: o.place_id, kind: "exit", occurred_at: new Date().toISOString() });
  }
  return applyTransition(a, userId, { place_id: placeId, kind, occurred_at: new Date().toISOString() });
}

serve(async (req) => {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const body = await readJson<DeviceBody & { place_id?: string; question?: string; text?: string; speaker?: boolean; exercise?: string; id?: string }>(req, 200_000);
  if (token && !isJwt(token)) return deviceRoute(req, token, body);

  const { user, admin: a } = await requireUser(req);
  switch (body.action) {
    case "seed_rules":
      await ensureDefaultRules(a, user.id);
      await loadPerson(a, user.id);
      return json(req, { ok: true });
    case "check_in":
    case "check_out":
      if (!body.place_id) throw new HttpError(400, "place_id is required.");
      return json(req, await manualVisit(a, user.id, body.place_id, body.action === "check_in" ? "enter" : "exit"));
    case "ask": {
      const q = (body.question ?? "").trim().slice(0, 300);
      if (!q) throw new HttpError(400, "Ask a question.");
      return json(req, await answer(a, user.id, q, { allowAi: true, forSpeaker: false }));
    }
    case "test_announcement": {
      const hub = await hubFor(a, user.id);
      if (!hub) throw new HttpError(409, "Connect your home hub first.");
      if (hub.alexa_provider === "none") throw new HttpError(409, "Choose how Alexa speaks in the hub settings first.");
      const text = (body.text ?? "Hello from Ojas. Your speaker is connected.").trim().slice(0, 200);
      if (!speakerSafe(text).ok) throw new HttpError(400, "Messages on shared speakers can't include personal health details.");
      const { data, error } = await a.from("announcements").insert({
        hub_id: hub.id, user_id: user.id, text, source: "Test", priority: "high", dedupe_key: `test:${crypto.randomUUID()}`,
      }).select("id").single();
      if (error) throw error;
      if (hub.alexa_provider === CLOUD_VOICE) {
        await deliverCloud(a, [hub.id]);
        const { data: r } = await a.from("announcements").select("status, reason").eq("id", data.id).single();
        return json(req, { queued: data.id, cloud: true, status: r?.status, reason: r?.reason });
      }
      return json(req, { queued: data.id, hub_online: hub.last_seen_at ? Date.now() - Date.parse(hub.last_seen_at) < 3 * 60_000 : false });
    }
    case "cloud_speakers": {
      const hub = await hubFor(a, user.id);
      if (!hub) throw new HttpError(409, "No home set up yet.");
      return json(req, await refreshCloudSpeakers(a, hub.id));
    }
    case "look_home": {
      await requireConsent(a, user.id, ["camera_vision", "ai_processing"]);
      return json(req, await lookHome(a, user.id));
    }
    case "coach_home_start": {
      await requireConsent(a, user.id, ["camera_vision"]);
      const exercise = String(body.exercise ?? "squat");
      if (!["squat", "pushup", "curl", "jumping_jack", "lunge"].includes(exercise)) throw new HttpError(400, "Unknown exercise.");
      const b = await lookBlocked(a, user.id, false);
      if ("reason" in b) throw new HttpError(409, b.reason);
      await a.from("vision_requests").update({ stop_requested: true }).eq("user_id", user.id).eq("kind", "coach").in("status", ["queued", "running"]);
      const { data, error } = await a.from("vision_requests").insert({ hub_id: b.hubId, user_id: user.id, kind: "coach", camera: b.camera, params: { exercise } }).select("id").single();
      if (error) throw error;
      return json(req, { id: data.id });
    }
    case "coach_home_stop": {
      await a.from("vision_requests").update({ stop_requested: true }).eq("id", String(body.id ?? "")).eq("user_id", user.id);
      return json(req, { ok: true });
    }
    case "hub_code": {
      const code = randomCode(8);
      const expires = new Date(Date.now() + 15 * 60_000).toISOString();
      const { error } = await a.from("hub_pairing_codes").insert({ code_hash: await sha256Hex(code), user_id: user.id, expires_at: expires });
      if (error) throw error;
      return json(req, { code: `${code.slice(0, 4)}-${code.slice(4)}`, expires_at: expires });
    }
    case "voice_code": {
      await requireConsent(a, user.id, ["voice_assistant"]);
      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
      await a.from("voice_link_codes").delete().eq("user_id", user.id);
      const { error } = await a.from("voice_link_codes").insert({ code, user_id: user.id, expires_at: new Date(Date.now() + 10 * 60_000).toISOString() });
      if (error) throw error;
      return json(req, { code, expires_in_minutes: 10 });
    }
    default:
      throw new HttpError(400, "Unknown action.");
  }
});
