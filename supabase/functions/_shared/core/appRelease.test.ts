import { describe, expect, it } from "vitest";
import { compareVersions, latestAndroidRelease } from "./appRelease.ts";
import type { GithubRelease } from "./appRelease.ts";

const rel = (tag: string, extra: Partial<GithubRelease> = {}): GithubRelease => ({
  tag_name: tag, draft: false, prerelease: false, published_at: "2026-12-05T00:00:00Z", html_url: `https://x/${tag}`,
  assets: [{ name: `Ojas-${tag}.apk`, browser_download_url: `https://x/${tag}.apk`, size: 10 }], ...extra,
});

describe("compareVersions", () => {
  it("compares numerically", () => {
    expect(compareVersions("1.2.10", "1.2.9")).toBeGreaterThan(0);
    expect(compareVersions("1.1", "1.1.0")).toBe(0);
    expect(compareVersions("1.0.9", "1.1.0")).toBeLessThan(0);
  });
});

describe("latestAndroidRelease", () => {
  it("picks the highest android version with an APK", () => {
    const r = latestAndroidRelease([rel("android-v1.1.2"), rel("android-v1.1.10"), rel("sync-v9.0.0"), rel("android-v2.0.0", { draft: true }),
      rel("android-v3.0.0", { assets: [] }), rel("android-vbeta")]);
    expect(r?.version).toBe("1.1.10");
    expect(r?.url).toBe("https://x/android-v1.1.10.apk");
  });
  it("returns null when nothing qualifies", () => {
    expect(latestAndroidRelease([rel("web-v1")])).toBeNull();
  });
});
