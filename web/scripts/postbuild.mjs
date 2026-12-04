// Hosting helpers, run after `vite build`.
// GitHub Pages (default):
// - 404.html = index.html so deep links (e.g. /plan/2026-12-02) load the SPA.
// - .nojekyll so files starting with "_" are served.
// - CNAME when a custom domain is configured (VITE_CUSTOM_DOMAIN).
// Cloudflare Pages (`node scripts/postbuild.mjs cloudflare-staging`):
// - _redirects sends every path to the SPA with status 200.
// - _headers adds security headers, long caching for hashed assets, and keeps staging out of search engines.
import { copyFileSync, rmSync, writeFileSync } from "node:fs";

const dist = new URL("../dist/", import.meta.url);
const target = process.argv[2] ?? "github";

if (target.startsWith("cloudflare")) {
  rmSync(new URL("404.html", dist), { force: true });
  writeFileSync(new URL("_redirects", dist), "/* /index.html 200\n");
  const staging = target === "cloudflare-staging";
  writeFileSync(new URL("_headers", dist), `/*
  Strict-Transport-Security: max-age=31536000
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(self), microphone=(self), geolocation=(self), interest-cohort=()
${staging ? "  X-Robots-Tag: noindex, nofollow\n" : ""}
/assets/*
  Cache-Control: public, max-age=31536000, immutable

/sw.js
  Cache-Control: no-cache

/index.html
  Cache-Control: no-cache
`);
  console.log(`postbuild: _redirects, _headers (${target})`);
} else {
  copyFileSync(new URL("index.html", dist), new URL("404.html", dist));
  writeFileSync(new URL(".nojekyll", dist), "");
  const domain = process.env.VITE_CUSTOM_DOMAIN?.trim();
  if (domain) writeFileSync(new URL("CNAME", dist), `${domain}\n`);
  console.log(`postbuild: 404.html, .nojekyll${domain ? `, CNAME (${domain})` : ""}`);
}
