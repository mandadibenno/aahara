import { describe, expect, it } from "vitest";
import { benchOrder, breakerFail, breakerOpen, chatEffort, costUsd, noRouteMessage, priceFor, projectMonthly, route } from "./airouter.ts";
import type { BenchStat, BreakerState, Price, ProviderConfig, RouteInput } from "./airouter.ts";
import { checkOutput } from "./aisafety.ts";

const P = (provider: ProviderConfig["provider"], over: Partial<ProviderConfig> = {}): ProviderConfig => ({
  provider, enabled: true, model: `${provider}-main`, fast_model: `${provider}-fast`, billing_tier: "paid", allow_health_data: true, configured: true, ...over,
});
const base = (over: Partial<RouteInput> = {}): RouteInput => ({
  task: "assistant", inputs: ["text"], providers: [P("openai"), P("gemini"), P("anthropic")], settings: { data_mode: "real", auto_route: true }, ...over,
});
const ids = (r: ReturnType<typeof route>) => r.candidates.map((c) => c.provider);

describe("route", () => {
  it("uses the built-in preference without admin choice or benchmark", () => {
    expect(ids(route(base()))).toEqual(["openai", "gemini", "anthropic"]);
    expect(ids(route(base({ task: "food_photo", inputs: ["image"] })))).toEqual(["gemini", "openai", "anthropic"]);
  });

  it("skips providers without a key or turned off", () => {
    const r = route(base({ providers: [P("openai", { configured: false }), P("gemini", { enabled: false }), P("anthropic")] }));
    expect(ids(r)).toEqual(["anthropic"]);
    expect(r.blocked.map((b) => b.reason)).toEqual(["no_key", "disabled"]);
  });

  it("only sends audio to a provider that accepts it", () => {
    expect(ids(route(base({ task: "pantry_voice", inputs: ["audio"] })))).toEqual(["gemini"]);
  });

  it("keeps health data away from providers not approved for it, and from free tiers", () => {
    const providers = [P("openai", { allow_health_data: false }), P("gemini", { billing_tier: "free", allow_health_data: true }), P("anthropic", { configured: false })];
    const r = route(base({ providers }));
    expect(r.candidates).toEqual([]);
    expect(noRouteMessage(r)).toMatch(/approved for health data/);
    // Non-sensitive work may still use them.
    expect(ids(route(base({ task: "food_text", providers })))).toEqual(["openai", "gemini"]);
    // A synthetic-data environment may use any enabled provider.
    expect(ids(route(base({ providers, settings: { data_mode: "synthetic", auto_route: true } })))).toEqual(["openai", "gemini"]);
  });

  it("puts the admin's choice first and its fallbacks next", () => {
    const r = route(base({ route: { task: "assistant", primary_provider: "anthropic", fallback_providers: ["gemini"], allow_fallback: true, effort: null, enabled: true } }));
    expect(ids(r)).toEqual(["anthropic", "gemini", "openai"]);
    const none = route(base({ route: { task: "assistant", primary_provider: "gemini", fallback_providers: [], allow_fallback: false, effort: "high", enabled: true } }));
    expect(ids(none)).toEqual(["gemini"]);
    expect(none.effort).toBe("high");
  });

  it("follows the benchmark when automatic routing is on", () => {
    const bench: BenchStat[] = [
      { task: "assistant", provider: "openai", score: 0.80, ok_rate: 1, latency_ms: 900, cost_usd: 0.0002, n: 5 },
      { task: "assistant", provider: "gemini", score: 0.92, ok_rate: 1, latency_ms: 1500, cost_usd: 0.002, n: 5 },
    ];
    expect(ids(route(base({ bench })))[0]).toBe("gemini");
    expect(ids(route(base({ bench, settings: { data_mode: "real", auto_route: false } })))[0]).toBe("openai");
  });

  it("breaks near-ties on cost", () => {
    expect(benchOrder([
      { task: "t", provider: "gemini", score: 0.91, ok_rate: 1, latency_ms: 100, cost_usd: 0.01, n: 3 },
      { task: "t", provider: "openai", score: 0.90, ok_rate: 1, latency_ms: 900, cost_usd: 0.001, n: 3 },
    ])).toEqual(["openai", "gemini"]);
  });

  it("never falls back to an unproven provider for critical tasks", () => {
    const r = route(base({ task: "analyze_document", inputs: ["pdf"] }));
    expect(ids(r)).toEqual(["gemini"]);
    expect(r.blocked.filter((b) => b.reason === "not_proven").map((b) => b.provider)).toEqual(["openai", "anthropic"]);
    const bench: BenchStat[] = [{ task: "analyze_document", provider: "openai", score: 0.9, ok_rate: 1, latency_ms: 4000, cost_usd: 0.001, n: 4 }];
    expect(ids(route(base({ task: "analyze_document", inputs: ["pdf"], bench }))).slice(0, 2)).toContain("openai");
  });

  it("skips a provider that is cooling down, and uses fast models for quick calls", () => {
    const r = route(base({ cooling: ["openai"], fast: true }));
    expect(r.candidates[0]).toMatchObject({ provider: "gemini", model: "gemini-fast" });
  });

  it("stops a disabled task", () => {
    const r = route(base({ route: { task: "assistant", primary_provider: null, fallback_providers: [], allow_fallback: true, effort: null, enabled: false } }));
    expect(r.candidates).toEqual([]);
    expect(noRouteMessage(r)).toMatch(/turned off/);
  });
});

describe("chatEffort", () => {
  it("keeps simple requests cheap", () => {
    expect(chatEffort("hi")).toBe("none");
    expect(chatEffort("thanks!")).toBe("none");
    expect(chatEffort("log 2 glasses of water")).toBe("low");
    expect(chatEffort("Make a weekly plan that keeps my cholesterol down and uses what's at home")).toBe("medium");
  });
});

describe("cost", () => {
  const prices: Price[] = [
    { model: "gpt-6-luna", provider: "openai", effective_from: "2026-01-01", input_per_m: 0.1, cached_input_per_m: 0.01, cache_write_per_m: 0.125, output_per_m: 0.5 },
    { model: "gemini-3.8-flash", provider: "gemini", effective_from: "2026-01-01", input_per_m: 0.75, cached_input_per_m: 0.075, cache_write_per_m: 0, output_per_m: 3.75 },
    { model: "gemini-3.8-flash", provider: "gemini", effective_from: "2027-01-01", input_per_m: 1.5, cached_input_per_m: 0.15, cache_write_per_m: 0, output_per_m: 7.5 },
  ];
  it("uses the price in force on the day, and matches dated model versions", () => {
    expect(priceFor(prices, "gemini-3.8-flash", "2026-12-31")?.input_per_m).toBe(0.75);
    expect(priceFor(prices, "gemini-3.8-flash", "2027-01-02")?.input_per_m).toBe(1.5);
    expect(priceFor(prices, "gpt-6-luna-2026-11-01", "2026-12-04")?.model).toBe("gpt-6-luna");
    expect(priceFor(prices, "unknown", "2026-12-04")).toBeNull();
  });
  it("bills reasoning as output, cached input at the cached rate and long prompts higher", () => {
    const p = priceFor(prices, "gpt-6-luna", "2026-12-04");
    expect(costUsd(p, { input: 100_000, cached: 100_000, cacheWrite: 0, output: 50_000, reasoning: 50_000 })).toBeCloseTo(0.01 + 0.001 + 0.05, 6);
    expect(costUsd(p, { input: 300_000, cached: 0, cacheWrite: 0, output: 0, reasoning: 0 })).toBeCloseTo(0.06, 6);
  });
  it("projects a month from active days", () => {
    expect(projectMonthly([{ day: "2026-12-01", cost: 0.02 }, { day: "2026-12-01", cost: 0.01 }, { day: "2026-12-02", cost: 0.01 }])).toEqual({ perDay: 0.02, perMonth: 0.6, days: 2 });
  });
});

describe("circuit breaker", () => {
  it("opens after three failures in two minutes and closes after a minute", () => {
    let s: BreakerState = { failures: [], openUntil: 0 };
    s = breakerFail(s, 0);
    s = breakerFail(s, 10_000);
    expect(breakerOpen(s, 10_000)).toBe(false);
    s = breakerFail(s, 20_000);
    expect(breakerOpen(s, 30_000)).toBe(true);
    expect(breakerOpen(s, 81_000)).toBe(false);
  });
  it("forgets old failures", () => {
    let s: BreakerState = { failures: [], openUntil: 0 };
    s = breakerFail(s, 0);
    s = breakerFail(s, 1_000);
    s = breakerFail(s, 200_000);
    expect(breakerOpen(s, 200_000)).toBe(false);
  });
});

describe("output safety", () => {
  it("adds a note when an answer touches medicine changes or doses", () => {
    expect(checkOutput("You could reduce your metformin dose on rest days.").note).toMatch(/can't advise/);
    expect(checkOutput("Take 500 mg twice a day.").flags).toContain("dose");
    expect(checkOutput("Aim for 25 g protein and 300 mg of calcium from curd.").note).toBeNull();
  });
  it("adds a note to diagnostic certainty", () => {
    expect(checkOutput("With an HbA1c of 6.8 you have diabetes.").note).toMatch(/isn't a diagnosis/);
    expect(checkOutput("Your HbA1c is in the range doctors look at for diabetes; please review it with your doctor.").note).toBeNull();
  });
});
