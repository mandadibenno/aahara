import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { addUser, asService, asUser, createDb } from "./harness.ts";

const N = "11111111-1111-4111-8111-111111111111"; // Nanditha
const P = "22222222-2222-4222-8222-222222222222"; // Pramod
const S = "33333333-3333-4333-8333-333333333333"; // stranger

let db: PGlite;

async function rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}

beforeAll(async () => {
  db = await createDb();
  await addUser(db, N, "Nanditha");
  await addUser(db, P, "Pramod");
  await addUser(db, S, "Stranger");
});

describe("account setup", () => {
  it("creates a profile and settings for each new user", async () => {
    const r = await rows<{ display_name: string }>("select display_name from public.profiles order by display_name");
    expect(r.map((x) => x.display_name)).toEqual(["Nanditha", "Pramod", "Stranger"]);
    expect((await rows("select * from public.user_settings")).length).toBe(3);
  });
  it("loads the reference food table for signed-in users only", async () => {
    const n = await asUser(db, N, () => rows<{ c: number }>("select count(*)::int as c from public.foods"));
    expect(n[0].c).toBe(154);
    await expect(asUser(db, null, () => rows("select * from public.foods"))).rejects.toThrow(/permission denied/);
  });
});

describe("data isolation", () => {
  it("keeps each person's weight private by default", async () => {
    await asUser(db, N, () => rows("insert into public.weight_logs (user_id, weight_kg) values ($1, 78)", [N]));
    await asUser(db, P, () => rows("insert into public.weight_logs (user_id, weight_kg) values ($1, 86)", [P]));
    const seenByP = await asUser(db, P, () => rows<{ user_id: string }>("select user_id from public.weight_logs"));
    expect(seenByP.map((r) => r.user_id)).toEqual([P]);
  });
  it("blocks writing rows for someone else", async () => {
    await expect(asUser(db, P, () => rows("insert into public.weight_logs (user_id, weight_kg) values ($1, 60)", [N]))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, P, () => rows("insert into public.food_logs (user_id, log_date, meal_slot, input_method) values ($1, '2026-12-01', 'lunch', 'text')", [N]))).rejects.toThrow(/row-level security/);
  });
  it("does not let clients pretend wearable or clinical data is self-reported", async () => {
    await expect(asUser(db, N, () => rows("insert into public.weight_logs (user_id, weight_kg, provenance) values ($1, 77, 'wearable')", [N]))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, N, () => rows("insert into public.wearable_daily (user_id, date, metric, value) values ($1, '2026-12-01', 'steps', 99999)", [N]))).rejects.toThrow(/row-level security/);
  });
});

describe("household and consent-based sharing", () => {
  let code = "";
  it("pairs a couple with a one-time invite code", async () => {
    code = (await asUser(db, N, () => rows<{ c: string }>("select public.create_household_invite() as c")))[0].c;
    expect(code).toMatch(/^[0-9A-F]{5}-[0-9A-F]{5}$/);
    await expect(asUser(db, N, () => rows("select public.accept_household_invite($1)", [code]))).rejects.toThrow(/own invite/);
    await asUser(db, P, () => rows("select public.accept_household_invite($1)", [code.toLowerCase().replace("-", " ")]));
    await expect(asUser(db, S, () => rows("select public.accept_household_invite($1)", [code]))).rejects.toThrow(/invalid or has expired/);
    const members = await asUser(db, P, () => rows<{ display_name: string; is_me: boolean }>("select display_name, is_me from public.my_household()"));
    expect(members).toEqual([{ display_name: "Nanditha", is_me: false }, { display_name: "Pramod", is_me: true }]);
  });
  it("shares nothing until the owner consents and grants a scope", async () => {
    let seen = await asUser(db, P, () => rows("select * from public.weight_logs where user_id = $1", [N]));
    expect(seen).toHaveLength(0);
    await expect(asUser(db, N, () => rows("select public.set_share_scope($1, 'weight', true)", [P]))).rejects.toThrow(/consent/);
    await asUser(db, N, () => rows("select public.set_consent('partner_sharing', true)"));
    await asUser(db, N, () => rows("select public.set_share_scope($1, 'weight', true)", [P]));
    seen = await asUser(db, P, () => rows("select * from public.weight_logs where user_id = $1", [N]));
    expect(seen).toHaveLength(1);
    // Weight scope does not open medical reports or food logs.
    await asUser(db, N, () => rows("insert into public.lab_results (user_id, test_code, test_name, value, collected_on, provenance) values ($1, 'tsh', 'TSH', 1.13, '2026-11-27', 'self_reported')", [N]));
    expect(await asUser(db, P, () => rows("select * from public.lab_results where user_id = $1", [N]))).toHaveLength(0);
  });
  it("never shares with people outside the household", async () => {
    await expect(asUser(db, N, () => rows("select public.set_share_scope($1, 'weight', true)", [S]))).rejects.toThrow(/household/);
    expect(await asUser(db, S, () => rows("select * from public.weight_logs where user_id = $1", [N]))).toHaveLength(0);
  });
  it("records sharing changes in the audit log", async () => {
    const log = await asUser(db, N, () => rows<{ action: string; entity: string }>("select action, entity from public.audit_log where entity = 'share_grants'"));
    expect(log).toEqual([{ action: "insert", entity: "share_grants" }]);
    expect(await asUser(db, P, () => rows("select * from public.audit_log where user_id = $1", [N]))).toHaveLength(0);
  });
  it("withdrawing consent removes access at once", async () => {
    await asUser(db, N, () => rows("select public.set_consent('partner_sharing', false)"));
    expect(await asUser(db, P, () => rows("select * from public.weight_logs where user_id = $1", [N]))).toHaveLength(0);
  });
});

describe("meal plans and groceries", () => {
  it("shows a shared plan only to its members", async () => {
    await asService(db, () =>
      rows("insert into public.meal_plans (plan_date, owner_id, member_ids, content) values ('2026-12-02', $1, $2, '{\"meals\": []}')", [N, [N, P]]),
    );
    expect(await asUser(db, P, () => rows("select id from public.meal_plans"))).toHaveLength(1);
    expect(await asUser(db, S, () => rows("select id from public.meal_plans"))).toHaveLength(0);
    await expect(asUser(db, N, () => rows("insert into public.meal_plans (plan_date, owner_id, member_ids, content) values ('2026-12-03', $1, $2, '{}')", [N, [N]]))).rejects.toThrow(/row-level security/);
  });
  it("only lets grocery lists include household members", async () => {
    await asUser(db, N, () => rows("insert into public.grocery_lists (owner_id, member_ids, start_date, end_date) values ($1, $2, '2026-12-01', '2026-12-07')", [N, [N, P]]));
    await expect(asUser(db, N, () => rows("insert into public.grocery_lists (owner_id, member_ids, start_date, end_date) values ($1, $2, '2026-12-01', '2026-12-07')", [N, [N, S]]))).rejects.toThrow(/row-level security/);
  });
});

describe("cross-account protections", () => {
  it("refuses document records that point at someone else's storage folder", async () => {
    await expect(asUser(db, S, () => rows(
      "insert into public.medical_documents (user_id, storage_path, file_name, mime_type, size_bytes) values ($1, $2, 'x.pdf', 'application/pdf', 10)",
      [S, `${N}/stolen.pdf`],
    ))).rejects.toThrow(/row-level security/);
    await asUser(db, S, () => rows(
      "insert into public.medical_documents (user_id, storage_path, file_name, mime_type, size_bytes) values ($1, $2, 'mine.pdf', 'application/pdf', 10)",
      [S, `${S}/mine.pdf`],
    ));
    await expect(asUser(db, S, () => rows("update public.medical_documents set storage_path = $1 where user_id = $2", [`${N}/stolen.pdf`, S]))).rejects.toThrow(/row-level security/);
  });
  it("refuses lab results attached to someone else's document", async () => {
    const doc = (await asUser(db, N, () => rows<{ id: string }>(
      "insert into public.medical_documents (user_id, storage_path, file_name, mime_type, size_bytes) values ($1, $2, 'r.pdf', 'application/pdf', 10) returning id",
      [N, `${N}/r.pdf`],
    )))[0].id;
    await expect(asUser(db, S, () => rows(
      "insert into public.lab_results (user_id, document_id, test_code, test_name, value, collected_on, provenance) values ($1, $2, 'hdl', 'HDL', 40, '2026-12-01', 'self_reported')",
      [S, doc],
    ))).rejects.toThrow(/row-level security/);
  });
  it("does not let food logs claim clinical or wearable provenance", async () => {
    await expect(asUser(db, N, () => rows(
      "insert into public.food_logs (user_id, log_date, meal_slot, input_method, provenance) values ($1, '2026-12-01', 'lunch', 'text', 'clinical')",
      [N],
    ))).rejects.toThrow(/row-level security/);
  });
  it("does not let a grocery list be widened to outsiders", async () => {
    await expect(asUser(db, N, () => rows("update public.grocery_lists set member_ids = $1 where owner_id = $2", [[N, P, S], N]))).rejects.toThrow(/row-level security/);
  });
});

describe("storage", () => {
  it("lets people upload only into their own folder", async () => {
    await asUser(db, N, () => rows("insert into storage.objects (bucket_id, name, owner) values ('medical-documents', $1, $2)", [`${N}/report.pdf`, N]));
    await expect(asUser(db, N, () => rows("insert into storage.objects (bucket_id, name, owner) values ('medical-documents', $1, $2)", [`${P}/report.pdf`, N]))).rejects.toThrow(/row-level security/);
    expect(await asUser(db, P, () => rows("select * from storage.objects"))).toHaveLength(0);
  });
});

describe("background agent queue", () => {
  it("is not callable by app users", async () => {
    await expect(asUser(db, N, () => rows("select public.enqueue_due_agent_tasks()"))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, N, () => rows("select * from public.claim_agent_tasks(1)"))).rejects.toThrow(/permission denied/);
  });
  it("queues one shared plan for the couple and one for the stranger, without duplicates", async () => {
    await db.query("update public.profiles set onboarded_at = now()");
    await db.query("update public.user_settings set plan_prep_time = '00:00'");
    await asService(db, () => rows("select public.enqueue_due_agent_tasks()"));
    await asService(db, () => rows("select public.enqueue_due_agent_tasks()"));
    const plans = await rows<{ household_id: string | null; user_id: string | null }>("select household_id, user_id from public.agent_tasks where kind = 'daily_plan'");
    expect(plans).toHaveLength(2);
    expect(plans.filter((p) => p.household_id)).toHaveLength(1);
    expect(plans.find((p) => p.user_id)?.user_id).toBe(S);
    expect(await rows("select * from public.agent_tasks where kind = 'daily_summary'")).toHaveLength(3);
    // Pramod can see the shared household task, the stranger cannot.
    expect(await asUser(db, P, () => rows("select * from public.agent_tasks where kind = 'daily_plan'"))).toHaveLength(1);
  });
  it("claims tasks once and retries failures with backoff", async () => {
    const claimed = await asService(db, () => rows<{ id: string; attempts: number; status: string }>("select * from public.claim_agent_tasks(10)"));
    expect(claimed.length).toBeGreaterThanOrEqual(5);
    expect(claimed.every((t) => t.status === "running" && t.attempts === 1)).toBe(true);
    expect(await asService(db, () => rows("select * from public.claim_agent_tasks(10)"))).toHaveLength(0);
    const [a, b] = claimed;
    const failed = await asService(db, () => rows<{ s: string }>("select public.finish_agent_task($1, false, null, 'boom') as s", [a.id]));
    expect(failed[0].s).toBe("queued");
    const later = await rows<{ later: boolean }>("select scheduled_for > now() + interval '50 seconds' and scheduled_for < now() + interval '2 minutes' as later from public.agent_tasks where id = $1", [a.id]);
    expect(later[0].later).toBe(true);
    const ok = await asService(db, () => rows<{ s: string }>("select public.finish_agent_task($1, true, '{\"ok\": true}') as s", [b.id]));
    expect(ok[0].s).toBe("succeeded");
  });
  it("gives up after the maximum attempts", async () => {
    const id = (await rows<{ id: string }>("insert into public.agent_tasks (kind, user_id, idempotency_key, attempts, max_attempts, status) values ('daily_summary', $1, 'test-dead', 3, 3, 'running') returning id", [S]))[0].id;
    const s = await asService(db, () => rows<{ s: string }>("select public.finish_agent_task($1, false, null, 'still failing') as s", [id]));
    expect(s[0].s).toBe("dead");
  });
  it("cancels queued AI work when AI consent is withdrawn", async () => {
    await rows("insert into public.agent_tasks (kind, user_id, idempotency_key) values ('weekly_report', $1, 'test-cancel')", [S]);
    await asUser(db, S, () => rows("select public.set_consent('ai_processing', false)"));
    const t = await rows<{ status: string }>("select status from public.agent_tasks where idempotency_key = 'test-cancel'");
    expect(t[0].status).toBe("cancelled");
  });
});

describe("reminders", () => {
  it("seeds defaults once and resets the schedule when edited", async () => {
    const n = await asUser(db, N, () => rows<{ n: number }>("select public.seed_default_reminders() as n"));
    expect(n[0].n).toBe(13);
    expect((await asUser(db, N, () => rows<{ n: number }>("select public.seed_default_reminders() as n")))[0].n).toBe(0);
    await db.query("update public.reminders set next_fire_at = now() where user_id = $1", [N]);
    await asUser(db, N, () => rows("update public.reminders set schedule = '{\"times\": [\"09:00\"]}' where user_id = $1 and kind = 'walk'", [N]));
    const r = await rows<{ next_fire_at: string | null }>("select next_fire_at from public.reminders where user_id = $1 and kind = 'walk'", [N]);
    expect(r[0].next_fire_at).toBeNull();
  });
});

describe("wellness activities", () => {
  let household = "";
  it("keeps habit check-ins private until the summary scope is shared", async () => {
    await asUser(db, P, () => rows("insert into public.habit_checkins (user_id, checkin_date, habit) values ($1, '2026-12-02', 'hydration')", [P]));
    await expect(asUser(db, P, () => rows("insert into public.habit_checkins (user_id, checkin_date, habit) values ($1, '2026-12-02', 'hydration')", [P]))).rejects.toThrow(/duplicate/);
    await expect(asUser(db, N, () => rows("insert into public.habit_checkins (user_id, checkin_date, habit) values ($1, '2026-12-02', 'hydration')", [P]))).rejects.toThrow(/row-level security/);
    let seen = await asUser(db, N, () => rows("select * from public.habit_checkins where user_id = $1", [P]));
    expect(seen).toHaveLength(0);
    await asUser(db, P, () => rows("select public.set_consent('partner_sharing', true)"));
    await asUser(db, P, () => rows("select public.set_share_scope($1, 'summary', true)", [N]));
    seen = await asUser(db, N, () => rows("select * from public.habit_checkins where user_id = $1", [P]));
    expect(seen).toHaveLength(1);
  });
  it("keeps breathing sessions strictly private", async () => {
    await asUser(db, P, () => rows("insert into public.mindful_sessions (user_id, seconds) values ($1, 120)", [P]));
    expect(await asUser(db, N, () => rows("select * from public.mindful_sessions"))).toHaveLength(0);
  });
  it("lets only household members create and join couple challenges", async () => {
    household = (await asUser(db, N, () => rows<{ household_id: string }>("select household_id from public.household_members where user_id = $1", [N])))[0].household_id;
    const c = (await asUser(db, N, () => rows<{ id: string }>(
      "insert into public.couple_challenges (household_id, kind, title, target, starts_on, ends_on, created_by) values ($1, 'walk_together', 'Evening walks', 5, '2026-12-01', '2026-12-07', $2) returning id",
      [household, N],
    )))[0].id;
    await asUser(db, P, () => rows("insert into public.couple_challenge_entries (challenge_id, user_id, entry_date) values ($1, $2, '2026-12-02')", [c, P]));
    await expect(asUser(db, P, () => rows("insert into public.couple_challenge_entries (challenge_id, user_id, entry_date) values ($1, $2, '2026-12-20')", [c, P]))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, S, () => rows("insert into public.couple_challenge_entries (challenge_id, user_id, entry_date) values ($1, $2, '2026-12-02')", [c, S]))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, S, () => rows(
      "insert into public.couple_challenges (household_id, kind, title, target, starts_on, ends_on, created_by) values ($1, 'custom', 'Sneaky', 3, '2026-12-01', '2026-12-03', $2)",
      [household, S],
    ))).rejects.toThrow(/row-level security/);
    expect(await asUser(db, S, () => rows("select * from public.couple_challenges"))).toHaveLength(0);
    expect(await asUser(db, N, () => rows("select * from public.couple_challenge_entries"))).toHaveLength(1);
  });
  it("delivers encouragements only between partners", async () => {
    await asUser(db, N, () => rows("insert into public.encouragements (household_id, from_user, to_user, emoji, message) values ($1, $2, $3, '💚', 'Proud of you')", [household, N, P]));
    await expect(asUser(db, S, () => rows("insert into public.encouragements (household_id, from_user, to_user, message) values ($1, $2, $3, 'hi')", [household, S, P]))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, N, () => rows("insert into public.encouragements (household_id, from_user, to_user, message) values ($1, $2, $3, 'hi')", [household, N, N]))).rejects.toThrow();
    const inbox = await asUser(db, P, () => rows<{ message: string }>("select message from public.encouragements where to_user = $1", [P]));
    expect(inbox.map((r) => r.message)).toEqual(["Proud of you"]);
    expect(await asUser(db, S, () => rows("select * from public.encouragements"))).toHaveLength(0);
    await asUser(db, P, () => rows("update public.encouragements set read_at = now() where to_user = $1", [P]));
    await asUser(db, N, () => rows("update public.encouragements set message = 'edited' where from_user = $1", [N]));
    const after = await asUser(db, P, () => rows<{ message: string; read_at: string | null }>("select message, read_at from public.encouragements"));
    expect(after[0].message).toBe("Proud of you");
    expect(after[0].read_at).not.toBeNull();
  });
});

describe("location, hub and automations", () => {
  let office = "";
  it("keeps places and visits private, even from a partner who shares everything else", async () => {
    office = (await asUser(db, P, () => rows<{ id: string }>("insert into public.places (user_id, name, kind, lat, lng) values ($1, 'Office', 'office', 17.44, 78.38) returning id", [P])))[0].id;
    await asUser(db, P, () => rows("insert into public.place_visits (user_id, place_id, arrived_at, source) values ($1, $2, now() - interval '2 hours', 'manual')", [P, office]));
    expect(await asUser(db, N, () => rows("select * from public.places where user_id = $1", [P]))).toHaveLength(0);
    expect(await asUser(db, N, () => rows("select * from public.place_visits where user_id = $1", [P]))).toHaveLength(0);
    const t = await asUser(db, P, () => rows<{ name: string; visits: number }>("select name, visits::int as visits from public.place_time(now() - interval '1 day', now())"));
    expect(t).toEqual([{ name: "Office", visits: 1 }]);
  });
  it("does not let anyone forge geofence visits or use someone else's place", async () => {
    await expect(asUser(db, P, () => rows("insert into public.place_visits (user_id, place_id, arrived_at, source) values ($1, $2, now(), 'geofence')", [P, office]))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, N, () => rows("insert into public.place_visits (user_id, place_id, arrived_at, source) values ($1, $2, now(), 'manual')", [N, office]))).rejects.toThrow(/row-level security/);
  });
  it("lets people pause tracking but not set their own mode", async () => {
    await asUser(db, P, () => rows("insert into public.user_context (user_id) values ($1)", [P]));
    await asUser(db, P, () => rows("update public.user_context set location_paused = true where user_id = $1", [P]));
    await expect(asUser(db, P, () => rows("update public.user_context set mode = 'gym' where user_id = $1", [P]))).rejects.toThrow(/permission denied/);
    expect((await rows<{ location_paused: boolean; mode: string }>("select location_paused, mode from public.user_context where user_id = $1", [P]))[0]).toEqual({ location_paused: true, mode: "none" });
  });
  it("shows the home hub only to its household, and only lets members change safe settings", async () => {
    const household = (await rows<{ household_id: string }>("select household_id from public.household_members where user_id = $1", [N]))[0].household_id;
    const hub = (await rows<{ id: string }>("insert into public.hubs (owner_id, household_id, token_hash) values ($1, $2, 'h') returning id", [N, household]))[0].id;
    await rows("insert into public.hub_devices (hub_id, kind, external_id, name, compatible) values ($1, 'camera', 'living', 'Living room', true)", [hub]);
    expect(await asUser(db, P, () => rows("select id from public.hubs"))).toHaveLength(1);
    expect(await asUser(db, S, () => rows("select id from public.hubs"))).toHaveLength(0);
    await asUser(db, P, () => rows("update public.hubs set vision_paused = true where id = $1", [hub]));
    await expect(asUser(db, P, () => rows("update public.hubs set token_hash = 'stolen' where id = $1", [hub]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, P, () => rows("update public.hub_devices set compatible = true where hub_id = $1", [hub]))).rejects.toThrow(/permission denied/);
    await asUser(db, P, () => rows("update public.hub_devices set enabled = true, approved_area = true where hub_id = $1", [hub]));
    await expect(asUser(db, P, () => rows("insert into public.announcements (hub_id, text, source, dedupe_key) values ($1, 'hi', 'x', 'k')", [hub]))).rejects.toThrow(/permission denied|row-level security/);
  });
  it("lets household members set the daily Alexa update times, and plays each update once", async () => {
    const hub = (await rows<{ id: string }>("select id from public.hubs limit 1"))[0].id;
    await asUser(db, P, () => rows("update public.hubs set brief_morning_at = '06:45', brief_evening_enabled = false where id = $1", [hub]));
    expect((await rows<{ brief_morning_at: string; brief_evening_enabled: boolean }>("select brief_morning_at, brief_evening_enabled from public.hubs where id = $1", [hub]))[0])
      .toEqual({ brief_morning_at: "06:45:00", brief_evening_enabled: false });
    expect(await asUser(db, S, () => rows("update public.hubs set brief_morning_at = '03:00' where id = $1 returning id", [hub]))).toHaveLength(0);
    // The same update for the same day can't be queued twice (e.g. after the scheduler or hub restarts).
    const long = "Good morning! ".repeat(50);
    await rows("insert into public.announcements (hub_id, text, source, dedupe_key) values ($1, $2, 'Morning update', 'brief:morning:2026-12-04')", [hub, long.trim()]);
    await expect(rows("insert into public.announcements (hub_id, text, source, dedupe_key) values ($1, 'again', 'Morning update', 'brief:morning:2026-12-04')", [hub])).rejects.toThrow(/duplicate key/);
    // A claim only takes rows still queued, so two collectors can't both speak one message.
    const first = await rows("update public.announcements set status = 'sending' where hub_id = $1 and status = 'queued' returning id", [hub]);
    const second = await rows("update public.announcements set status = 'sending' where hub_id = $1 and status = 'queued' returning id", [hub]);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);
  });
  it("lets people choose whether a reminder is read out", async () => {
    const r = (await rows<{ id: string }>("insert into public.reminders (user_id, kind, title, schedule) values ($1, 'grocery', 'Groceries', '{\"times\":[\"18:00\"]}') returning id", [P]))[0].id;
    await asUser(db, P, () => rows("update public.reminders set announce = false where id = $1", [r]));
    expect((await rows<{ announce: boolean }>("select announce from public.reminders where id = $1", [r]))[0].announce).toBe(false);
  });
  it("keeps automation rules and their history personal", async () => {
    await asUser(db, P, () => rows(`insert into public.automation_rules (user_id, name, trigger, actions) values ($1, 'Tea', '{"event":"schedule","at":"16:00"}', '[{"type":"notify","purpose":"hydration"}]')`, [P]));
    expect(await asUser(db, N, () => rows("select * from public.automation_rules where user_id = $1", [P]))).toHaveLength(0);
    await expect(asUser(db, N, () => rows(`insert into public.automation_rules (user_id, name, trigger, actions) values ($1, 'x', '{}', '[]')`, [P]))).rejects.toThrow(/row-level security/);
  });
  it("keeps look-now and workout requests personal and lets people only ask to stop them", async () => {
    const hub = (await rows<{ id: string }>("select id from public.hubs limit 1"))[0].id;
    const r = (await rows<{ id: string }>("insert into public.vision_requests (hub_id, user_id, kind, camera) values ($1, $2, 'coach', 'living_room') returning id", [hub, P]))[0].id;
    expect(await asUser(db, N, () => rows("select * from public.vision_requests"))).toHaveLength(0);
    await asUser(db, P, () => rows("update public.vision_requests set stop_requested = true where id = $1", [r]));
    await expect(asUser(db, P, () => rows("update public.vision_requests set status = 'done', result = '{\"reps\": 999}' where id = $1", [r]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, P, () => rows("insert into public.vision_requests (hub_id, user_id, kind) values ($1, $2, 'look')", [hub, P]))).rejects.toThrow(/permission denied|row-level security/);
    const row = (await rows<{ stop_requested: boolean; status: string }>("select stop_requested, status from public.vision_requests where id = $1", [r]))[0];
    expect(row).toEqual({ stop_requested: true, status: "queued" });
  });
  it("lets household members switch face recognition and Look now, but not take over the hub", async () => {
    const hub = (await rows<{ id: string }>("select id from public.hubs limit 1"))[0].id;
    await asUser(db, P, () => rows("update public.hubs set face_recognition = true, scene_ai = true where id = $1", [hub]));
    expect((await rows<{ face_recognition: boolean; scene_ai: boolean }>("select face_recognition, scene_ai from public.hubs where id = $1", [hub]))[0]).toEqual({ face_recognition: true, scene_ai: true });
    await expect(asUser(db, S, () => rows("update public.hubs set scene_ai = false where id = $1 returning id", [hub]))).resolves.toHaveLength(0);
  });
});

describe("account deletion", () => {
  it("removes every row that belongs to the person", async () => {
    await db.query("delete from auth.users where id = $1", [S]);
    const left = await rows<{ c: number }>(
      "select (select count(*) from public.profiles where id = $1) + (select count(*) from public.agent_tasks where user_id = $1) + (select count(*) from public.consents where user_id = $1) as c",
      [S],
    );
    expect(Number(left[0].c)).toBe(0);
  });
});
