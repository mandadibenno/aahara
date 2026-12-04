// Direct connections to WHOOP and Oura, for the signed-in person.
//   providers   which services this server is set up for (client credentials and token key present)
//   start       begins sign-in at the service (OAuth with PKCE); returns the consent-page URL
//   sync        syncs now (at most every 5 minutes; never two at once)
//   disconnect  revokes access at the service (best effort), forgets the tokens, and optionally
//               deletes everything imported from it
// Tokens never leave the server. The sign-in finishes in connect-callback.
import { HttpError, isAppOrigin, json, randomToken, readJson, serve } from "../_shared/http.ts";
import { audit, hasConsent, requireUser } from "../_shared/supabase.ts";
import { authorizeUrl, isProvider, PROVIDER_IDS, PROVIDERS } from "../_shared/core/connectors.ts";
import { configured, deleteImported, pkcePair, redirectUri, revokeAtProvider, stateHash, syncConnection } from "../_shared/connectors.ts";
import type { ConnectionRow } from "../_shared/connectors.ts";

serve(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "POST only.");
  const { user, admin: a } = await requireUser(req);
  const body = await readJson<{ action?: string; provider?: string; return_to?: string; delete_data?: boolean }>(req);

  if (body.action === "providers") {
    return json(req, {
      providers: PROVIDER_IDS.filter((id) => configured(PROVIDERS[id])).map((id) => ({ id, name: PROVIDERS[id].name, provides: PROVIDERS[id].provides })),
    });
  }

  if (!isProvider(body.provider)) throw new HttpError(400, "Unknown service.");
  const p = PROVIDERS[body.provider];
  if (!configured(p)) throw new HttpError(503, `${p.name} isn't set up on this server yet.`, "not_configured");

  if (body.action === "start") {
    if (!(await hasConsent(a, user.id, "wearable_sync"))) {
      throw new HttpError(403, "Turn on wearable sync in Settings → Privacy first.", "consent_wearable_sync");
    }
    let origin = "";
    try {
      origin = new URL(String(body.return_to ?? "")).origin;
    } catch { /* checked below */ }
    if (!origin || !isAppOrigin(origin)) throw new HttpError(400, "Unknown app address.");
    const state = randomToken(32);
    const { verifier, challenge } = await pkcePair();
    await a.from("oauth_states").delete().eq("user_id", user.id).eq("provider", p.id);
    const { error } = await a.from("oauth_states").insert({
      state_hash: await stateHash(state), user_id: user.id, provider: p.id, code_verifier: verifier,
      return_to: `${origin}/me/connections`, expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    if (error) throw error;
    const clientId = Deno.env.get(`${p.env}_CLIENT_ID`)!;
    return json(req, { url: authorizeUrl(p, { clientId, redirectUri: redirectUri(), state, codeChallenge: challenge }) });
  }

  const { data: conn, error } = await a.from("connections").select("id, user_id, provider, status, cursor, last_sync_at").eq("user_id", user.id).eq("provider", p.id).maybeSingle();
  if (error) throw error;
  if (!conn) throw new HttpError(404, `${p.name} isn't connected.`);

  if (body.action === "sync") {
    if (!(await hasConsent(a, user.id, "wearable_sync"))) throw new HttpError(403, "Turn on wearable sync in Settings → Privacy first.", "consent_wearable_sync");
    if (conn.status === "needs_reauth") throw new HttpError(409, `${p.name} needs you to connect again.`, "needs_reauth");
    if (conn.last_sync_at && Date.now() - Date.parse(conn.last_sync_at) < 5 * 60_000) {
      throw new HttpError(429, "Synced a few minutes ago. Try again shortly.", "too_soon");
    }
    const { data: locked } = await a.rpc("claim_connection_sync", { p_id: conn.id });
    if (!locked) throw new HttpError(409, "A sync is already running.", "busy");
    const out = await syncConnection(a, conn as ConnectionRow, "manual");
    return json(req, out);
  }

  if (body.action === "disconnect") {
    const revoked = await revokeAtProvider(a, conn.id, p);
    if (body.delete_data === true) await deleteImported(a, user.id, p.id);
    const { error: delErr } = await a.from("connections").delete().eq("id", conn.id);
    if (delErr) throw delErr;
    await audit(a, { user_id: user.id, actor_id: user.id, action: "connection_removed", entity: "connections", details: { provider: p.id, revoked, deleted_data: body.delete_data === true } });
    return json(req, { disconnected: true, revoked, deleted_data: body.delete_data === true });
  }

  throw new HttpError(400, "Unknown action.");
});
