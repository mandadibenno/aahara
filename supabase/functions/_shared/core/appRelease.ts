// Pure helpers for Android app releases (shared with the web app's tests).
export interface GithubRelease {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  html_url: string;
  body?: string | null;
  assets: { name: string; browser_download_url: string; size: number }[];
}

export interface AndroidRelease {
  version: string;
  url: string;
  page: string;
  size: number;
  published_at: string | null;
}

/** "1.2.10" > "1.2.9". Non-numeric parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((x) => parseInt(x, 10) || 0), pb = b.split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** The newest published android-v* release that has an APK attached, or null. */
export function latestAndroidRelease(releases: GithubRelease[]): AndroidRelease | null {
  let best: AndroidRelease | null = null;
  for (const r of releases) {
    if (r.draft || r.prerelease || !r.tag_name.startsWith("android-v")) continue;
    const apk = r.assets.find((a) => a.name.toLowerCase().endsWith(".apk"));
    if (!apk) continue;
    const version = r.tag_name.slice("android-v".length);
    if (!/^\d+(\.\d+)*$/.test(version)) continue;
    if (!best || compareVersions(version, best.version) > 0) {
      best = { version, url: apk.browser_download_url, page: r.html_url, size: apk.size, published_at: r.published_at };
    }
  }
  return best;
}
