// Data for places, modes, the home hub, Alexa and automations. Row Level Security decides visibility.
import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase.ts";
import { callFunction } from "./api.ts";
import { useUserId } from "./hooks.ts";
import type { Rule } from "@core/automation.ts";

export type PlaceKind = "home" | "office" | "gym" | "supermarket" | "custom";
export interface Place { id: string; name: string; kind: PlaceKind; lat: number; lng: number; radius_m: number; active: boolean }
export interface Visit { id: string; place_id: string; arrived_at: string; departed_at: string | null; source: string; corrected: boolean; note: string | null; places?: { name: string; kind: PlaceKind } | null }
export interface UserContext { user_id: string; mode: "none" | "home" | "office" | "gym" | "away"; mode_since: string | null; place_id: string | null; location_paused: boolean; announcements_paused: boolean; office_focus: boolean; voice_language: "en" | "hi"; cooldown_minutes: number }
export interface Hub {
  id: string; owner_id: string; name: string; local_url: string | null; alexa_provider: "none" | "alexa_media" | "voicemonkey" | "voicemonkey_cloud";
  recording_paused: boolean; vision_paused: boolean; announcements_paused: boolean; record_mode: "continuous" | "events" | "off";
  retain_days: number; record_quality: "main" | "sub"; quiet_start: string; quiet_end: string; last_seen_at: string | null; version: string | null;
  face_recognition: boolean; scene_ai: boolean;
  brief_morning_enabled: boolean; brief_morning_at: string; brief_evening_enabled: boolean; brief_evening_at: string;
  status: { frigate?: boolean; home_assistant?: boolean | null; mqtt?: boolean; gpu?: boolean; voice?: string | null; storage?: { total_bytes: number; free_bytes: number; recordings_bytes: number } | null };
}
export interface HubDevice { id: string; hub_id: string; kind: "camera" | "speaker"; external_id: string; name: string; room: string | null; status: "online" | "offline" | "incompatible" | "pending"; compatible: boolean; compatibility_note: string | null; enabled: boolean; approved_area: boolean; last_seen_at: string | null }
export interface Announcement { id: string; text: string; status: string; reason: string | null; source: string; ai_generated: boolean; created_at: string; sent_at: string | null }
export interface RuleRow extends Rule { id: string; last_run_at: string | null; created_at: string }
export interface RunRow { id: string; rule_name: string; trigger_event: string; outcome: "done" | "skipped" | "failed"; reason: string | null; details: { actions?: string[] }; created_at: string }

async function rows<T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data as T;
}

export const hubOnline = (h: Hub | null | undefined) => !!h?.last_seen_at && Date.now() - Date.parse(h.last_seen_at) < 3 * 60_000;

export function usePlaces() {
  const uid = useUserId();
  return useQuery({ queryKey: ["places", uid], enabled: !!uid, queryFn: () => rows<Place[]>(supabase.from("places").select("*").eq("user_id", uid).order("created_at")) });
}

export function useVisits(fromIso: string, toIso: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["visits", uid, fromIso, toIso],
    enabled: !!uid,
    queryFn: () => rows<Visit[]>(supabase.from("place_visits").select("*, places(name, kind)").eq("user_id", uid).lt("arrived_at", toIso)
      .or(`departed_at.is.null,departed_at.gt.${fromIso}`).order("arrived_at")),
  });
}

export function usePlaceTime(fromIso: string, toIso: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["place_time", uid, fromIso, toIso],
    enabled: !!uid,
    queryFn: () => rows<{ place_id: string; name: string; kind: PlaceKind; visits: number; minutes: number }[]>(supabase.rpc("place_time", { p_from: fromIso, p_to: toIso })),
  });
}

export function useUserContext() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["user_context", uid],
    enabled: !!uid,
    queryFn: async () => {
      const ctx = await rows<UserContext | null>(supabase.from("user_context").select("*").eq("user_id", uid).maybeSingle());
      if (ctx) return ctx;
      await supabase.from("user_context").insert({ user_id: uid });
      return rows<UserContext>(supabase.from("user_context").select("*").eq("user_id", uid).single());
    },
  });
}

export function useHub() {
  const uid = useUserId();
  return useQuery({ queryKey: ["hub", uid], enabled: !!uid, refetchInterval: 60_000, queryFn: () => rows<Hub | null>(supabase.from("hubs").select("*").limit(1).maybeSingle()) });
}

export function useHubDevices(hubId: string | undefined) {
  return useQuery({ queryKey: ["hub_devices", hubId], enabled: !!hubId, queryFn: () => rows<HubDevice[]>(supabase.from("hub_devices").select("*").eq("hub_id", hubId).order("kind").order("name")) });
}

export function useAnnouncements(hubId: string | undefined) {
  return useQuery({ queryKey: ["announcements", hubId], enabled: !!hubId, queryFn: () => rows<Announcement[]>(supabase.from("announcements").select("*").eq("hub_id", hubId).order("created_at", { ascending: false }).limit(40)) });
}

export function useHomeEvents(hubId: string | undefined, fromIso: string) {
  return useQuery({
    queryKey: ["home_events", hubId, fromIso],
    enabled: !!hubId,
    queryFn: () => rows<{ id: string; label: string; zone: string | null; started_at: string; ended_at: string | null; hub_devices: { name: string } | null }[]>(
      supabase.from("home_events").select("id, label, zone, started_at, ended_at, hub_devices(name)").eq("hub_id", hubId).gte("started_at", fromIso).order("started_at", { ascending: false }).limit(100)),
  });
}

export function useRules() {
  const uid = useUserId();
  return useQuery({ queryKey: ["rules", uid], enabled: !!uid, queryFn: () => rows<RuleRow[]>(supabase.from("automation_rules").select("*").eq("user_id", uid).order("created_at")) });
}

export function useRuns() {
  const uid = useUserId();
  return useQuery({ queryKey: ["runs", uid], enabled: !!uid, queryFn: () => rows<RunRow[]>(supabase.from("automation_runs").select("*").eq("user_id", uid).order("created_at", { ascending: false }).limit(60)) });
}

export function useVoiceLinked() {
  const uid = useUserId();
  return useQuery({ queryKey: ["voice_links", uid], enabled: !!uid, queryFn: () => rows<{ alexa_user_id: string; linked_at: string }[]>(supabase.from("voice_links").select("alexa_user_id, linked_at").eq("user_id", uid)) });
}

export function useRepSessions() {
  const uid = useUserId();
  return useQuery({ queryKey: ["rep_sessions", uid], enabled: !!uid, queryFn: () => rows<{ id: string; exercise: string; reps: number; duration_s: number; started_at: string }[]>(supabase.from("rep_sessions").select("id, exercise, reps, duration_s, started_at").eq("user_id", uid).order("started_at", { ascending: false }).limit(20)) });
}

export const contextCall = <T>(action: string, body: Record<string, unknown> = {}) => callFunction<T>("context", { action, ...body });

export interface AnswerResult { confirmed: string[]; interpretation: string | null; range: { label: string } }

/** Asks the hub (over its private HTTPS address) with the signed-in user's session. */
export async function hubFetch(hub: Hub, path: string, init: RequestInit = {}): Promise<Response> {
  if (!hub.local_url) throw new Error("The hub has no private address yet. Set up Tailscale on the laptop (see Home hub setup).");
  const { data } = await supabase.auth.getSession();
  return fetch(`${hub.local_url}${path}`, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${data.session?.access_token ?? ""}` } });
}
