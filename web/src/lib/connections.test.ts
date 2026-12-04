import { describe, expect, it } from "vitest";
import { returnMessage, runSummary, sourceName } from "./connections.ts";
import type { SyncRun } from "./connections.ts";

const run = (x: Partial<SyncRun>): SyncRun => ({
  id: "r", source: "whoop", trigger: "scheduled", status: "ok", started_at: "2026-12-04T10:00:00Z",
  records_in: 0, stored: 0, duplicates: 0, lower_priority: 0, dropped: 0, error: null, ...x,
});

describe("sync history lines", () => {
  it("lists only counts that happened", () => {
    expect(runSummary(run({ stored: 12 }))).toBe("12 saved");
    expect(runSummary(run({ stored: 12, duplicates: 1, lower_priority: 4, dropped: 2 }))).toBe("12 saved · 1 duplicate skipped · 4 kept from a preferred source · 2 out of range");
  });
  it("shows the reason when a sync failed", () => {
    expect(runSummary(run({ status: "error", error: "WHOOP needs you to sign in again." }))).toBe("WHOOP needs you to sign in again.");
    expect(runSummary(run({ status: "error" }))).toBe("Sync failed");
  });
  it("names sources", () => {
    expect(sourceName("health_connect")).toBe("Health Connect");
    expect(sourceName("oura")).toBe("Oura");
  });
});

describe("coming back from sign-in", () => {
  it("explains each outcome", () => {
    expect(returnMessage(null, null)).toBeNull();
    expect(returnMessage("whoop", "connected")).toMatchObject({ tone: "good" });
    expect(returnMessage("oura", "declined")?.text).toContain("didn't allow access in Oura");
    expect(returnMessage("whoop", "in_use")).toMatchObject({ tone: "bad" });
    expect(returnMessage("whoop", "anything")?.text).toBe("Couldn't connect WHOOP. Please try again.");
  });
});
