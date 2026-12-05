// Latest Ojas Android app: version and download link, read from the public GitHub Releases
// (tags android-v*). Cached for 10 minutes. Signed-in users only; nothing personal is sent to GitHub.
import { HttpError, json, serve } from "../_shared/http.ts";
import { requireUser } from "../_shared/supabase.ts";
import { latestAndroidRelease } from "../_shared/core/appRelease.ts";
import type { GithubRelease } from "../_shared/core/appRelease.ts";

const REPO = Deno.env.get("ANDROID_RELEASE_REPO") || "mandadibenno/aahara";
let cache: { at: number; body: unknown } | null = null;

serve(async (req) => {
  await requireUser(req);
  if (cache && Date.now() - cache.at < 10 * 60_000) return json(req, cache.body);
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=20`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "ojas-app-release" },
  });
  if (!res.ok) {
    if (cache) return json(req, cache.body);
    throw new HttpError(502, `Couldn't check for Android updates (GitHub ${res.status}).`);
  }
  const body = { android: latestAndroidRelease(await res.json() as GithubRelease[]) };
  cache = { at: Date.now(), body };
  return json(req, body);
});
