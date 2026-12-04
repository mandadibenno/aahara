// Connected services (WHOOP, Oura) and sync history from every source. The app only reads these
// tables; connecting, syncing and disconnecting go through the connect Edge Function, which holds
// the tokens. A service is offered only when the server is set up for it.
import { useQuery } from "@tanstack/react-query";
import { SOURCE_LABEL } from "@core/wearables.ts";
import type { SourceId } from "@core/wearables.ts";
import { callFunction } from "./api.ts";
import { supabase } from "./supabase.ts";
import { useUserId } from "./hooks.ts";

export type ProviderId = "whoop" | "oura";
export interface ProviderOption { id: ProviderId; name: string; provides: string[] }
export interface Connection {
  id: string;
  provider: ProviderId;
  status: "active" | "needs_reauth" | "error";
  connected_at: string;
  last_sync_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
}
export interface SyncRun {
  id: string;
  source: SourceId;
  trigger: "device" | "connect" | "manual" | "scheduled";
  status: "ok" | "partial" | "error";
  started_at: string;
  records_in: number;
  stored: number;
  duplicates: number;
  lower_priority: number;
  dropped: number;
  error: string | null;
}
export interface SyncOutcome { status: "ok" | "partial" | "error" | "skipped"; message?: string; result?: { stored: number; duplicates: number } }

async function rows<T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data as T;
}

export function useProviders() {
  return useQuery({
    queryKey: ["connect_providers"],
    staleTime: 5 * 60_000,
    queryFn: async () => (await callFunction<{ providers: ProviderOption[] }>("connect", { action: "providers" })).providers,
  });
}

export function useConnections() {
  const uid = useUserId();
  return useQuery({
    queryKey: ["connections", uid],
    enabled: !!uid,
    queryFn: () => rows<Connection[]>(supabase.from("connections").select("id, provider, status, connected_at, last_sync_at, last_success_at, last_error").eq("user_id", uid)),
  });
}

export function useSyncRuns(limit = 20) {
  const uid = useUserId();
  return useQuery({
    queryKey: ["sync_runs", uid, limit],
    enabled: !!uid,
    queryFn: () => rows<SyncRun[]>(supabase.from("sync_runs").select("id, source, trigger, status, started_at, records_in, stored, duplicates, lower_priority, dropped, error").eq("user_id", uid).order("started_at", { ascending: false }).limit(limit)),
  });
}

/** Sends the browser to the service's own sign-in page; it comes back to /me/connections. */
export async function startConnect(provider: ProviderId): Promise<void> {
  const { url } = await callFunction<{ url: string }>("connect", { action: "start", provider, return_to: window.location.origin });
  window.location.assign(url);
}

export const syncNow = (provider: ProviderId) => callFunction<SyncOutcome>("connect", { action: "sync", provider });
export const disconnect = (provider: ProviderId, deleteData: boolean) =>
  callFunction<{ disconnected: boolean; revoked: boolean }>("connect", { action: "disconnect", provider, delete_data: deleteData });

export const sourceName = (s: string) => SOURCE_LABEL[s as SourceId] ?? s;

const TRIGGER: Record<SyncRun["trigger"], string> = { device: "From your phone", connect: "First sync", manual: "Sync now", scheduled: "Automatic" };
export const triggerLabel = (t: SyncRun["trigger"]) => TRIGGER[t] ?? t;

/** One line per run, only counts that happened. */
export function runSummary(r: SyncRun): string {
  if (r.status === "error" && !r.stored) return r.error ?? "Sync failed";
  const parts = [`${r.stored} saved`];
  if (r.duplicates) parts.push(`${r.duplicates} duplicate${r.duplicates === 1 ? "" : "s"} skipped`);
  if (r.lower_priority) parts.push(`${r.lower_priority} kept from a preferred source`);
  if (r.dropped) parts.push(`${r.dropped} out of range`);
  return parts.join(" · ");
}

/** The message after coming back from a service's sign-in page (?provider=…&result=…). */
export function returnMessage(provider: string | null, result: string | null): { tone: "good" | "warn" | "bad"; text: string } | null {
  if (!provider || !result) return null;
  const name = sourceName(provider);
  switch (result) {
    case "connected": return { tone: "good", text: `${name} is connected and the last 30 days are synced.` };
    case "connected_sync_failed": return { tone: "warn", text: `${name} is connected, but the first sync didn't finish. It will try again automatically, or tap Sync now.` };
    case "declined": return { tone: "warn", text: `You didn't allow access in ${name}, so nothing was connected.` };
    case "in_use": return { tone: "bad", text: `That ${name} account is already connected to another Ojas account. Disconnect it there first.` };
    default: return { tone: "bad", text: `Couldn't connect ${name}. Please try again.` };
  }
}

export const STATUS_LABEL: Record<Connection["status"], { text: string; tone: string }> = {
  active: { text: "Connected", tone: "good" },
  needs_reauth: { text: "Sign in again", tone: "warn" },
  error: { text: "Sync problem", tone: "bad" },
};
