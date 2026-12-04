import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { addUser, asUser, createDb } from "./harness.ts";

const N = "11111111-1111-4111-8111-111111111111";
const P = "22222222-2222-4222-8222-222222222222";
const S = "33333333-3333-4333-8333-333333333333";

let db: PGlite;
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const food = (key: string, extra = "", vals = "") =>
  `insert into public.foods (key, name, category, unit, kcal, protein_g, carbs_g, fat_g, fibre_g, source, owner_id${extra}) values ('${key}', 'Thing', 'snack', 'g', 400, 10, 60, 12, 3, 'Nutrition label', $1${vals})`;

beforeAll(async () => {
  db = await createDb();
  await addUser(db, N, "Nanditha");
  await addUser(db, P, "Pramod");
  await addUser(db, S, "Stranger");
  const code = (await asUser(db, N, () => rows<{ c: string }>("select public.create_household_invite() as c")))[0].c;
  await asUser(db, P, () => rows("select public.accept_household_invite($1)", [code]));
}, 60_000);

describe("own foods", () => {
  it("saves packaged foods with a barcode once per person", async () => {
    await asUser(db, N, () => rows(food("u_oats1", ", barcode, sugar_g, salt_g", ", '8901088000000', 3.1, 2"), [N]));
    await expect(asUser(db, N, () => rows(food("u_oats2", ", barcode", ", '8901088000000'"), [N]))).rejects.toThrow(/duplicate key/);
    await asUser(db, S, () => rows(food("u_oats3", ", barcode", ", '8901088000000'"), [S]));
    await expect(asUser(db, N, () => rows(food("u_bad", ", barcode", ", '12ab'"), [N]))).rejects.toThrow(/check constraint/);
  });

  it("keeps barcodes and recipes off reference foods", async () => {
    await expect(rows(food("ref_thing", ", barcode", ", '12345678'"), [null])).rejects.toThrow(/foods_own_extras/);
  });

  it("checks the recipe shape", async () => {
    await asUser(db, N, () => rows(food("u_pappu", ", recipe", `, '{"servings": 4, "ingredients": [{"food_key": "toor_dal", "amount": 200}]}'`), [N]));
    await expect(asUser(db, N, () => rows(food("u_empty", ", recipe", `, '{"servings": 4, "ingredients": []}'`), [N]))).rejects.toThrow(/check constraint/);
  });
});

describe("kitchen budget", () => {
  it("is shared by the household and hidden from others", async () => {
    await asUser(db, N, () => rows("insert into public.kitchen_settings (weekly_budget_inr) values (2500)"));
    expect(await asUser(db, P, () => rows("select weekly_budget_inr from public.kitchen_settings"))).toEqual([{ weekly_budget_inr: 2500 }]);
    await asUser(db, P, () => rows("update public.kitchen_settings set weekly_budget_inr = 3000"));
    expect(await asUser(db, S, () => rows("select * from public.kitchen_settings"))).toHaveLength(0);
    const [{ scope }] = await rows<{ scope: string }>("select scope_id scope from public.kitchen_settings");
    await expect(asUser(db, S, () => rows("insert into public.kitchen_settings (scope_id, weekly_budget_inr) values ($1, 500) on conflict (scope_id) do update set weekly_budget_inr = 500", [scope]))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, N, () => rows("update public.kitchen_settings set weekly_budget_inr = 50"))).rejects.toThrow(/check constraint/);
    expect((await rows<{ v: number }>("select weekly_budget_inr v from public.kitchen_settings"))[0].v).toBe(3000);
  });
});
