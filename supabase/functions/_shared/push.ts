// Web Push (RFC 8291/8292) to every browser the person enabled notifications on.
import { ApplicationServer, importVapidKeys, PushMessageError, Urgency } from "@negrel/webpush";
import type { Admin } from "./supabase.ts";

let server: ApplicationServer | null = null;

async function appServer(): Promise<ApplicationServer | null> {
  if (server) return server;
  const raw = Deno.env.get("VAPID_KEYS");
  if (!raw) return null;
  const vapidKeys = await importVapidKeys(JSON.parse(raw));
  server = await ApplicationServer.new({
    contactInformation: Deno.env.get("VAPID_CONTACT") || "mailto:admin@example.com",
    vapidKeys,
  });
  return server;
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

/**
 * True only when the person explicitly turned Notifications off in Privacy & Consent (latest choice
 * is "no"). No choice recorded yet means devices they allowed keep getting pushes.
 */
export async function notificationsWithdrawn(a: Admin, userId: string): Promise<boolean> {
  const { data } = await a.from("consents").select("granted").eq("user_id", userId).eq("kind", "notifications")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  return data?.granted === false;
}

/** Sends to all of a person's subscriptions; removes ones the browser has revoked. Returns how many succeeded. */
export async function sendPush(a: Admin, userId: string, payload: PushPayload, urgent = false): Promise<number> {
  const srv = await appServer();
  if (!srv) return 0;
  if (await notificationsWithdrawn(a, userId)) return 0;
  const { data: subs } = await a.from("push_subscriptions").select("id, endpoint, p256dh, auth, failure_count").eq("user_id", userId);
  let ok = 0;
  for (const s of subs ?? []) {
    try {
      const subscriber = srv.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } });
      await subscriber.pushTextMessage(JSON.stringify(payload), { ttl: 3600, urgency: urgent ? Urgency.High : Urgency.Normal, topic: payload.tag?.slice(0, 32) });
      ok++;
      await a.from("push_subscriptions").update({ last_success_at: new Date().toISOString(), failure_count: 0 }).eq("id", s.id);
    } catch (e) {
      if (e instanceof PushMessageError && e.isGone()) {
        await a.from("push_subscriptions").delete().eq("id", s.id);
      } else {
        const failures = (s.failure_count ?? 0) + 1;
        if (failures >= 10) await a.from("push_subscriptions").delete().eq("id", s.id);
        else await a.from("push_subscriptions").update({ failure_count: failures }).eq("id", s.id);
        console.error("push failed", String(e));
      }
    }
  }
  return ok;
}

/** Stores the notification in the in-app inbox and sends it as a push where possible. Returns how many devices got it. */
export async function notify(a: Admin, userId: string, kind: string, payload: PushPayload, reminderId: string | null = null, urgent = false): Promise<number> {
  const sent = await sendPush(a, userId, payload, urgent);
  await a.from("notifications").insert({
    user_id: userId,
    reminder_id: reminderId,
    kind,
    title: payload.title,
    body: payload.body,
    url: payload.url ?? null,
    status: sent > 0 ? "sent" : "inbox",
  });
  return sent;
}
