import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { addUser, asUser, createDb } from "./harness.ts";

const N = "11111111-1111-4111-8111-111111111111";
let db: PGlite;
let labId: string;
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

beforeAll(async () => {
  db = await createDb();
  await addUser(db, N, "Nanditha");
  const [doc] = await rows<{ id: string }>("insert into public.medical_documents (user_id, storage_path, file_name, mime_type, size_bytes, status, progress) values ($1, $2, 'r.pdf', 'application/pdf', 100, 'processing', 'reading') returning id", [N, `${N}/r.pdf`]);
  [{ id: labId }] = await rows<{ id: string }>("insert into public.lab_results (user_id, document_id, test_code, test_name, value, unit, collected_on, needs_check, check_reason) values ($1, $2, 'hba1c', 'HbA1c', 61, '%', '2026-11-20', true, 'Not possible') returning id", [N, doc.id]);
}, 60_000);

describe("correcting a value read from a report", () => {
  it("keeps what was read, and that can't be rewritten", async () => {
    await asUser(db, N, () => rows("update public.lab_results set value = 6.1, needs_check = false, verified_at = now() where id = $1", [labId]));
    let [r] = await rows<{ value: string; original_value: string; corrected: boolean; needs_check: boolean }>("select value::text, original_value::text, corrected, needs_check from public.lab_results where id = $1", [labId]);
    expect(r).toMatchObject({ value: "6.1", original_value: "61", corrected: true, needs_check: false });
    await asUser(db, N, () => rows("update public.lab_results set value = 6.2, original_value = 6.2, corrected = false where id = $1", [labId]));
    [r] = await rows("select value::text, original_value::text, corrected, needs_check from public.lab_results where id = $1", [labId]);
    expect(r).toMatchObject({ value: "6.2", original_value: "61", corrected: true });
  });

  it("doesn't let a person move a result to another date or document", async () => {
    await asUser(db, N, () => rows("update public.lab_results set collected_on = '2020-01-01', document_id = null where id = $1", [labId]));
    expect((await rows<{ d: string; doc: string | null }>("select collected_on::text d, document_id doc from public.lab_results where id = $1", [labId]))[0]).toMatchObject({ d: "2026-11-20" });
    expect((await rows<{ doc: string | null }>("select document_id doc from public.lab_results where id = $1", [labId]))[0].doc).not.toBeNull();
  });

  it("only accepts known progress stages", async () => {
    await expect(rows("update public.medical_documents set progress = 'dancing'")).rejects.toThrow(/check constraint/);
  });
});
