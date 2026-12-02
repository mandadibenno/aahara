// On-demand home vision. The hub takes one snapshot, describes it with a vision model running on
// the laptop's GPU, and returns only text. Images never reach the cloud or any AI service.
import { hasConsent } from "./supabase.ts";
import type { Admin } from "./supabase.ts";
import { hubFor } from "./context.ts";

export interface LookResult { ok: boolean; text: string; at?: string; people?: number; names?: string[] }

async function householdIds(a: Admin, hub: { id: string }): Promise<string[]> {
  const { data: h } = await a.from("hubs").select("owner_id, household_id").eq("id", hub.id).single();
  if (!h) return [];
  if (!h.household_id) return [h.owner_id];
  const { data } = await a.from("household_members").select("user_id").eq("household_id", h.household_id);
  return [...new Set([h.owner_id, ...(data ?? []).map((m) => m.user_id)])];
}

/** Why the hub can't look right now, or null if it can. */
export async function lookBlocked(a: Admin, userId: string, needsSceneAi = true): Promise<{ reason: string } | { hubId: string; camera: string }> {
  const hub = await hubFor(a, userId);
  if (!hub) return { reason: "Home cameras aren't set up." };
  const { data: h } = await a.from("hubs").select("vision_paused, scene_ai, last_seen_at").eq("id", hub.id).single();
  if (!h?.last_seen_at || Date.now() - Date.parse(h.last_seen_at) > 3 * 60_000) return { reason: "The home hub is offline right now." };
  if (h.vision_paused) return { reason: "Camera AI is paused." };
  if (needsSceneAi && !h.scene_ai) return { reason: "Look now is switched off in Cameras settings." };
  for (const id of await householdIds(a, hub)) if (!(await hasConsent(a, id, "camera_vision"))) return { reason: "Not everyone at home has agreed to camera AI yet." };
  const { data: cams } = await a.from("hub_devices").select("external_id, status").eq("hub_id", hub.id).eq("kind", "camera").eq("enabled", true).eq("approved_area", true);
  const cam = (cams ?? []).find((c) => c.status === "online") ?? cams?.[0];
  if (!cam) return { reason: "No camera is switched on." };
  return { hubId: hub.id, camera: cam.external_id };
}

/** Queues a look request and waits (up to ~30 s) for the hub's text description. */
export async function lookHome(a: Admin, userId: string): Promise<LookResult> {
  const b = await lookBlocked(a, userId);
  if ("reason" in b) return { ok: false, text: b.reason };
  const { data: req, error } = await a.from("vision_requests").insert({ hub_id: b.hubId, user_id: userId, kind: "look", camera: b.camera }).select("id").single();
  if (error || !req) return { ok: false, text: "Couldn't ask the home hub." };
  const deadline = Date.now() + 32_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    const { data: row } = await a.from("vision_requests").select("status, result, error, updated_at").eq("id", req.id).single();
    if (row?.status === "done") {
      const r = row.result as { description?: string; people?: number; names?: string[] };
      return { ok: true, text: r.description ?? "Nothing to report.", at: row.updated_at, people: r.people, names: r.names };
    }
    if (row?.status === "failed") return { ok: false, text: row.error ?? "The hub couldn't look right now." };
  }
  await a.from("vision_requests").update({ status: "failed", error: "timed out" }).eq("id", req.id).eq("status", "queued");
  return { ok: false, text: "The home hub didn't answer in time. It may be busy; try again in a minute." };
}
