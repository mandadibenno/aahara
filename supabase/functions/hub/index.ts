// The home hub (the always-on laptop running Home Assistant, Frigate and the Ojas agent)
// talks to the cloud only through this endpoint, with its own hub token.
// It never uploads video or images: only device status, storage numbers and detection events.
import { HttpError, json, randomToken, readJson, serve, sha256Hex } from "../_shared/http.ts";
import { adminClient, hasConsent } from "../_shared/supabase.ts";
import type { Admin } from "../_shared/supabase.ts";
import { handleEvent } from "../_shared/context.ts";

interface Body {
  action?: string;
  code?: string;
  name?: string;
  version?: string;
  local_url?: string | null;
  status?: Record<string, unknown>;
  devices?: { kind: "camera" | "speaker"; external_id: string; name: string; status: string; compatible: boolean; compatibility_note?: string; capabilities?: Record<string, unknown> }[];
  events?: { external_id: string; camera: string; label: string; activity?: string; zone?: string; score?: number; started_at: string; ended_at?: string | null }[];
  results?: { id: string; ok: boolean; reason?: string }[];
}

type Hub = { id: string; owner_id: string; household_id: string | null; vision_paused: boolean; recording_paused: boolean; announcements_paused: boolean; record_mode: string; retain_days: number; record_quality: string; alexa_provider: string; quiet_start: string; quiet_end: string };

async function members(a: Admin, hub: Hub): Promise<string[]> {
  if (!hub.household_id) return [hub.owner_id];
  const { data } = await a.from("household_members").select("user_id").eq("household_id", hub.household_id);
  return [...new Set([hub.owner_id, ...(data ?? []).map((m) => m.user_id)])];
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
      });
    }

    case "events": {
      const vision = await visionAllowed(a, h);
      if (!vision.allowed || h.vision_paused) return json(req, { accepted: 0, reason: "camera AI is paused or not consented" });
      const { data: cams } = await a.from("hub_devices").select("id, external_id, room, enabled, approved_area").eq("hub_id", h.id).eq("kind", "camera");
      const people = await members(a, h);
      let accepted = 0;
      for (const ev of (body.events ?? []).slice(0, 50)) {
        const cam = (cams ?? []).find((c) => c.external_id === ev.camera);
        if (!cam || !cam.enabled || !cam.approved_area) continue;
        if (!["person", "motion", "activity"].includes(ev.label)) continue;
        const zone = (ev.zone || cam.room || "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 40) || null;
        const { error } = await a.from("home_events").upsert({
          hub_id: h.id, camera_id: cam.id, external_id: ev.external_id.slice(0, 120), label: ev.label, activity: ev.activity?.slice(0, 40) ?? null,
          zone, score: ev.score ?? null, started_at: ev.started_at, ended_at: ev.ended_at ?? null,
        }, { onConflict: "hub_id,external_id" });
        if (error) continue;
        accepted++;
        // New person sightings run each household member's camera rules (greetings are de-duplicated per household).
        if (ev.label === "person" && !ev.ended_at && Date.now() - Date.parse(ev.started_at) < 5 * 60_000) {
          for (const uid of people) await handleEvent(a, uid, { type: "camera.person", at: ev.started_at, zone: zone ?? undefined });
        }
      }
      return json(req, { accepted });
    }

    case "claim": {
      // Hand out queued announcements (oldest first) and mark them as sending.
      const now = new Date().toISOString();
      const { data: queued } = await a.from("announcements").select("id, text, lang, priority, speaker_ids").eq("hub_id", h.id).eq("status", "queued").gt("expires_at", now).order("created_at").limit(5);
      if (!queued?.length) return json(req, { announcements: [] });
      if (h.announcements_paused) {
        await a.from("announcements").update({ status: "skipped", reason: "announcements paused" }).in("id", queued.map((q) => q.id));
        return json(req, { announcements: [] });
      }
      await a.from("announcements").update({ status: "sending" }).in("id", queued.map((q) => q.id));
      return json(req, { announcements: queued });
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
