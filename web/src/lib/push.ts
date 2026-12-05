// Web Push subscription. Works in Chrome/Edge/Firefox on Android and desktop,
// and in Safari on iOS 16.4+ once the app is added to the home screen.
import { config } from "../env.ts";
import { supabase } from "./supabase.ts";

export function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && Boolean(config.vapidPublicKey);
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function enablePush(userId: string): Promise<"granted" | "denied" | "unsupported"> {
  if (!pushSupported()) return "unsupported";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return "denied";
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(config.vapidPublicKey) }));
  const json = sub.toJSON();
  const { error } = await supabase.from("push_subscriptions").upsert({
    user_id: userId,
    endpoint: sub.endpoint,
    p256dh: json.keys?.p256dh ?? "",
    auth: json.keys?.auth ?? "",
    user_agent: navigator.userAgent.slice(0, 200),
  }, { onConflict: "endpoint" });
  if (error) throw error;
  return "granted";
}

/**
 * On each app start: if this device already allows notifications, make sure the server still has
 * its subscription (browsers rotate them, and a lost row means reminders silently stop). Never asks.
 */
export async function resyncPush(userId: string): Promise<void> {
  if (!pushSupported() || Notification.permission !== "granted") return;
  try {
    await enablePush(userId);
  } catch (e) {
    console.warn("push resync failed", e);
  }
}

export async function disablePush(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
    await sub.unsubscribe();
  }
}

export type PushBlocker = "ios_install" | "unsupported" | "blocked" | null;

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
function isStandalone(): boolean {
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** Why this device can't show notifications right now, if anything. */
export function pushBlocker(): PushBlocker {
  if (isIos() && !isStandalone()) return "ios_install";
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return null;
}

export const PUSH_HELP: Record<Exclude<PushBlocker, null>, string> = {
  ios_install: "On iPhone, notifications only work in the installed app: tap Share, then Add to Home Screen, and open Ojas from the Home Screen.",
  unsupported: "This browser can't receive notifications. Use Chrome on Android, or the Home Screen app on iPhone.",
  blocked: "Notifications are blocked for Ojas. iPhone: Settings → Notifications → Ojas → Allow. Android: long-press the Ojas icon → App info → Notifications.",
};

/**
 * Turns notifications on for this device and records the consent. Must be called straight from a tap
 * (iOS only shows the permission prompt for a user gesture). Returns a message for the person.
 */
export async function turnOnNotifications(userId: string): Promise<{ ok: boolean; message: string }> {
  const blocker = pushBlocker();
  if (blocker) return { ok: false, message: PUSH_HELP[blocker] };
  let r: Awaited<ReturnType<typeof enablePush>>;
  try {
    r = await enablePush(userId);
  } catch (e) {
    return { ok: false, message: `Couldn't register this device: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (r !== "granted") return { ok: false, message: r === "denied" ? PUSH_HELP.blocked : PUSH_HELP.unsupported };
  const { error } = await supabase.rpc("set_consent", { p_kind: "notifications", p_granted: true });
  if (error) return { ok: false, message: `This device is registered, but saving your choice failed: ${error.message}` };
  return { ok: true, message: "Notifications are on for this device." };
}

/** Turns notifications off: records the withdrawal (the server stops all pushes) and unregisters this device. */
export async function turnOffNotifications(): Promise<{ ok: boolean; message: string }> {
  const { error } = await supabase.rpc("set_consent", { p_kind: "notifications", p_granted: false });
  if (error) return { ok: false, message: `Couldn't save: ${error.message}` };
  void disablePush().catch(() => undefined); // the consent already stops pushes
  return { ok: true, message: "Notifications off. Reminders stay in your in-app inbox." };
}

/** This device's notification permission, or "unsupported". */
export function currentPushPermission(): NotificationPermission | "unsupported" {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}
