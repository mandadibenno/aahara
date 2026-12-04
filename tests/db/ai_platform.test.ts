import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { addUser, asUser, createDb } from "./harness.ts";

const ADMIN = "41111111-1111-4111-8111-111111111111";
const USER = "42222222-2222-4222-8222-222222222222";
let db: PGlite;
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

beforeAll(async () => {
  db = await createDb();
  await addUser(db, ADMIN, "Admin");
  await addUser(db, USER, "Usha");
  await rows("insert into public.app_admins (user_id) values ($1)", [ADMIN]);
  await rows(`insert into public.ai_usage (user_id, task, model, provider, input_tokens, output_tokens, cost_usd, list_cost_usd, latency_ms, status)
    values ($1, 'assistant', 'gpt-6-luna', 'openai', 1000, 200, 0.0002, 0.0002, 900, 'ok'),
           ($1, 'food_photo', 'gemini-3.8-flash', 'gemini', 2000, 300, 0, 0.0026, 2100, 'ok'),
           ($1, 'assistant', 'gpt-6-luna', 'openai', 0, 0, 0, 0, 30000, 'error')`, [USER]);
}, 60_000);

describe("AI configuration", () => {
  it("is readable and editable by admins only", async () => {
    expect(await asUser(db, ADMIN, () => rows("select provider from public.ai_providers order by provider"))).toHaveLength(3);
    expect(await asUser(db, USER, () => rows("select * from public.ai_providers"))).toHaveLength(0);
    expect(await asUser(db, USER, () => rows("select * from public.ai_settings"))).toHaveLength(0);
    await asUser(db, USER, () => rows("update public.ai_settings set monthly_budget_usd = 9999"));
    expect((await rows<{ b: string }>("select monthly_budget_usd::text as b from public.ai_settings"))[0].b).toBe("50.00");
    await asUser(db, ADMIN, () => rows("update public.ai_settings set monthly_budget_usd = 80"));
    expect((await rows<{ b: string }>("select monthly_budget_usd::text as b from public.ai_settings"))[0].b).toBe("80.00");
  });

  it("never lets a free tier receive health data", async () => {
    await expect(asUser(db, ADMIN, () => rows("update public.ai_providers set allow_health_data = true where provider = 'gemini'"))).rejects.toThrow(/ai_providers_free_tier/);
    await asUser(db, ADMIN, () => rows("update public.ai_providers set billing_tier = 'paid', allow_health_data = true where provider = 'gemini'"));
    await asUser(db, ADMIN, () => rows("update public.ai_providers set billing_tier = 'free', allow_health_data = false where provider = 'gemini'"));
  });

  it("lets nobody mark an account as synthetic from the app", async () => {
    await expect(asUser(db, USER, () => rows("insert into public.synthetic_accounts (user_id) values ($1)", [USER]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, ADMIN, () => rows("insert into public.synthetic_accounts (user_id) values ($1)", [USER]))).rejects.toThrow(/permission denied/);
    expect(await asUser(db, USER, () => rows("select * from public.synthetic_accounts"))).toHaveLength(0);
  });

  it("doesn't let admins rewrite protected columns or make themselves admins from the app", async () => {
    await expect(asUser(db, ADMIN, () => rows("update public.ai_providers set provider = 'x'"))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, USER, () => rows("insert into public.app_admins (user_id) values ($1)", [USER]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, USER, () => rows("select * from public.ai_response_cache"))).rejects.toThrow(/permission denied/);
  });
});

describe("AI usage dashboard", () => {
  it("gives admins totals, models and tasks", async () => {
    const [{ s }] = await asUser(db, ADMIN, () => rows<{ s: { totals: Record<string, number>; by_model: { model: string }[]; by_task: { task: string }[] } }>(
      "select public.admin_ai_stats(now() - interval '1 day', now() + interval '1 day') as s"));
    expect(Number(s.totals.requests)).toBe(3);
    expect(Number(s.totals.failed)).toBe(1);
    expect(s.by_model.map((m) => m.model).sort()).toEqual(["gemini-3.8-flash", "gpt-6-luna"]);
    expect(s.by_task.map((t) => t.task).sort()).toEqual(["assistant", "food_photo"]);
  });

  it("refuses everyone else", async () => {
    await expect(asUser(db, USER, () => rows("select public.admin_ai_stats(now() - interval '1 day', now())"))).rejects.toThrow(/admins only/);
    await expect(asUser(db, USER, () => rows("select public.ai_check_spend_alerts()"))).rejects.toThrow(/permission denied/);
  });

  it("reports storage by bucket and person to admins only", async () => {
    await rows(`insert into storage.objects (bucket_id, name, metadata) values
      ('food-photos', $1 || '/a.jpg', '{"size": 200000}'), ('medical-documents', $1 || '/r.pdf', '{"size": 50000}'), ('food-photos', 'stray.jpg', '{"size": 10}')`, [USER]);
    const [{ s }] = await asUser(db, ADMIN, () => rows<{ s: { database_bytes: number; buckets: { bucket: string; bytes: number }[]; by_user: { user_id: string | null; name: string; photo_bytes: number; document_bytes: number }[] } }>("select public.admin_storage_stats() as s"));
    expect(Number(s.database_bytes)).toBeGreaterThan(0);
    expect(s.buckets.find((b) => b.bucket === "food-photos")?.bytes).toBe(200010);
    expect(s.by_user[0]).toMatchObject({ user_id: USER, name: "Usha", photo_bytes: 200000, document_bytes: 50000 });
    await expect(asUser(db, USER, () => rows("select public.admin_storage_stats()"))).rejects.toThrow(/admins only/);
  });

  it("raises each spending alert once and tells admins", async () => {
    await rows("update public.ai_settings set monthly_budget_usd = 1");
    await rows("insert into public.ai_usage (user_id, task, model, provider, cost_usd) values ($1, 'daily_plan', 'gpt-6-luna', 'openai', 0.85)", [USER]);
    expect((await rows<{ n: number }>("select public.ai_check_spend_alerts() as n"))[0].n).toBe(2); // 50% and 80%
    expect((await rows<{ n: number }>("select public.ai_check_spend_alerts() as n"))[0].n).toBe(0);
    expect(await rows("select * from public.notifications where user_id = $1 and kind = 'ai_spend'", [ADMIN])).toHaveLength(2);
    expect(await rows("select * from public.notifications where user_id = $1 and kind = 'ai_spend'", [USER])).toHaveLength(0);
  });
});

describe("assistant actions", () => {
  it("are recorded once per key and readable by their owner", async () => {
    await rows("insert into public.ai_actions (user_id, tool, status, summary, idempotency_key) values ($1, 'log_water', 'done', 'Logged 250 ml', 'k1')", [USER]);
    await expect(rows("insert into public.ai_actions (user_id, tool, status, summary, idempotency_key) values ($1, 'log_water', 'done', 'Logged 250 ml', 'k1')", [USER])).rejects.toThrow(/duplicate key/);
    expect(await asUser(db, USER, () => rows("select tool from public.ai_actions"))).toHaveLength(1);
    expect(await asUser(db, ADMIN, () => rows("select tool from public.ai_actions"))).toHaveLength(0);
    await expect(asUser(db, USER, () => rows("update public.ai_actions set status = 'undone'"))).rejects.toThrow(/permission denied/);
  });
});
