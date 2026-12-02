// Rep counting from body pose landmarks (MediaPipe's 33-point layout). Runs on the device; no video leaves it.
// Each exercise uses a joint angle with two thresholds (hysteresis), so jitter never double-counts.
export interface Lm { x: number; y: number; z?: number; visibility?: number }
export type Exercise = "squat" | "pushup" | "curl" | "jumping_jack" | "lunge";

export const EXERCISES: { key: Exercise; name: string; tip: string }[] = [
  { key: "squat", name: "Squats", tip: "Stand side-on to the camera, feet hip-width apart." },
  { key: "pushup", name: "Push-ups", tip: "Place the camera at floor level, side-on." },
  { key: "curl", name: "Bicep curls", tip: "Face the camera or stand side-on; keep elbows by your sides." },
  { key: "jumping_jack", name: "Jumping jacks", tip: "Face the camera with your whole body in view." },
  { key: "lunge", name: "Lunges", tip: "Stand side-on to the camera." },
];

const L = { shoulderL: 11, shoulderR: 12, elbowL: 13, elbowR: 14, wristL: 15, wristR: 16, hipL: 23, hipR: 24, kneeL: 25, kneeR: 26, ankleL: 27, ankleR: 28 };

/** Angle at b in degrees (0–180). */
export function angle(a: Lm, b: Lm, c: Lm): number {
  const ab = Math.atan2(a.y - b.y, a.x - b.x), cb = Math.atan2(c.y - b.y, c.x - b.x);
  let deg = Math.abs((ab - cb) * 180 / Math.PI);
  if (deg > 180) deg = 360 - deg;
  return deg;
}

const vis = (p: Lm | undefined) => !!p && (p.visibility ?? 1) >= 0.5;

/** Uses whichever side of the body the camera sees better. */
function side(lm: Lm[], left: number[], right: number[]): Lm[] | null {
  const l = left.map((i) => lm[i]), r = right.map((i) => lm[i]);
  const score = (s: Lm[]) => s.reduce((t, p) => t + (p?.visibility ?? 1), 0);
  const best = score(l) >= score(r) ? l : r;
  return best.every(vis) ? best : null;
}

export interface CounterState { reps: number; phase: "up" | "down" | "unknown"; feedback: string | null; lastFeedbackAt: number }
export const initialState = (): CounterState => ({ reps: 0, phase: "unknown", feedback: null, lastFeedbackAt: 0 });

/** Advances the counter with one frame. Returns the new state and whether a rep was just completed. */
export function step(ex: Exercise, s: CounterState, lm: Lm[], now = Date.now()): { state: CounterState; rep: boolean } {
  const next: CounterState = { ...s };
  let rep = false;
  const say = (msg: string | null) => {
    if (msg && now - s.lastFeedbackAt > 4000) { next.feedback = msg; next.lastFeedbackAt = now; }
  };
  const transition = (downNow: boolean, upNow: boolean) => {
    if (downNow && next.phase !== "down") next.phase = "down";
    else if (upNow && next.phase === "down") { next.phase = "up"; next.reps += 1; rep = true; }
    else if (upNow && next.phase === "unknown") next.phase = "up";
  };

  if (ex === "squat" || ex === "lunge") {
    const leg = side(lm, [L.hipL, L.kneeL, L.ankleL, L.shoulderL], [L.hipR, L.kneeR, L.ankleR, L.shoulderR]);
    if (!leg) { say("Step back so I can see your whole body."); return { state: next, rep }; }
    const [hip, knee, ankle, shoulder] = leg;
    let k = angle(hip, knee, ankle);
    if (ex === "lunge") {
      const other = side(lm, [L.hipR, L.kneeR, L.ankleR, L.shoulderR], [L.hipL, L.kneeL, L.ankleL, L.shoulderL]);
      if (other) k = Math.min(k, angle(other[0], other[1], other[2]));
    }
    transition(k < 100, k > 160);
    const lean = Math.abs(Math.atan2(shoulder.x - hip.x, hip.y - shoulder.y) * 180 / Math.PI);
    if (next.phase === "down" && ex === "squat" && lean > 50) say("Keep your chest up.");
    else if (rep) say(null);
  } else if (ex === "pushup") {
    const arm = side(lm, [L.shoulderL, L.elbowL, L.wristL, L.hipL, L.ankleL], [L.shoulderR, L.elbowR, L.wristR, L.hipR, L.ankleR]);
    if (!arm) { say("Place the camera side-on so your whole body is visible."); return { state: next, rep }; }
    const [sh, el, wr, hip, an] = arm;
    const e = angle(sh, el, wr);
    transition(e < 90, e > 155);
    if (angle(sh, hip, an) < 150) say("Keep your hips in line with your shoulders.");
  } else if (ex === "curl") {
    const arm = side(lm, [L.shoulderL, L.elbowL, L.wristL], [L.shoulderR, L.elbowR, L.wristR]);
    if (!arm) { say("Keep your arm in view."); return { state: next, rep }; }
    const e = angle(arm[0], arm[1], arm[2]);
    // "down" here is the curled position; a rep completes when the arm straightens again.
    transition(e < 50, e > 150);
  } else if (ex === "jumping_jack") {
    const need = [L.shoulderL, L.shoulderR, L.wristL, L.wristR, L.hipL, L.hipR, L.ankleL, L.ankleR].map((i) => lm[i]);
    if (!need.every(vis)) { say("Face the camera with your whole body in view."); return { state: next, rep }; }
    const [sL, sR, wL, wR, hL, hR, aL, aR] = need;
    const hipW = Math.abs(hL.x - hR.x) || 0.1;
    const armsUp = wL.y < sL.y && wR.y < sR.y;
    const armsDown = wL.y > sL.y + 0.05 && wR.y > sR.y + 0.05;
    const legsOpen = Math.abs(aL.x - aR.x) > hipW * 1.8;
    const legsClosed = Math.abs(aL.x - aR.x) < hipW * 1.3;
    transition(armsUp && legsOpen, armsDown && legsClosed);
  }
  return { state: next, rep };
}

/** Spoken encouragement every few reps; quiet otherwise. */
export function cheer(reps: number): string | null {
  if (reps > 0 && reps % 10 === 0) return `${reps} reps. Keep going!`;
  if (reps === 5) return "Five. Nice and steady.";
  return null;
}
