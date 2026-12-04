// Where WHOOP and Oura send people back after they approve (or decline) access. Not called by the app,
// so there's no Supabase session here: the single-use state (hashed, 10-minute expiry, PKCE verifier)
// identifies who started the sign-in. On success the tokens are encrypted and stored, the first sync
// runs, and the browser goes back to the app's connections screen.
import { serve } from "../_shared/http.ts";
import { adminClient, audit } from "../_shared/supabase.ts";
import { isProvider, PROVIDERS } from "../_shared/core/connectors.ts";
import { exchangeCode, externalUserId, ProviderApi, saveTokens, stateHash, syncConnection } from "../_shared/connectors.ts";
import type { ConnectionRow } from "../_shared/connectors.ts";

function back(to: string, params: Record<string, string>): Response {
  const u = new URL(to);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return new Response(null, { status: 302, headers: { Location: u.toString(), "Cache-Control": "no-store" } });
}

function page(message: string): Response {
  const esc = message.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Ojas</title><body style="font-family:system-ui;background:#0b0b0c;color:#eee;padding:2rem"><p>${esc}</p><p>You can close this tab and go back to Ojas.</p></body>`, {
    status: 400, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" },
  });
}

serve(async (req) => {
  if (req.method !== "GET") return page("This address only handles sign-in returns.");
  const url = new URL(req.url);
  const state = url.searchParams.get("state") ?? "";
  if (state.length < 20 || state.length > 200) return page("This sign-in link isn't valid. Start again from Ojas.");

  const a = adminClient();
  const hash = await stateHash(state);
  // Single use: the row is deleted as it's read.
  const { data: rows, error } = await a.from("oauth_states").delete().eq("state_hash", hash).select("user_id, provider, code_verifier, return_to, expires_at");
  if (error) throw error;
  const st = rows?.[0];
  if (!st || Date.parse(st.expires_at) < Date.now() || !isProvider(st.provider)) return page("This sign-in has expired. Start again from Ojas.");
  const p = PROVIDERS[st.provider];

  const denied = url.searchParams.get("error");
  if (denied) return back(st.return_to, { provider: p.id, result: denied === "access_denied" ? "declined" : "failed" });
  const code = url.searchParams.get("code");
  if (!code || code.length > 2000) return back(st.return_to, { provider: p.id, result: "failed" });

  try {
    const tokens = await exchangeCode(p, code, st.code_verifier);
    const extId = await externalUserId(ProviderApi.fromToken(a, p, tokens));
    const { data: conn, error: upErr } = await a.from("connections").upsert({
      user_id: st.user_id, provider: p.id, status: "active", external_user_id: extId,
      scopes: (tokens.scope ?? p.scopes.join(" ")).split(/[\s,]+/).filter(Boolean).slice(0, 20),
      connected_at: new Date().toISOString(), cursor: {}, last_error: null, sync_started_at: new Date().toISOString(),
    }, { onConflict: "user_id,provider" }).select("id, user_id, provider, status, cursor, last_sync_at").single();
    if (upErr) {
      if ((upErr as { code?: string }).code === "23505") return back(st.return_to, { provider: p.id, result: "in_use" });
      throw upErr;
    }
    await saveTokens(a, conn.id, tokens);
    await audit(a, { user_id: st.user_id, actor_id: st.user_id, action: "connection_added", entity: "connections", entity_id: conn.id, details: { provider: p.id } });
    // First sync now (the lock was taken in the upsert above), so the screen shows data on return.
    const out = await syncConnection(a, conn as ConnectionRow, "connect");
    return back(st.return_to, { provider: p.id, result: out.status === "error" ? "connected_sync_failed" : "connected" });
  } catch (e) {
    console.error(`${p.id} connect failed`, e);
    return back(st.return_to, { provider: p.id, result: "failed" });
  }
});
