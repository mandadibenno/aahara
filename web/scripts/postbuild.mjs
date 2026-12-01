// GitHub Pages helpers:
// - 404.html = index.html so deep links (e.g. /plan/2026-12-02) load the SPA.
// - .nojekyll so files starting with "_" are served.
// - CNAME when a custom domain is configured (VITE_CUSTOM_DOMAIN).
import { copyFileSync, writeFileSync } from "node:fs";

const dist = new URL("../dist/", import.meta.url);
copyFileSync(new URL("index.html", dist), new URL("404.html", dist));
writeFileSync(new URL(".nojekyll", dist), "");
const domain = process.env.VITE_CUSTOM_DOMAIN?.trim();
if (domain) writeFileSync(new URL("CNAME", dist), `${domain}\n`);
console.log(`postbuild: 404.html, .nojekyll${domain ? `, CNAME (${domain})` : ""}`);
