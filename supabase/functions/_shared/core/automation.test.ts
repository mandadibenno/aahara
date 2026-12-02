import { describe, expect, it } from "vitest";
import {
  conditionsHold, dedupeKey, defaultRules, durationText, fill, gate, matchesTrigger, nextMode, parseQuestion, speakerSafe, TEMPLATES, timeBetween, validateRule,
} from "./automation.ts";
import type { ContextEvent, Facts } from "./automation.ts";

const facts = (over: Partial<Facts> = {}): Facts => ({ localTime: "19:00", weekday: 3, mode: "home", partnerHome: true, stepsToday: 4000, waterPct: 50, ...over });
const arrive = (kind: "home" | "office" | "gym", at = "2026-12-02T13:30:00.000Z"): ContextEvent => ({ type: "place.arrive", placeKind: kind, placeId: `p-${kind}`, at });

describe("time windows", () => {
  it("handles windows that cross midnight", () => {
    expect(timeBetween("23:30", "22:00", "07:00")).toBe(true);
    expect(timeBetween("06:59", "22:00", "07:00")).toBe(true);
    expect(timeBetween("07:00", "22:00", "07:00")).toBe(false);
    expect(timeBetween("12:00", "09:00", "17:00")).toBe(true);
  });
});

describe("modes", () => {
  it("follows arrivals and only leaves the mode you are in", () => {
    expect(nextMode("away", arrive("office"))).toBe("office");
    expect(nextMode("office", { type: "place.leave", placeKind: "office", at: "x" })).toBe("away");
    expect(nextMode("home", { type: "place.leave", placeKind: "gym", at: "x" })).toBe("home"); // a late gym exit does not undo home
    expect(nextMode("away", { type: "place.arrive", placeKind: "supermarket", at: "x" })).toBe("away");
  });
});

describe("rules", () => {
  const rules = defaultRules();
  const welcome = rules.find((r) => r.name === "Welcome home")!;
  it("match on event, place kind and zone", () => {
    expect(matchesTrigger(welcome.trigger, arrive("home"))).toBe(true);
    expect(matchesTrigger(welcome.trigger, arrive("office"))).toBe(false);
    const morning = rules.find((r) => r.name === "Morning greeting")!;
    expect(matchesTrigger(morning.trigger, { type: "camera.person", zone: "living_room", at: "x" })).toBe(true);
    expect(matchesTrigger(morning.trigger, { type: "camera.person", zone: "kitchen", at: "x" })).toBe(false);
  });
  it("evaluate IF conditions, treating unknown data as not met", () => {
    expect(conditionsHold(welcome.conditions, facts()).ok).toBe(true);
    expect(conditionsHold(welcome.conditions, facts({ localTime: "23:10" })).ok).toBe(false);
    const walk = rules.find((r) => r.name === "Evening walk together")!;
    expect(conditionsHold(walk.conditions, facts()).ok).toBe(true);
    expect(conditionsHold(walk.conditions, facts({ partnerHome: null })).ok).toBe(false);
    expect(conditionsHold(walk.conditions, facts({ stepsToday: 9000 })).ok).toBe(false);
  });
  it("validates custom rules", () => {
    expect(validateRule({ name: "", trigger: { event: "schedule" }, conditions: [], actions: [] }).ok).toBe(false);
    expect(validateRule({ name: "Tea", trigger: { event: "schedule", at: "25:00" }, conditions: [], actions: [{ type: "notify", purpose: "hydration" }] }).ok).toBe(false);
    expect(validateRule({ name: "Tea", trigger: { event: "schedule", at: "16:00" }, conditions: [], actions: [{ type: "announce", purpose: "custom", text: "Your HbA1c is 5.5" }] }).ok).toBe(false);
    const ok = validateRule({ name: "Tea", trigger: { event: "schedule", at: "16:00" }, conditions: [{ type: "partner_home", value: true }], actions: [{ type: "announce", purpose: "custom", text: "Chai time together?" }], cooldown_minutes: 30 });
    expect(ok.ok).toBe(true);
    for (const r of defaultRules()) expect(validateRule(r).ok).toBe(true);
  });
});

describe("gating", () => {
  const base = { paused: false, quiet: false, lastRunAt: null, cooldownMinutes: 60, sentLastHour: 0, now: "2026-12-02T12:00:00Z", priority: "normal" as const };
  it("respects pause, quiet hours, cooldown and an hourly cap", () => {
    expect(gate(base).ok).toBe(true);
    expect(gate({ ...base, paused: true, priority: "high" }).ok).toBe(false);
    expect(gate({ ...base, quiet: true }).reason).toBe("quiet hours");
    expect(gate({ ...base, quiet: true, priority: "high" }).ok).toBe(true);
    expect(gate({ ...base, lastRunAt: "2026-12-02T11:30:00Z" }).reason).toBe("cooling down");
    expect(gate({ ...base, lastRunAt: "2026-12-02T10:30:00Z" }).ok).toBe(true);
    expect(gate({ ...base, sentLastHour: 6 }).ok).toBe(false);
  });
  it("gives the same moment the same key so it is never announced twice", () => {
    const e = arrive("home", "2026-12-02T13:30:12.000Z");
    expect(dedupeKey("r1", e)).toBe(dedupeKey("r1", { ...e, at: "2026-12-02T13:30:48.000Z" }));
    expect(dedupeKey("r1", e)).not.toBe(dedupeKey("r1", { ...e, at: "2026-12-02T13:31:05.000Z" }));
  });
});

describe("shared speakers", () => {
  it("blocks health and body details", () => {
    for (const t of ["You weigh 84 kg today", "Your TSH report is ready", "Take your metformin", "You ate 1,650 calories", "Your blood pressure looks fine"]) {
      expect(speakerSafe(t).ok, t).toBe(false);
    }
    expect(speakerSafe("Welcome home, Pramod! Your evening plan is ready.").ok).toBe(true);
  });
  it("keeps every template speaker-safe", () => {
    for (const [k, v] of Object.entries(TEMPLATES)) {
      if (k === "custom") continue;
      expect(speakerSafe(fill(v.en, { name: "Asha", duration: "8 hours" })).ok, k).toBe(true);
    }
  });
});

describe("helpers", () => {
  it("formats durations and fills templates", () => {
    expect(durationText(510)).toBe("8 hours 30 minutes");
    expect(durationText(45)).toBe("45 minutes");
    expect(fill(TEMPLATES.welcome_home.en, { name: "" })).toBe("Welcome home! Your evening plan is ready in Ojas.");
  });
  it("understands common questions", () => {
    expect(parseQuestion("What happened today?")).toEqual({ intent: "today", range: "today" });
    expect(parseQuestion("How much time did I spend at the office?").intent).toBe("office_time");
    expect(parseQuestion("How many times did I visit the gym this week?")).toEqual({ intent: "gym_visits", range: "week" });
    expect(parseQuestion("Summarise our weekly wellness activities").intent).toBe("wellness_week");
    expect(parseQuestion("What is my plan for tomorrow?").intent).toBe("tomorrow_plan");
  });
});
