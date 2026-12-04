import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { addUser, asUser, createDb } from "./harness.ts";

const N = "11111111-1111-4111-8111-111111111111";
const P = "22222222-2222-4222-8222-222222222222";

let db: PGlite;
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

beforeAll(async () => {
  db = await createDb();
  await addUser(db, N, "Nanditha");
  await addUser(db, P, "Pramod");
  const code = (await asUser(db, N, () => rows<{ c: string }>("select public.create_household_invite() as c")))[0].c;
  await asUser(db, P, () => rows("select public.accept_household_invite($1)", [code]));
}, 60_000);

describe("health profile", () => {
  it("saves the new fields and rejects values outside the allowed choices", async () => {
    await asUser(db, N, () => rows(
      "update public.profiles set language = 'te', health_focus = '{sleep,blood_sugar}', sleep_quality = 'poor', stress_level = 'high', smoking = 'never', alcohol = 'none', work_pattern = 'shift' where id = $1", [N]));
    const [p] = await asUser(db, N, () => rows<{ language: string; health_focus: string[] }>("select language, health_focus from public.profiles where id = $1", [N]));
    expect(p).toEqual({ language: "te", health_focus: ["sleep", "blood_sugar"] });
    await expect(asUser(db, N, () => rows("update public.profiles set language = 'fr' where id = $1", [N]))).rejects.toThrow(/check constraint/);
    await expect(asUser(db, N, () => rows("update public.profiles set health_focus = '{sleep,astrology}' where id = $1", [N]))).rejects.toThrow(/check constraint/);
    await expect(asUser(db, N, () => rows("update public.profiles set alcohol = 'lots' where id = $1", [N]))).rejects.toThrow(/check constraint/);
  });

  it("keeps lifestyle answers private, even from the household", async () => {
    expect(await asUser(db, P, () => rows("select smoking, alcohol, life_stage from public.profiles where id = $1", [N]))).toHaveLength(0);
    await asUser(db, P, () => rows("update public.profiles set smoking = 'current' where id = $1", [N]));
    expect((await rows<{ smoking: string }>("select smoking from public.profiles where id = $1", [N]))[0].smoking).toBe("never");
  });

  it("does not accept a weight-loss goal during pregnancy or breastfeeding", async () => {
    await asUser(db, N, () => rows("update public.profiles set life_stage = 'pregnant' where id = $1", [N]));
    await expect(asUser(db, N, () => rows("insert into public.goals (user_id, goal_type, target_weight_kg) values ($1, 'lose', 60)", [N]))).rejects.toThrow(/paused during pregnancy/);
    await asUser(db, N, () => rows("insert into public.goals (user_id, goal_type, target_weight_kg) values ($1, 'maintain', 64)", [N]));
    await asUser(db, N, () => rows("update public.profiles set life_stage = 'none' where id = $1", [N]));
    await asUser(db, N, () => rows("update public.goals set active = false where user_id = $1", [N]));
    await asUser(db, N, () => rows("insert into public.goals (user_id, goal_type, target_weight_kg) values ($1, 'lose', 60)", [N]));
  });
});
