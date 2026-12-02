// Renders the full-bleed icons (Android maskable, Apple touch) from public/logo-fullbleed.svg.
// The rounded icons come from `npx pwa-assets-generator` (pwa-assets.config.ts).
import sharp from "sharp";
const src = new URL("../public/logo-fullbleed.svg", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
const out = (f) => new URL(`../public/${f}`, import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
await sharp(src, { density: 400 }).resize(512, 512).png({ compressionLevel: 9 }).toFile(out("maskable-icon-512x512.png"));
await sharp(src, { density: 400 }).resize(180, 180).png({ compressionLevel: 9 }).toFile(out("apple-touch-icon-180x180.png"));
console.log("full-bleed icons written");
