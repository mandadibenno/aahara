// Network side of direct connections (WHOOP, Oura): OAuth token exchange and refresh, encrypted token
// storage, paginated API reads, and one sync run. Pure mapping and rules are in core/connectors.ts.
//
// Secrets: client ids and secrets (WHOOP_CLIENT_ID/SECRET, OURA_CLIENT_ID/SECRET) and TOKEN_ENC_KEY
// (32 random bytes, base64) live only in Edge Function secrets. Tokens are AES-GCM encrypted before
// they reach the database, and never leave the server.
import { HttpError, env, sha256Hex, randomToken } from "./http.ts";
import type { Admin } from "./supabase.ts";
import { hasConsent } from "./supabase.ts";
import { mapOura, mapWhoop, needsRefresh, PROVIDERS, syncWindow, tokenExpiresAt } from "./core/connectors.ts";
import type { ProviderId, ProviderInfo, SyncCursor } from "./core/connectors.ts";
import { droppedNote, validateIngest } from "./core/wearables.ts";
import type { IngestPayload } from "./core/wearables.ts";
import { isValidTimeZone } from "./core/time.ts";
import { recordRun, storeIngest } from "./ingest.ts";
import type { StoreResult } from "./ingest.ts";

export interface ConnectionRow {
  id: string;
  user_id: string;
  provider: ProviderId;
  status: "active" | "needs_reauth" | "error";
  cursor: SyncCursor | null;
  last_sync_at: string | null;
}

const USER_AGENT = "Ojas/1.0";

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

function clientCreds(p: ProviderInfo): { id: string; secret: string } | null {
  const id = Deno.env.get(`${p.env}_CLIENT_ID`) ?? "";
  const secret = Deno.env.get(`${p.env}_CLIENT_SECRET`) ?? "";
  return id && secret ? { id, secret } : null;
}

function b64decode(s: string): Uint8Array<ArrayBuffer> {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "=".repeat((4 - (t.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function b64url(b: Uint8Array): string {
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function encKeyBytes(): Uint8Array<ArrayBuffer> | null {
  const raw = Deno.env.get("TOKEN_ENC_KEY") ?? "";
  try {
    const b = b64decode(raw);
    return b.length === 32 ? b : null;
  } catch {
    return null;
  }
}

/** A provider is offered only when its client credentials and the token key are all set. */
export function configured(p: ProviderInfo): boolean {
  return clientCreds(p) != null && encKeyBytes() != null;
}

export function redirectUri(): string {
  return `${env("SUPABASE_URL").replace(/\/$/, "")}/functions/v1/connect-callback`;
}

// ---------------------------------------------------------------------------
// Token encryption (AES-256-GCM) and PKCE
// ---------------------------------------------------------------------------

async function aesKey(): Promise<CryptoKey> {
  const raw = encKeyBytes();
  if (!raw) throw new HttpError(500, "Server is missing configuration: TOKEN_ENC_KEY", "missing_config");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(), new TextEncoder().encode(text)));
  return `v1.${b64url(iv)}.${b64url(ct)}`;
}

export async function unseal(sealed: string): Promise<string> {
  const [v, iv, ct] = sealed.split(".");
  if (v !== "v1" || !iv || !ct) throw new Error("Unknown token format");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64decode(iv) }, await aesKey(), b64decode(ct));
  return new TextDecoder().decode(pt);
}

export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomToken(48);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return { verifier, challenge: b64url(digest) };
}

export const stateHash = (state: string) => sha256Hex(`oauth-state:${state}`);

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** The person has to sign in to the service again (revoked access, expired refresh token). */
export class ReauthError extends Error {}
/** The service asked us to slow down; try again on a later run. */
export class RateLimitError extends Error {}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

interface TokenResponse { access_token: string; refresh_token?: string; expires_in?: number; scope?: string }

async function tokenRequest(p: ProviderInfo, params: Record<string, string>): Promise<TokenResponse> {
  const creds = clientCreds(p);
  if (!creds) throw new HttpError(503, `${p.name} isn't set up on this server.`, "not_configured");
  const res = await fetch(p.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", "User-Agent": USER_AGENT },
    body: new URLSearchParams({ ...params, client_id: creds.id, client_secret: creds.secret }),
  });
  if (!res.ok) {
    await res.body?.cancel();
    if (res.status === 400 || res.status === 401) throw new ReauthError(`${p.name} needs you to sign in again.`);
    if (res.status === 429) throw new RateLimitError(`${p.name} asked Ojas to slow down.`);
    throw new Error(`${p.name} token request failed (${res.status})`);
  }
  const t = await res.json() as TokenResponse;
  if (!t?.access_token) throw new Error(`${p.name} token response had no access token`);
  return t;
}

export function exchangeCode(p: ProviderInfo, code: string, verifier: string): Promise<TokenResponse> {
  return tokenRequest(p, { grant_type: "authorization_code", code, redirect_uri: redirectUri(), code_verifier: verifier });
}

export async function saveTokens(a: Admin, connectionId: string, t: TokenResponse, previousRefresh?: string | null): Promise<void> {
  const refresh = t.refresh_token ?? previousRefresh ?? null;
  const { error } = await a.from("connection_tokens").upsert({
    connection_id: connectionId,
    access_token: await seal(t.access_token),
    refresh_token: refresh ? await seal(refresh) : null,
    expires_at: tokenExpiresAt(Date.now(), t.expires_in),
    updated_at: new Date().toISOString(),
  }, { onConflict: "connection_id" });
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------

export class ProviderApi {
  private access = "";
  private refreshToken: string | null = null;
  private expiresAt: string | null = null;
  /** Endpoints the person chose not to share (403); synced as empty. */
  readonly notShared: string[] = [];

  constructor(private a: Admin, private connectionId: string, readonly p: ProviderInfo) {}

  static async forConnection(a: Admin, connectionId: string, p: ProviderInfo): Promise<ProviderApi> {
    const api = new ProviderApi(a, connectionId, p);
    const { data, error } = await a.from("connection_tokens").select("access_token, refresh_token, expires_at").eq("connection_id", connectionId).maybeSingle();
    if (error) throw error;
    if (!data) throw new ReauthError(`${p.name} needs you to sign in again.`);
    api.access = await unseal(data.access_token);
    api.refreshToken = data.refresh_token ? await unseal(data.refresh_token) : null;
    api.expiresAt = data.expires_at;
    return api;
  }

  /** A fresh client from a just-exchanged token (before the connection row exists). */
  static fromToken(a: Admin, p: ProviderInfo, t: TokenResponse): ProviderApi {
    const api = new ProviderApi(a, "", p);
    api.access = t.access_token;
    api.refreshToken = t.refresh_token ?? null;
    api.expiresAt = tokenExpiresAt(Date.now(), t.expires_in);
    return api;
  }

  async refresh(): Promise<void> {
    if (!this.refreshToken) throw new ReauthError(`${this.p.name} needs you to sign in again.`);
    const params: Record<string, string> = { grant_type: "refresh_token", refresh_token: this.refreshToken };
    if (this.p.refreshScope) params.scope = this.p.refreshScope;
    const t = await tokenRequest(this.p, params);
    // Both services make the old refresh token unusable, so the new one is saved before anything else.
    if (this.connectionId) await saveTokens(this.a, this.connectionId, t, this.refreshToken);
    this.access = t.access_token;
    this.refreshToken = t.refresh_token ?? this.refreshToken;
    this.expiresAt = tokenExpiresAt(Date.now(), t.expires_in);
  }

  async request(url: string, init: RequestInit = {}, retried = false): Promise<Response> {
    if (needsRefresh(this.expiresAt, Date.now()) && this.refreshToken) await this.refresh();
    const res = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${this.access}`, Accept: "application/json", "User-Agent": USER_AGENT, ...(init.headers ?? {}) },
    });
    if (res.status === 401 && !retried) {
      await res.body?.cancel();
      await this.refresh();
      return this.request(url, init, true);
    }
    if (res.status === 401) {
      await res.body?.cancel();
      throw new ReauthError(`${this.p.name} needs you to sign in again.`);
    }
    if (res.status === 429) {
      await res.body?.cancel();
      throw new RateLimitError(`${this.p.name} asked Ojas to slow down.`);
    }
    return res;
  }

  /** Tells the service to forget this access (WHOOP: DELETE user/access; Oura: revoke URL). */
  async revoke(): Promise<boolean> {
    const res = this.p.id === "whoop"
      ? await this.request(`${this.p.apiBase}/user/access`, { method: "DELETE" })
      : await this.request(`https://api.ouraring.com/oauth/revoke?${new URLSearchParams({ access_token: this.access })}`);
    await res.body?.cancel();
    return res.ok;
  }

  async getJson<T>(path: string, params: Record<string, string> = {}): Promise<T | null> {
    const q = new URLSearchParams(params).toString();
    const res = await this.request(`${this.p.apiBase}${path}${q ? `?${q}` : ""}`);
    if (res.status === 403) {
      await res.body?.cancel();
      this.notShared.push(path);
      return null;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`${this.p.name} ${path} failed (${res.status})`);
    }
    return await res.json() as T;
  }

  /** Follows next_token pages (WHOOP: records + nextToken; Oura: data + next_token). At most 40 pages. */
  async list<T>(path: string, params: Record<string, string>): Promise<T[]> {
    const out: T[] = [];
    let next: string | null = null;
    for (let page = 0; page < 40; page++) {
      const q: Record<string, string> = { ...params };
      if (next) q[this.p.id === "whoop" ? "nextToken" : "next_token"] = next;
      const body = await this.getJson<{ records?: T[]; data?: T[]; next_token?: string | null }>(path, q);
      if (!body) break;
      out.push(...((this.p.id === "whoop" ? body.records : body.data) ?? []));
      next = body.next_token || null;
      if (!next) break;
    }
    return out;
  }
}

/** The service's own id for the account, so one account can't be linked to two people. */
export async function externalUserId(api: ProviderApi): Promise<string | null> {
  if (api.p.id === "whoop") {
    const b = await api.getJson<{ user_id?: number | string }>("/user/profile/basic");
    return b?.user_id != null ? String(b.user_id) : null;
  }
  const b = await api.getJson<{ id?: string }>("/personal_info");
  return b?.id ? String(b.id) : null;
}

async function fetchPayload(api: ProviderApi, win: { start: string; end: string }): Promise<IngestPayload> {
  if (api.p.id === "whoop") {
    const q = { start: win.start, end: win.end, limit: "25" };
    const [sleep, recovery, workout, cycle] = [
      await api.list<never>("/activity/sleep", q),
      await api.list<never>("/recovery", q),
      await api.list<never>("/activity/workout", q),
      await api.list<never>("/cycle", q),
    ];
    return mapWhoop({ sleep, recovery, workout, cycle });
  }
  const q = { start_date: win.start.slice(0, 10), end_date: new Date(Date.parse(win.end) + 86_400_000).toISOString().slice(0, 10) };
  const get = (path: string) => api.list<never>(path, q);
  return mapOura({
    daily_activity: await get("/daily_activity"),
    sleep: await get("/sleep"),
    daily_readiness: await get("/daily_readiness"),
    daily_sleep: await get("/daily_sleep"),
    daily_spo2: await get("/daily_spo2"),
    workout: await get("/workout"),
  });
}

export type SyncTrigger = "connect" | "manual" | "scheduled";
export interface SyncOutcome { status: "ok" | "partial" | "error" | "skipped"; result?: StoreResult; message?: string }

/**
 * One sync of one connection. The caller must already hold the connection's sync lock
 * (claim_connection_sync / claim_due_connections); it's released here.
 */
export async function syncConnection(a: Admin, conn: ConnectionRow, trigger: SyncTrigger): Promise<SyncOutcome> {
  const p = PROVIDERS[conn.provider];
  const started = new Date().toISOString();
  const release = (fields: Record<string, unknown>) =>
    a.from("connections").update({ ...fields, sync_started_at: null }).eq("id", conn.id).then((r) => { if (r.error) console.error("connection update failed", r.error); });

  if (!configured(p)) {
    await release({});
    return { status: "skipped", message: `${p.name} isn't set up on this server.` };
  }
  if (!(await hasConsent(a, conn.user_id, "wearable_sync"))) {
    await release({});
    return { status: "skipped", message: "Wearable sync is turned off in your privacy settings." };
  }

  const win = syncWindow(conn.cursor, new Date());
  try {
    const api = await ProviderApi.forConnection(a, conn.id, p);
    const raw = await fetchPayload(api, win);
    const { data: prof } = await a.from("profiles").select("timezone").eq("id", conn.user_id).maybeSingle();
    const tz = prof?.timezone && isValidTimeZone(prof.timezone) ? prof.timezone : "Asia/Kolkata";
    const parsed = validateIngest({ ...raw, timezone: tz }, p.id);
    if (!parsed.ok) throw new Error(parsed.errors.join(" "));
    const result = await storeIngest(a, conn.user_id, parsed.data, { source: p.id, tz });
    const notes: string[] = [];
    if (api.notShared.length) notes.push(`Not shared from ${p.name}: ${api.notShared.map((x) => x.replace(/^\/(activity\/)?/, "").replace(/_/g, " ")).join(", ")}`);
    if (parsed.dropped.length) notes.push(droppedNote(parsed.dropped.length));
    const status = notes.length ? "partial" : "ok";
    const now = new Date().toISOString();
    await release({ status: "active", last_sync_at: now, last_success_at: now, cursor: { synced_to: win.end }, last_error: notes.join(". ").slice(0, 300) || null });
    await recordRun(a, { user_id: conn.user_id, source: p.id, trigger, status, started_at: started, window_start: win.start, window_end: win.end, result, dropped: parsed.dropped.length, error: notes.join(". ") || null });
    return { status, result, message: notes.join(". ") || undefined };
  } catch (e) {
    const now = new Date().toISOString();
    let message: string;
    if (e instanceof ReauthError) {
      message = e.message;
      await release({ status: "needs_reauth", last_sync_at: now, last_error: message });
    } else if (e instanceof RateLimitError) {
      message = `${e.message} It will try again later.`;
      await release({ last_sync_at: now, last_error: message });
    } else {
      console.error(`${p.id} sync failed`, e);
      message = `Couldn't reach ${p.name} this time. It will try again later.`;
      await release({ status: "error", last_sync_at: now, last_error: message });
    }
    await recordRun(a, { user_id: conn.user_id, source: p.id, trigger, status: "error", started_at: started, window_start: win.start, window_end: win.end, error: message });
    return { status: "error", message };
  }
}

/** Best effort: tells the service to forget Ojas's access. Disconnecting here never depends on it. */
export async function revokeAtProvider(a: Admin, connectionId: string, p: ProviderInfo): Promise<boolean> {
  try {
    return await (await ProviderApi.forConnection(a, connectionId, p)).revoke();
  } catch (e) {
    console.error(`${p.id} revoke failed`, e);
    return false;
  }
}

/** Removes everything imported from a service. Data from your phone and what you typed stay. */
export async function deleteImported(a: Admin, userId: string, provider: ProviderId): Promise<void> {
  const results = await Promise.all([
    a.from("wearable_daily").delete().eq("user_id", userId).eq("source", provider),
    a.from("sleep_sessions").delete().eq("user_id", userId).like("external_id", `${provider}-%`),
    a.from("exercise_sessions").delete().eq("user_id", userId).like("external_id", `${provider}-%`),
    a.from("vitals").delete().eq("user_id", userId).eq("source", provider),
  ]);
  for (const r of results) if (r.error) throw r.error;
}
