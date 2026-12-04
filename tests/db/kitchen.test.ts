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

describe("kitchen and grocery list", () => {
  it("shares the kitchen and the list within the household, and with nobody else", async () => {
    await asUser(db, N, () => rows("insert into public.pantry_items (food_key, name, quantity, unit) values ('rice_raw', 'Rice', 2000, 'g')"));
    await asUser(db, P, () => rows("insert into public.grocery_items (origin, food_key, name, quantity) values ('manual', 'egg', 'Eggs', 6)"));
    const pSees = await asUser(db, P, () => rows<{ name: string }>("select name from public.pantry_items"));
    expect(pSees.map((r) => r.name)).toEqual(["Rice"]);
    const nSees = await asUser(db, N, () => rows<{ name: string }>("select name from public.grocery_items"));
    expect(nSees.map((r) => r.name)).toEqual(["Eggs"]);
    expect(await asUser(db, S, () => rows("select * from public.pantry_items"))).toHaveLength(0);
    expect(await asUser(db, S, () => rows("select * from public.grocery_items"))).toHaveLength(0);
    const household = (await rows<{ household_id: string }>("select household_id from public.household_members where user_id = $1", [N]))[0].household_id;
    await expect(asUser(db, S, () => rows("insert into public.pantry_items (scope_id, name) values ($1, 'Sneaky')", [household]))).rejects.toThrow(/row-level security/);
  });

  it("allows only one row per planned ingredient and per added item", async () => {
    await asUser(db, N, () => rows("insert into public.grocery_items (origin, food_key, name, status) values ('plan', 'tomato', 'Tomato', 'in_cart')"));
    await expect(asUser(db, P, () => rows("insert into public.grocery_items (origin, food_key, name) values ('plan', 'tomato', 'Tomato')"))).rejects.toThrow(/duplicate key/);
    await expect(asUser(db, N, () => rows("insert into public.grocery_items (origin, food_key, name) values ('manual', 'egg', 'Eggs')"))).rejects.toThrow(/duplicate key/);
    await asUser(db, N, () => rows("insert into public.grocery_items (origin, name) values ('manual', 'Dish soap')"));
    await expect(asUser(db, N, () => rows("insert into public.grocery_items (origin, name) values ('manual', 'dish SOAP')"))).rejects.toThrow(/duplicate key/);
  });

  it("applies a confirmed purchase once, adds stock and price, and clears the bought rows", async () => {
    const [{ id }] = await asUser(db, N, () => rows<{ id: string }>("select id from public.grocery_items where food_key = 'tomato'"));
    const changes = JSON.stringify([
      { food_key: "tomato", name: "Tomato", unit: "g", delta: 500, price_per_unit: 40 },
      { food_key: "rice_raw", name: "Rice", unit: "g", delta: 1000 },
    ]);
    const first = await asUser(db, P, () => rows<{ ok: boolean }>("select public.kitchen_apply('buy:trip-1', 'purchase', $1::jsonb, array[$2]::uuid[]) as ok", [changes, id]));
    const again = await asUser(db, N, () => rows<{ ok: boolean }>("select public.kitchen_apply('buy:trip-1', 'purchase', $1::jsonb, array[$2]::uuid[]) as ok", [changes, id]));
    expect([first[0].ok, again[0].ok]).toEqual([true, false]);
    const stock = await asUser(db, N, () => rows<{ food_key: string; quantity: string; price_per_unit: string | null; source: string }>("select food_key, quantity, price_per_unit, source from public.pantry_items order by food_key"));
    expect(stock.map((s) => [s.food_key, Number(s.quantity), s.price_per_unit == null ? null : Number(s.price_per_unit)])).toEqual([["rice_raw", 3000, null], ["tomato", 500, 40]]);
    expect(await asUser(db, N, () => rows("select * from public.grocery_items where food_key = 'tomato'"))).toHaveLength(0);
  });

  it("takes a cooked meal off the stock once, never below zero, and never invents stock", async () => {
    const used = JSON.stringify([{ food_key: "rice_raw", delta: -3500 }, { food_key: "tomato", delta: -100 }, { food_key: "paneer", delta: -200 }]);
    const ok = await asUser(db, N, () => rows<{ ok: boolean }>("select public.kitchen_apply('use:2026-12-04:lunch', 'usage', $1::jsonb, '{}', '2026-12-04', 'lunch') as ok", [used]));
    const twice = await asUser(db, P, () => rows<{ ok: boolean }>("select public.kitchen_apply('use:2026-12-04:lunch', 'usage', $1::jsonb, '{}', '2026-12-04', 'lunch') as ok", [used]));
    expect([ok[0].ok, twice[0].ok]).toEqual([true, false]);
    const stock = await asUser(db, P, () => rows<{ food_key: string; quantity: string }>("select food_key, quantity from public.pantry_items order by food_key"));
    expect(stock.map((s) => [s.food_key, Number(s.quantity)])).toEqual([["rice_raw", 0], ["tomato", 400]]);
    const ev = await asUser(db, P, () => rows<{ plan_date: string; slot: string }>("select plan_date::text, slot::text from public.kitchen_events where kind = 'usage'"));
    expect(ev).toEqual([{ plan_date: "2026-12-04", slot: "lunch" }]);
    await expect(asUser(db, null, () => rows("select public.kitchen_apply('x:1', 'adjust', '[]'::jsonb)"))).rejects.toThrow();
  });
});
