import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { addUser, asUser, createDb } from "./harness.ts";

const A = "21111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
let db: PGlite;
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

beforeAll(async () => {
  db = await createDb();
  await addUser(db, A, "Asha");
  await addUser(db, B, "Bala");
}, 60_000);

describe("fitness tables", () => {
  it("lets you save your own fitness profile and checks its values", async () => {
    await asUser(db, A, () => rows("insert into public.fitness_profiles (goal, days_per_week, equipment, restrictions) values ('strength', 4, '{dumbbells}', '{knee,no_jumping}')"));
    expect((await rows("select goal from public.fitness_profiles where user_id = $1", [A]))[0]).toMatchObject({ goal: "strength" });
    await expect(asUser(db, A, () => rows("update public.fitness_profiles set restrictions = '{elbow}'"))).rejects.toThrow(/check constraint/);
    await expect(asUser(db, A, () => rows("update public.fitness_profiles set days_per_week = 7"))).rejects.toThrow(/check constraint/);
  });

  it("keeps plans and logs private", async () => {
    const [plan] = await asUser(db, A, () => rows<{ id: string }>("insert into public.workout_plans (week_start, plan) values ('2026-12-07', '{\"version\":1}') returning id"));
    await asUser(db, A, () => rows("insert into public.workout_logs (performed_on, plan_id, title, duration_min, rpe) values ('2026-12-07', $1, 'Full body A', 35, 7)", [plan.id]));
    expect(await asUser(db, B, () => rows("select * from public.workout_logs"))).toHaveLength(0);
    expect(await asUser(db, B, () => rows("select * from public.workout_plans"))).toHaveLength(0);
    // Someone else can't attach their log to your plan.
    await expect(asUser(db, B, () => rows("insert into public.workout_logs (performed_on, plan_id, title, duration_min) values ('2026-12-07', $1, 'x', 10)", [plan.id]))).rejects.toThrow(/row-level security/);
  });

  it("plans start on a Monday", async () => {
    await expect(asUser(db, A, () => rows("insert into public.workout_plans (week_start, plan) values ('2026-12-08', '{}')"))).rejects.toThrow(/check constraint/);
  });

  it("mirrors a workout into activity, follows edits, and removes it on delete", async () => {
    const [log] = await asUser(db, A, () => rows<{ id: string }>("insert into public.workout_logs (performed_on, kind, title, duration_min) values ('2026-12-08', 'cardio', 'Brisk walk', 30) returning id"));
    let s = await rows<{ exercise_type: string; duration_min: number; provenance: string }>("select exercise_type, duration_min, provenance::text from public.exercise_sessions where external_id = $1", [`workout-${log.id}`]);
    expect(s[0]).toMatchObject({ exercise_type: "cardio", duration_min: 30, provenance: "self_reported" });
    await asUser(db, A, () => rows("update public.workout_logs set duration_min = 45, user_id = $2 where id = $1", [log.id, B]));
    s = await rows("select duration_min from public.exercise_sessions where external_id = $1 and user_id = $2", [`workout-${log.id}`, A]);
    expect(s[0]).toMatchObject({ duration_min: 45 });
    await asUser(db, A, () => rows("delete from public.workout_logs where id = $1", [log.id]));
    expect(await rows("select 1 from public.exercise_sessions where external_id = $1", [`workout-${log.id}`])).toHaveLength(0);
  });

  it("only records a pain area when pain is ticked", async () => {
    await expect(asUser(db, A, () => rows("insert into public.workout_logs (performed_on, title, duration_min, pain, pain_area) values ('2026-12-08', 'x', 10, false, 'knee')"))).rejects.toThrow(/check constraint/);
  });
});
