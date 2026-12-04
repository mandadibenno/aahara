import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { addUser, asUser, createDb } from "./harness.ts";

const A = "31111111-1111-4111-8111-111111111111";
const B = "32222222-2222-4222-8222-222222222222";
let db: PGlite;
let conn: string;
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

beforeAll(async () => {
  db = await createDb();
  await addUser(db, A, "Asha");
  await addUser(db, B, "Bala");
  [{ id: conn }] = await rows<{ id: string }>("insert into public.connections (user_id, provider, external_user_id) values ($1, 'whoop', '12345') returning id", [A]);
  await rows("insert into public.connection_tokens (connection_id, access_token, refresh_token) values ($1, 'v1.enc', 'v1.enc2')", [conn]);
  await rows("insert into public.oauth_states (state_hash, user_id, provider, code_verifier, return_to, expires_at) values ('h', $1, 'oura', 'v', 'https://app', now() + interval '10 minutes')", [A]);
  await rows("insert into public.sync_runs (user_id, source, trigger, status, records_in, stored) values ($1, 'whoop', 'connect', 'ok', 10, 9)", [A]);
}, 60_000);

describe("connections", () => {
  it("are readable by their owner only", async () => {
    expect(await asUser(db, A, () => rows("select provider, status from public.connections"))).toEqual([{ provider: "whoop", status: "active" }]);
    expect(await asUser(db, B, () => rows("select * from public.connections"))).toHaveLength(0);
    expect(await asUser(db, A, () => rows("select source from public.sync_runs"))).toHaveLength(1);
    expect(await asUser(db, B, () => rows("select * from public.sync_runs"))).toHaveLength(0);
  });

  it("can't be created or changed from the app", async () => {
    await expect(asUser(db, A, () => rows("insert into public.connections (user_id, provider) values ($1, 'oura')", [A]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, A, () => rows("update public.connections set status = 'active'"))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, A, () => rows("insert into public.sync_runs (user_id, source, trigger, status) values ($1, 'oura', 'manual', 'ok')", [A]))).rejects.toThrow(/permission denied/);
  });

  it("never expose tokens or sign-in states to people", async () => {
    await expect(asUser(db, A, () => rows("select * from public.connection_tokens"))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, A, () => rows("select * from public.oauth_states"))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, null, () => rows("select * from public.connections"))).rejects.toThrow(/permission denied/);
  });

  it("link one service account to one Ojas account", async () => {
    await expect(rows("insert into public.connections (user_id, provider, external_user_id) values ($1, 'whoop', '12345')", [B])).rejects.toThrow(/duplicate key/);
    await rows("insert into public.connections (user_id, provider, external_user_id) values ($1, 'whoop', '67890')", [B]);
  });

  it("lock a connection while it syncs, so a single-use refresh token is never used twice", async () => {
    await expect(asUser(db, A, () => rows("select public.claim_connection_sync($1)", [conn]))).rejects.toThrow(/permission denied/);
    expect((await rows<{ ok: boolean }>("select public.claim_connection_sync($1) as ok", [conn]))[0].ok).toBe(true);
    expect((await rows<{ ok: boolean }>("select public.claim_connection_sync($1) as ok", [conn]))[0].ok).toBe(false);
    // A due-list claim skips the locked one.
    const due = await rows<{ id: string }>("select id from public.claim_due_connections(5)");
    expect(due.map((d) => d.id)).not.toContain(conn);
    await rows("update public.connections set sync_started_at = now() - interval '11 minutes' where id = $1", [conn]);
    expect((await rows<{ ok: boolean }>("select public.claim_connection_sync($1) as ok", [conn]))[0].ok).toBe(true);
  });

  it("don't sync a connection that needs signing in again", async () => {
    await rows("update public.connections set status = 'needs_reauth', sync_started_at = null where id = $1", [conn]);
    expect((await rows<{ ok: boolean }>("select public.claim_connection_sync($1) as ok", [conn]))[0].ok).toBe(false);
    expect((await rows<{ id: string }>("select id from public.claim_due_connections(5)")).map((d) => d.id)).not.toContain(conn);
  });

  it("delete tokens with the connection", async () => {
    await rows("delete from public.connections where id = $1", [conn]);
    expect(await rows("select * from public.connection_tokens where connection_id = $1", [conn])).toHaveLength(0);
  });
});

describe("source-aware storage", () => {
  it("records each daily value's source, defaulting to Health Connect", async () => {
    await rows("insert into public.wearable_daily (user_id, date, metric, value) values ($1, '2026-12-03', 'steps', 8000)", [A]);
    await rows("insert into public.wearable_daily (user_id, date, metric, value, source) values ($1, '2026-12-03', 'recovery_score', 66, 'whoop')", [A]);
    expect(await rows("select metric, source from public.wearable_daily where user_id = $1 order by metric", [A])).toEqual([
      { metric: "recovery_score", source: "whoop" }, { metric: "steps", source: "health_connect" },
    ]);
    await expect(rows("insert into public.wearable_daily (user_id, date, metric, value, source) values ($1, '2026-12-04', 'steps', 1, 'fitbit')", [A])).rejects.toThrow(/check constraint/);
  });

  it("shares new scores under the right scope", async () => {
    expect((await rows<{ s: string }>("select public.metric_scope('recovery_score')::text as s"))[0].s).toBe("heart");
    expect((await rows<{ s: string }>("select public.metric_scope('sleep_score')::text as s"))[0].s).toBe("sleep");
    expect((await rows<{ s: string }>("select public.metric_scope('day_strain')::text as s"))[0].s).toBe("activity");
  });

  it("upserts device readings by id and keeps typed readings apart", async () => {
    const up = "insert into public.vitals (user_id, kind, measured_at, value, value2, provenance, source, external_id) values ($1, 'bp', '2026-12-03T02:00:00Z', $2, 80, 'wearable', 'health_connect', 'hc-1') on conflict (user_id, source, external_id) do update set value = excluded.value";
    await rows(up, [A, 128]);
    await rows(up, [A, 126]);
    expect(await rows("select value::float from public.vitals where external_id = 'hc-1'")).toEqual([{ value: 126 }]);
    await asUser(db, A, () => rows("insert into public.vitals (user_id, kind, measured_at, value, value2) values ($1, 'bp', now(), 120, 80)", [A]));
    await asUser(db, A, () => rows("insert into public.vitals (user_id, kind, measured_at, value, value2) values ($1, 'bp', now(), 121, 81)", [A]));
    expect((await rows("select * from public.vitals where user_id = $1 and external_id is null", [A])).length).toBe(2);
    // People still can't write device readings themselves.
    await expect(asUser(db, A, () => rows("insert into public.vitals (user_id, kind, measured_at, value, value2, provenance, source, external_id) values ($1, 'bp', now(), 120, 80, 'wearable', 'health_connect', 'x')", [A]))).rejects.toThrow(/row-level security/);
  });
});
