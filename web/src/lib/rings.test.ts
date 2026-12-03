import { describe, expect, it } from "vitest";
import { allClosed, ringStates, weekStrip } from "./rings.ts";

const ring = (value: number, max: number | null) => ({ key: "k", label: "L", value, max, color: "red", unit: "g" });

describe("rings", () => {
  it("leaves out rings without a real target", () => {
    expect(ringStates([ring(10, null), ring(10, 0), ring(10, 100)])).toHaveLength(1);
  });

  it("caps drawing at a full circle but still marks the ring closed", () => {
    const [r] = ringStates([ring(150, 100)]);
    expect(r.progress).toBe(1);
    expect(r.closed).toBe(true);
    expect(ringStates([ring(-5, 100)])[0].progress).toBe(0);
  });

  it("only counts as all closed when there are rings and every one is closed", () => {
    expect(allClosed([])).toBe(false);
    expect(allClosed(ringStates([ring(100, 100), ring(99, 100)]))).toBe(false);
    expect(allClosed(ringStates([ring(100, 100), ring(120, 100)]))).toBe(true);
  });

  it("builds Monday to Sunday and marks active, today and future days", () => {
    // 2026-12-03 is a Thursday
    const days = weekStrip(["2026-11-30", "2026-12-02", "2026-12-03", "2026-11-29"], "2026-12-03");
    expect(days.map((d) => d.date)).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(days.map((d) => d.active)).toEqual([true, false, true, true, false, false, false]);
    expect(days[3].isToday).toBe(true);
    expect(days[4].future).toBe(true);
  });
});
