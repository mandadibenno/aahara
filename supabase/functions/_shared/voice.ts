// Speaking on the Echo without the home laptop: the server claims queued announcements and sends
// them to Voice Monkey itself. The token is a server secret (VOICEMONKEY_TOKEN), never in the app.
import type { Admin } from "./supabase.ts";

export const CLOUD_VOICE = "voicemonkey_cloud";
const VM = "https://api-v3.voicemonkey.io";

type HubLite = { id: string; announcements_paused: boolean };

/** Hand out queued announcements. Claimed atomically: only rows this call moves from "queued" are
 *  returned, so two overlapping claims (hub, cloud, a retry) can never get the same one twice. */
export async function claimAnnouncements(a: Admin, hub: HubLite) {
  const { data: queued } = await a.from("announcements").select("id, text, lang, priority, speaker_ids").eq("hub_id", hub.id).eq("status", "queued")
    .gt("expires_at", new Date().toISOString()).order("created_at").limit(5);
  if (!queued?.length) return [];
  if (hub.announcements_paused) {
    await a.from("announcements").update({ status: "skipped", reason: "announcements paused" }).in("id", queued.map((q) => q.id)).eq("status", "queued");
    return [];
  }
  const { data: got } = await a.from("announcements").update({ status: "sending" }).in("id", queued.map((q) => q.id)).eq("status", "queued").select("id");
  return queued.filter((q) => (got ?? []).some((g) => g.id === q.id));
}

function token(): string | null {
  return Deno.env.get("VOICEMONKEY_TOKEN") || null;
}

async function vmAnnounce(tok: string, devices: string[], text: string, lang: string) {
  const res = await fetch(`${VM}/announce`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: tok, device: devices.length === 1 ? devices[0] : devices, speech: text, ...(lang === "hi" ? { language: "hi-IN" } : {}) }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))).error ?? res.status;
    throw new Error(err === "MONTHLY_QUOTA_EXCEEDED" ? "Voice Monkey monthly quota used up" : err === "THROTTLED" ? "Voice Monkey busy, will retry" : `Voice Monkey ${err}`);
  }
}

/** Speak everything queued for cloud-voice homes (all of them, or just the given ones). Returns how many were spoken. */
export async function deliverCloud(a: Admin, hubIds?: string[]): Promise<number> {
  let q = a.from("hubs").select("id, announcements_paused").eq("alexa_provider", CLOUD_VOICE);
  if (hubIds?.length) q = q.in("id", hubIds);
  const { data: hubs } = await q;
  const tok = token();
  let spoken = 0;
  for (const h of hubs ?? []) {
    const list = await claimAnnouncements(a, h);
    if (!list.length) continue;
    const { data: devs } = await a.from("hub_devices").select("id, external_id").eq("hub_id", h.id).eq("kind", "speaker").eq("enabled", true).eq("compatible", true);
    for (const m of list) {
      const speakers = (devs ?? []).filter((d) => !m.speaker_ids?.length || m.speaker_ids.includes(d.id));
      let reason: string | null = null, permanent = false;
      try {
        if (!tok) { permanent = true; throw new Error("Voice Monkey token isn't set on the server yet"); }
        if (!speakers.length) { permanent = true; throw new Error("no Echo switched on in Ojas"); }
        await vmAnnounce(tok, speakers.map((s) => s.external_id), m.text, m.lang);
        spoken++;
      } catch (e) {
        reason = (e instanceof Error ? e.message : "speaker error").slice(0, 300);
      }
      const { data: row } = await a.from("announcements").select("attempts").eq("id", m.id).single();
      const attempts = (row?.attempts ?? 0) + 1;
      await a.from("announcements").update(
        reason === null
          ? { status: "sent", sent_at: new Date().toISOString(), attempts, reason: null }
          : { status: permanent || attempts >= 3 ? "failed" : "queued", attempts, reason },
      ).eq("id", m.id);
    }
  }
  return spoken;
}

/** Speak right away if this home uses cloud voice (otherwise the hub collects it as before). */
export async function speakNowIfCloud(a: Admin, hub: { id: string; alexa_provider: string } | null) {
  if (hub?.alexa_provider !== CLOUD_VOICE) return;
  try { await deliverCloud(a, [hub.id]); } catch (e) { console.error("cloud voice failed", e instanceof Error ? e.message : e); }
}

/** The Echo devices on the Voice Monkey account, stored as this home's speakers (new ones start switched off). */
export async function refreshCloudSpeakers(a: Admin, hubId: string): Promise<{ found: number; error?: string }> {
  const tok = token();
  if (!tok) return { found: 0, error: "Voice Monkey token isn't set on the server yet." };
  const res = await fetch(`${VM}/devices`, { headers: { Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res?.ok) return { found: 0, error: res?.status === 401 ? "Voice Monkey rejected the token." : "Couldn't reach Voice Monkey." };
  const body = await res.json().catch(() => ({}));
  const list: Record<string, unknown>[] = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : Array.isArray(body?.devices) ? body.devices : [];
  const found = list.map((d) => ({ id: String(d.id ?? d.device_id ?? d.deviceId ?? ""), name: String(d.name ?? d.friendly_name ?? d.id ?? "Echo"), type: String(d.type ?? d.device_type ?? "") }))
    .filter((d) => d.id && (!d.type || /speaker/i.test(d.type)));
  const now = new Date().toISOString();
  for (const d of found) {
    const row = { hub_id: hubId, kind: "speaker", external_id: d.id.slice(0, 120), status: "online", compatible: true, compatibility_note: "Voice Monkey Speaker", last_seen_at: now };
    const { data: prev } = await a.from("hub_devices").select("id, verified_at").eq("hub_id", hubId).eq("kind", "speaker").eq("external_id", row.external_id).maybeSingle();
    if (prev) await a.from("hub_devices").update({ ...row, verified_at: prev.verified_at ?? now }).eq("id", prev.id);
    else await a.from("hub_devices").insert({ ...row, name: d.name.slice(0, 60), verified_at: now });
  }
  return { found: found.length };
}
