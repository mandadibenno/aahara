// Pairs the Android companion with an account without ever giving the phone
// the user's password: the web app shows a one-time code (10 minutes), the
// phone exchanges it for a device token that can only upload wearable data.
import { HttpError, json, randomCode, randomToken, readJson, serve, sha256Hex } from "../_shared/http.ts";
import { adminClient, audit, requireConsent, requireUser } from "../_shared/supabase.ts";

serve(async (req) => {
  const body = await readJson<{ action?: string; code?: string; label?: string; app_version?: string; device_id?: string }>(req);

  if (body.action === "create_code") {
    const { user, admin: a } = await requireUser(req);
    await requireConsent(a, user.id, ["wearable_sync"]);
    const code = randomCode(8);
    const expires = new Date(Date.now() + 10 * 60_000).toISOString();
    const { error } = await a.from("device_pairing_codes").insert({ code_hash: await sha256Hex(code), user_id: user.id, expires_at: expires });
    if (error) throw error;
    return json(req, { code: `${code.slice(0, 4)}-${code.slice(4)}`, expires_at: expires });
  }

  if (body.action === "exchange") {
    const code = (body.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length !== 8) throw new HttpError(400, "Enter the 8-character code shown in the app.");
    const a = adminClient();
    const hash = await sha256Hex(code);
    // Single use: only an unused, unexpired code is claimed.
    const { data: claimed } = await a.from("device_pairing_codes").update({ used_at: new Date().toISOString() })
      .eq("code_hash", hash).is("used_at", null).gt("expires_at", new Date().toISOString()).select("user_id").maybeSingle();
    if (!claimed) throw new HttpError(400, "That code is wrong or has expired. Create a new one in the app.");
    const token = randomToken(32);
    const { data: device, error } = await a.from("device_links").insert({
      user_id: claimed.user_id,
      label: (body.label ?? "Android phone").slice(0, 60),
      token_hash: await sha256Hex(token),
      app_version: body.app_version?.slice(0, 40) ?? null,
    }).select("id").single();
    if (error) throw error;
    await audit(a, { user_id: claimed.user_id, action: "device_linked", entity: "device_links", entity_id: device.id });
    return json(req, { device_id: device.id, token });
  }

  if (body.action === "revoke") {
    const { user, admin: a } = await requireUser(req);
    if (!body.device_id) throw new HttpError(400, "device_id is required.");
    const { error } = await a.from("device_links").update({ revoked_at: new Date().toISOString() }).eq("id", body.device_id).eq("user_id", user.id);
    if (error) throw error;
    return json(req, { revoked: true });
  }

  throw new HttpError(400, "Unknown action.");
});
