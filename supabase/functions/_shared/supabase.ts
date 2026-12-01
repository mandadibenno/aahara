// Supabase clients and request authentication.
import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { env, HttpError, timingSafeEqual } from "./http.ts";

export type Admin = SupabaseClient;

function namedKey(jsonVar: string, legacyVar: string): string {
  const raw = Deno.env.get(jsonVar);
  if (raw) {
    try {
      const key = JSON.parse(raw)?.default;
      if (typeof key === "string" && key) return key;
    } catch {
      /* fall through to the legacy key */
    }
  }
  return env(legacyVar);
}

/** Secret key (bypasses RLS). Prefers the new sb_secret_ key, falls back to the legacy service-role key. */
export const secretKey = () => namedKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
export const publishableKey = () => namedKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");

let admin: Admin | null = null;
export function adminClient(): Admin {
  admin ??= createClient(env("SUPABASE_URL"), secretKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return admin;
}

export interface Authed {
  user: User;
  token: string;
  /** Client acting as the user: every query is limited by Row Level Security. */
  client: SupabaseClient;
  admin: Admin;
}

export async function requireUser(req: Request): Promise<Authed> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Please sign in.");
  const a = adminClient();
  const { data, error } = await a.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Your session has expired. Please sign in again.");
  const client = createClient(env("SUPABASE_URL"), publishableKey(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return { user: data.user, token, client, admin: a };
}

export async function hasConsent(a: Admin, userId: string, kind: string): Promise<boolean> {
  const { data, error } = await a.rpc("has_consent", { p_user: userId, p_kind: kind });
  if (error) throw error;
  return data === true;
}

const CONSENT_LABEL: Record<string, string> = {
  health_data: "storing health data",
  ai_processing: "AI analysis",
  wearable_sync: "wearable sync",
  partner_sharing: "partner sharing",
};

export async function requireConsent(a: Admin, userId: string, kinds: string[]): Promise<void> {
  for (const k of kinds) {
    if (!(await hasConsent(a, userId, k))) {
      throw new HttpError(403, `Turn on consent for ${CONSENT_LABEL[k] ?? k} in Settings → Privacy first.`, `consent_${k}`);
    }
  }
}

/** Calls from Supabase Cron and between functions carry a shared secret. */
export function requireCronSecret(req: Request): void {
  const got = req.headers.get("x-cron-secret") ?? "";
  if (!got || !timingSafeEqual(got, env("CRON_SECRET"))) throw new HttpError(401, "Unauthorized.");
}

export async function audit(a: Admin, row: { user_id: string | null; actor_id?: string | null; action: string; entity?: string; entity_id?: string; details?: Record<string, unknown> }) {
  const { error } = await a.from("audit_log").insert({ details: {}, ...row });
  if (error) console.error("audit insert failed", error.message);
}

export async function agentLog(a: Admin, taskId: string | null, userId: string | null, level: "info" | "warn" | "error", message: string, data?: unknown) {
  await a.from("agent_logs").insert({ task_id: taskId, user_id: userId, level, message, data: data ?? null });
}
