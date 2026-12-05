// The Ojas Android app (a Trusted Web Activity around this site). On launch it opens
// /?android_app=<version>; we remember that version so the site can offer updates when a newer
// APK is published (GitHub Releases, read through the app-release function).
import { useQuery } from "@tanstack/react-query";
import { compareVersions } from "@core/appRelease.ts";
import type { AndroidRelease } from "@core/appRelease.ts";
import { callFunction } from "./api.ts";

const KEY = "ojas.androidApp";
const DISMISS = "ojas.androidUpdateDismissed";

/** Call once at startup: stores the version passed by the Android app and tidies the URL. */
export function captureAndroidAppVersion(): void {
  try {
    const url = new URL(window.location.href);
    const v = url.searchParams.get("android_app");
    if (v && /^\d+(\.\d+){0,3}$/.test(v)) localStorage.setItem(KEY, v);
    if (url.searchParams.has("android_app")) {
      url.searchParams.delete("android_app");
      history.replaceState(history.state, "", url.pathname + url.search + url.hash);
    }
  } catch { /* storage unavailable: no update prompts */ }
}

/** Installed Ojas Android app version, if this browser runs inside it. */
export function installedAndroidVersion(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

export const isAndroidDevice = () => /Android/i.test(navigator.userAgent);

export function useAndroidRelease(enabled = true) {
  return useQuery({
    queryKey: ["android_release"],
    queryFn: async () => (await callFunction<{ android: AndroidRelease | null }>("app-release")).android,
    enabled,
    staleTime: 30 * 60_000,
    retry: 1,
  });
}

export function updateAvailable(installed: string | null, latest: AndroidRelease | null | undefined): boolean {
  return !!installed && !!latest && compareVersions(latest.version, installed) > 0;
}

export function dismissedUpdate(): string | null {
  try { return localStorage.getItem(DISMISS); } catch { return null; }
}
export function dismissUpdate(version: string): void {
  try { localStorage.setItem(DISMISS, version); } catch { /* ignore */ }
}

export const formatMb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;
