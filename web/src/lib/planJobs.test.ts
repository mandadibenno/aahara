import { describe, expect, it } from "vitest";
import { retryRequest, statusForDate } from "./planJobs.ts";
import type { PlanJob } from "./planJobs.ts";

const now = Date.parse("2026-12-05T10:00:00Z");
const job = (p: Partial<PlanJob>): PlanJob => ({
  id: "j", status: "running", target_date: "2026-12-05", household_id: null, payload: {},
  last_error: null, created_at: "2026-12-05T09:58:00Z", finished_at: null, ...p,
});

describe("statusForDate", () => {
  it("shows a running job for its own date only", () => {
    const jobs = [job({})];
    expect(statusForDate(jobs, "2026-12-05", null, now).active?.id).toBe("j");
    expect(statusForDate(jobs, "2026-12-06", null, now).active).toBeNull();
  });

  it("marks later days of a week plan as waiting", () => {
    const jobs = [job({ payload: { then_dates: ["2026-12-06", "2026-12-07"], week_start: "2026-12-05" } })];
    const s = statusForDate(jobs, "2026-12-07", null, now);
    expect(s.active?.id).toBe("j");
    expect(s.waiting).toBe(true);
    expect(s.kind).toBe("week");
  });

  it("treats a retry waiting its turn as still active", () => {
    expect(statusForDate([job({ status: "failed" })], "2026-12-05", null, now).active).not.toBeNull();
  });

  it("reports a failure with its error until a newer plan replaces it", () => {
    const dead = job({ status: "dead", last_error: "No AI service", finished_at: "2026-12-05T09:59:00Z" });
    expect(statusForDate([dead], "2026-12-05", null, now).failed?.last_error).toBe("No AI service");
    expect(statusForDate([dead], "2026-12-05", "2026-12-05T09:59:30Z", now).failed).toBeNull();
    // An older plan doesn't hide a newer failure (a failed remake).
    expect(statusForDate([dead], "2026-12-05", "2026-12-04T18:00:00Z", now).failed).not.toBeNull();
  });

  it("ignores a failure followed by a newer success, and failures older than a day", () => {
    const dead = job({ id: "old", status: "dead", finished_at: "2026-12-05T09:00:00Z", created_at: "2026-12-05T08:59:00Z" });
    const ok = job({ id: "new", status: "succeeded", finished_at: "2026-12-05T09:30:00Z" });
    expect(statusForDate([ok, dead], "2026-12-05", null, now).failed).toBeNull();
    const stale = job({ status: "dead", finished_at: "2026-12-04T08:00:00Z", created_at: "2026-12-04T08:00:00Z" });
    expect(statusForDate([stale], "2026-12-05", null, now).failed).toBeNull();
  });

  it("describes a single-meal change", () => {
    const s = statusForDate([job({ payload: { only_slot: "dinner" } })], "2026-12-05", "2026-12-05T08:00:00Z", now);
    expect(s.kind).toBe("meal");
    expect(s.slot).toBe("dinner");
  });
});

describe("retryRequest", () => {
  it("repeats the same days, people and notes", () => {
    expect(retryRequest(job({ status: "dead", household_id: "h", payload: { then_dates: ["2026-12-06"], notes: "light", available_ingredients: "paneer" } })))
      .toEqual({ date: "2026-12-05", scope: "household", days: 2, notes: "light", available_ingredients: "paneer" });
    expect(retryRequest(job({ status: "dead", payload: { only_slot: "lunch", notes: null } })))
      .toEqual({ date: "2026-12-05", slot: "lunch", notes: undefined, available_ingredients: undefined });
  });
});
