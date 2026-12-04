import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { addUser, asUser, createDb } from "./harness.ts";

const N = "11111111-1111-4111-8111-111111111111";
const P = "22222222-2222-4222-8222-222222222222";
const S = "33333333-3333-4333-8333-333333333333";

let db: PGlite;
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

beforeAll(async () => {
  db = await createDb();
  await addUser(db, N, "Nanditha");
  await addUser(db, P, "Pramod");
  await addUser(db, S, "Stranger");
  const code = (await asUser(db, N, () => rows<{ c: string }>("select public.create_household_invite() as c")))[0].c;
  await asUser(db, P, () => rows("select public.accept_household_invite($1)", [code]));
}, 60_000);

describe("vitals", () => {
  it("stores plausible readings and rejects impossible ones", async () => {
    await asUser(db, N, () => rows("insert into public.vitals (user_id, kind, measured_at, value, value2) values ($1, 'bp', now(), 128, 84)", [N]));
    await asUser(db, N, () => rows("insert into public.vitals (user_id, kind, measured_at, value, context) values ($1, 'glucose', now(), 104, 'fasting')", [N]));
    const bad = [
      "insert into public.vitals (user_id, kind, measured_at, value) values ($1, 'bp', now(), 128)",                      // no diastolic
      "insert into public.vitals (user_id, kind, measured_at, value, value2) values ($1, 'bp', now(), 80, 120)",          // diastolic above systolic
      "insert into public.vitals (user_id, kind, measured_at, value) values ($1, 'spo2', now(), 104)",
      "insert into public.vitals (user_id, kind, measured_at, value) values ($1, 'temperature', now(), 98.6)",           // °F, not °C
      "insert into public.vitals (user_id, kind, measured_at, value, context) values ($1, 'bp', now(), 120, 'fasting')",
    ];
    for (const sql of bad) await expect(asUser(db, N, () => rows(sql, [N])), sql).rejects.toThrow(/check constraint/);
  });

  it("only lets you type your own readings, never as a device", async () => {
    await expect(asUser(db, N, () => rows("insert into public.vitals (user_id, kind, measured_at, value, provenance, source) values ($1, 'heart_rate', now(), 70, 'wearable', 'Health Connect')", [N]))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, S, () => rows("insert into public.vitals (user_id, kind, measured_at, value) values ($1, 'heart_rate', now(), 70)", [N]))).rejects.toThrow(/row-level security/);
  });

  it("shows readings to a partner only after you share heart data", async () => {
    expect(await asUser(db, P, () => rows("select * from public.vitals where user_id = $1", [N]))).toHaveLength(0);
    await asUser(db, N, () => rows("select public.set_consent('partner_sharing', true)"));
    await asUser(db, N, () => rows("select public.set_share_scope($1, 'heart', true)", [P]));
    expect(await asUser(db, P, () => rows("select * from public.vitals where user_id = $1", [N]))).toHaveLength(2);
    expect(await asUser(db, S, () => rows("select * from public.vitals where user_id = $1", [N]))).toHaveLength(0);
    await asUser(db, P, () => rows("update public.vitals set value = 200 where user_id = $1", [N]));
    expect((await rows<{ v: string }>("select max(value)::text v from public.vitals where user_id = $1 and kind = 'bp'", [N]))[0].v).toBe("128.0");
  });

  it("keeps device readings read-only, though you can delete them", async () => {
    const [d] = await rows<{ id: string }>("insert into public.vitals (user_id, kind, measured_at, value, provenance, source, external_id) values ($1, 'spo2', now(), 97, 'wearable', 'Health Connect', 'hc-1') returning id", [N]);
    await asUser(db, N, () => rows("update public.vitals set value = 99 where id = $1", [d.id]));
    expect((await rows<{ v: string }>("select value::text v from public.vitals where id = $1", [d.id]))[0].v).toBe("97.0");
    await expect(rows("insert into public.vitals (user_id, kind, measured_at, value, provenance, source, external_id) values ($1, 'spo2', now(), 98, 'wearable', 'Health Connect', 'hc-1')", [N])).rejects.toThrow(/duplicate key/);
    await asUser(db, N, () => rows("delete from public.vitals where id = $1", [d.id]));
    expect(await rows("select * from public.vitals where id = $1", [d.id])).toHaveLength(0);
  });
});

describe("journal", () => {
  it("requires the right fields for each kind", async () => {
    await asUser(db, N, () => rows("insert into public.journal_entries (user_id, kind, logged_at, name, severity) values ($1, 'symptom', now(), 'Headache', 2)", [N]));
    await asUser(db, N, () => rows("insert into public.journal_entries (user_id, kind, logged_at, mood, stress) values ($1, 'mood', now(), 4, 2)", [N]));
    await asUser(db, N, () => rows("insert into public.journal_entries (user_id, kind, logged_at, tags) values ($1, 'digestion', now(), '{bloating}')", [N]));
    await asUser(db, N, () => rows("insert into public.journal_entries (user_id, kind, logged_at, flow) values ($1, 'cycle', now(), 'light')", [N]));
    for (const sql of [
      "insert into public.journal_entries (user_id, kind, logged_at, name) values ($1, 'symptom', now(), 'Headache')",
      "insert into public.journal_entries (user_id, kind, logged_at) values ($1, 'mood', now())",
      "insert into public.journal_entries (user_id, kind, logged_at, note) values ($1, 'note', now(), '   ')",
      "insert into public.journal_entries (user_id, kind, logged_at, stool) values ($1, 'digestion', now(), 9)",
    ]) await expect(asUser(db, N, () => rows(sql, [N])), sql).rejects.toThrow(/check constraint/);
  });

  it("is never visible to anyone else, even with every share turned on", async () => {
    for (const scope of ["summary", "heart", "reports", "sleep"]) await asUser(db, N, () => rows("select public.set_share_scope($1, $2::public.share_scope, true)", [P, scope]));
    expect(await asUser(db, P, () => rows("select * from public.journal_entries where user_id = $1", [N]))).toHaveLength(0);
    expect(await asUser(db, N, () => rows("select * from public.journal_entries"))).toHaveLength(4);
  });
});
