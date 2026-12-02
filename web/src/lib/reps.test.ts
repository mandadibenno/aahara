import { describe, expect, it } from "vitest";
import { angle, cheer, initialState, step } from "./reps.ts";
import type { Lm } from "./reps.ts";

/** Builds a side-on body where the left knee is bent to `knee` degrees. */
function squatPose(knee: number): Lm[] {
  const lm: Lm[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.1 }));
  const hip = { x: 0.5, y: 0.5, visibility: 0.9 };
  const kneeP = { x: 0.5, y: 0.7, visibility: 0.9 };
  const rad = (Math.PI * (180 - knee)) / 180;
  const ankle = { x: 0.5 + 0.2 * Math.sin(rad), y: 0.7 + 0.2 * Math.cos(rad), visibility: 0.9 };
  lm[11] = { x: 0.5, y: 0.25, visibility: 0.9 };
  lm[23] = hip; lm[25] = kneeP; lm[27] = ankle;
  return lm;
}

describe("angles", () => {
  it("measures joint angles", () => {
    expect(angle({ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 })).toBeCloseTo(90);
    expect(angle({ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 2 })).toBeCloseTo(180);
  });
});

describe("rep counting", () => {
  it("counts a squat only after going down and back up", () => {
    let s = initialState();
    const frames = [175, 150, 120, 95, 90, 110, 150, 170, 172, 95, 165];
    const reps: boolean[] = [];
    let t = 0;
    for (const k of frames) {
      const r = step("squat", s, squatPose(k), (t += 100));
      s = r.state;
      reps.push(r.rep);
    }
    expect(s.reps).toBe(2);
    expect(reps.filter(Boolean)).toHaveLength(2);
  });
  it("ignores jitter around a single threshold", () => {
    let s = initialState();
    for (const k of [170, 165, 158, 162, 159, 161, 170]) s = step("squat", s, squatPose(k)).state;
    expect(s.reps).toBe(0);
  });
  it("asks the person to step back when the body is not visible", () => {
    const hidden: Lm[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.1 }));
    const r = step("squat", initialState(), hidden, 10_000);
    expect(r.state.feedback).toMatch(/step back/i);
  });
  it("encourages at milestones", () => {
    expect(cheer(10)).toMatch(/10 reps/);
    expect(cheer(3)).toBeNull();
  });
});
