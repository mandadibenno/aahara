// Generates the VAPID key pair for Web Push.
//   deno run scripts/gen-vapid.ts
// Prints:
//   VAPID_KEYS           -> Supabase function secret (private; never commit)
//   VITE_VAPID_PUBLIC_KEY -> GitHub Actions variable / web/.env.local (public)
import { exportVapidKeys, generateVapidKeys } from "jsr:@negrel/webpush@0.5.0";

const keys = await generateVapidKeys({ extractable: true });
const exported = await exportVapidKeys(keys);
const b64urlToBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const raw = new Uint8Array([4, ...b64urlToBytes(exported.publicKey.x!), ...b64urlToBytes(exported.publicKey.y!)]);
const publicKey = btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

console.log("VAPID_KEYS (Supabase secret, keep private):");
console.log(JSON.stringify(exported));
console.log("\nVITE_VAPID_PUBLIC_KEY (public):");
console.log(publicKey);
