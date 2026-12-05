// Data rights: export everything as JSON, or delete the account and all data. Also sends a test notification.
import { HttpError, json, readJson, serve } from "../_shared/http.ts";
import { notificationsWithdrawn, notify } from "../_shared/push.ts";
import { audit, requireUser } from "../_shared/supabase.ts";
import type { Admin } from "../_shared/supabase.ts";
import { revokeAtProvider } from "../_shared/connectors.ts";
import { isProvider, PROVIDERS } from "../_shared/core/connectors.ts";

const OWNED: [table: string, column: string][] = [
  ["profiles", "id"], ["user_settings", "user_id"], ["consents", "user_id"], ["goals", "user_id"],
  ["nutrition_targets", "user_id"], ["medical_documents", "user_id"], ["document_analyses", "user_id"],
  ["lab_results", "user_id"], ["health_conditions", "user_id"], ["medications", "user_id"],
  ["weight_logs", "user_id"], ["water_logs", "user_id"], ["saved_meals", "user_id"], ["food_logs", "user_id"],
  ["foods", "owner_id"], ["kitchen_settings", "updated_by"], ["wearable_daily", "user_id"], ["sleep_sessions", "user_id"], ["exercise_sessions", "user_id"],
  ["wearable_sync_status", "user_id"], ["device_links", "user_id"], ["reminders", "user_id"], ["notifications", "user_id"],
  ["ai_conversations", "user_id"], ["ai_messages", "user_id"], ["ai_memories", "user_id"], ["ai_usage", "user_id"],
  ["daily_summaries", "user_id"], ["weekly_reports", "user_id"], ["share_grants", "owner_id"], ["audit_log", "user_id"],
  ["habit_checkins", "user_id"], ["mindful_sessions", "user_id"], ["achievements", "user_id"],
  ["couple_challenge_entries", "user_id"], ["encouragements", "from_user"],
  ["vitals", "user_id"], ["journal_entries", "user_id"],
  ["fitness_profiles", "user_id"], ["workout_plans", "user_id"], ["workout_logs", "user_id"],
  ["connections", "user_id"], ["sync_runs", "user_id"],
];

async function allRows(a: Admin, table: string, column: string, userId: string) {
  const out: unknown[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await a.from(table).select("*").eq(column, userId).range(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

async function removeFolder(a: Admin, bucket: string, userId: string) {
  for (;;) {
    const { data } = await a.storage.from(bucket).list(userId, { limit: 1000 });
    if (!data?.length) return;
    await a.storage.from(bucket).remove(data.map((f) => `${userId}/${f.name}`));
    if (data.length < 1000) return;
  }
}

serve(async (req) => {
  const { user, admin: a } = await requireUser(req);
  const body = await readJson<{ action?: string; confirm?: string }>(req);

  if (body.action === "test_push") {
    // One test a minute, so the button can't be used to spam a device.
    const { count: recent } = await a.from("notifications").select("id", { count: "exact", head: true })
      .eq("user_id", user.id).eq("kind", "test").gte("created_at", new Date(Date.now() - 60_000).toISOString());
    if (recent) throw new HttpError(429, "A test was just sent. Try again in a minute.");
    const { count: devices } = await a.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", user.id);
    const sent = await notify(a, user.id, "test", { title: "Ojas test notification", body: "Notifications reach this device. Tap to open your reminders.", url: "/me/reminders", tag: "test" });
    return json(req, { devices: devices ?? 0, sent, push_configured: !!Deno.env.get("VAPID_KEYS"), withdrawn: await notificationsWithdrawn(a, user.id) });
  }

  if (body.action === "export") {
    const data: Record<string, unknown> = {};
    for (const [t, c] of OWNED) {
      data[t] = await allRows(a, t, c, user.id);
    }
    // Never export secrets, even hashed ones.
    data.device_links = (data.device_links as { token_hash?: string }[]).map(({ token_hash: _omit, ...rest }) => rest);
    const docs = data.medical_documents as { storage_path: string }[];
    const links: Record<string, string> = {};
    for (const d of docs) {
      const { data: s } = await a.storage.from("medical-documents").createSignedUrl(d.storage_path, 3600);
      if (s?.signedUrl) links[d.storage_path] = s.signedUrl;
    }
    await audit(a, { user_id: user.id, actor_id: user.id, action: "data_exported" });
    return json(req, {
      exported_at: new Date().toISOString(),
      account: { id: user.id, email: user.email, created_at: user.created_at },
      document_download_links_valid_1h: links,
      data,
    }, 200, { "Content-Disposition": `attachment; filename="aahara-export-${new Date().toISOString().slice(0, 10)}.json"` });
  }

  if (body.action === "delete") {
    if (body.confirm !== "DELETE MY DATA") throw new HttpError(400, 'Type "DELETE MY DATA" to confirm.');
    await removeFolder(a, "medical-documents", user.id);
    await removeFolder(a, "food-photos", user.id);
    // Leaving the household first keeps a partner's shared household intact.
    const { data: m } = await a.from("household_members").select("household_id").eq("user_id", user.id).maybeSingle();
    // Kitchen data belongs to a kitchen (the household, or you alone), not a user, so it doesn't cascade.
    const kitchens = [user.id];
    if (m) {
      await a.from("share_grants").delete().or(`owner_id.eq.${user.id},grantee_id.eq.${user.id}`);
      await a.from("household_members").delete().eq("user_id", user.id);
      const { count } = await a.from("household_members").select("user_id", { count: "exact", head: true }).eq("household_id", m.household_id);
      if (!count) {
        await a.from("households").delete().eq("id", m.household_id);
        kitchens.push(m.household_id);
      }
    }
    for (const t of ["pantry_items", "grocery_items", "kitchen_events", "kitchen_settings"]) await a.from(t).delete().in("scope_id", kitchens);
    // Tell connected services (WHOOP, Oura) to forget Ojas's access too; best effort.
    const { data: conns } = await a.from("connections").select("id, provider").eq("user_id", user.id);
    for (const c of conns ?? []) if (isProvider(c.provider)) await revokeAtProvider(a, c.id, PROVIDERS[c.provider]);
    // Deleting the auth user cascades to every table above.
    const { error } = await a.auth.admin.deleteUser(user.id);
    if (error) throw new HttpError(500, "Could not delete the account. Please try again.");
    return json(req, { deleted: true });
  }

  throw new HttpError(400, "Unknown action.");
});
