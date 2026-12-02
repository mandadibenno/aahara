import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, Square } from "lucide-react";
import type { PoseLandmarker } from "@mediapipe/tasks-vision";
import { supabase } from "../lib/supabase.ts";
import { useUserId } from "../lib/hooks.ts";
import { relativeTime } from "../lib/format.ts";
import { cheer, EXERCISES, initialState, step } from "../lib/reps.ts";
import type { CounterState, Exercise } from "../lib/reps.ts";
import { contextCall, useHub, useRepSessions } from "../lib/connected.ts";
import { Alert, Button, Card, Segmented, Switch, useToast } from "../components/ui.tsx";
import { PageHeader, useCelebrate } from "../components/brand.tsx";

const BASE = import.meta.env.BASE_URL;

function say(text: string) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-IN";
  window.speechSynthesis.speak(u);
}

export function Coach() {
  const uid = useUserId();
  const qc = useQueryClient();
  const toast = useToast();
  const celebrate = useCelebrate();
  const hub = useHub();
  const history = useRepSessions();
  const [exercise, setExercise] = useState<Exercise>("squat");
  const [running, setRunning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<CounterState>(initialState());
  const [alexa, setAlexa] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const landmarker = useRef<PoseLandmarker | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const raf = useRef(0);
  const started = useRef(0);
  const live = useRef<CounterState>(initialState());

  useEffect(() => () => stop(false), []); // eslint-disable-line react-hooks/exhaustive-deps

  async function start() {
    setError(null); setLoading(true);
    try {
      if (!landmarker.current) {
        const { FilesetResolver, PoseLandmarker } = await import("@mediapipe/tasks-vision");
        const files = await FilesetResolver.forVisionTasks(`${BASE}mediapipe`);
        landmarker.current = await PoseLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: `${BASE}models/pose_landmarker_lite.task`, delegate: "GPU" },
          runningMode: "VIDEO", numPoses: 1,
        });
      }
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
      const v = video.current!;
      v.srcObject = stream.current;
      await v.play();
      live.current = initialState();
      setState(live.current);
      started.current = Date.now();
      setRunning(true);
      say(`Ready. Start your ${EXERCISES.find((e) => e.key === exercise)?.name.toLowerCase()}.`);
      loop();
    } catch (e) {
      const msg = (e as Error).name === "NotAllowedError" ? "Camera permission was declined. Allow the camera for this site to use the coach." : (e as Error).message;
      setError(msg);
      stop(false);
    } finally { setLoading(false); }
  }

  function loop() {
    const v = video.current, c = canvas.current, lm = landmarker.current;
    if (!v || !c || !lm || !stream.current) return;
    const ctx = c.getContext("2d");
    const tick = () => {
      if (!stream.current) return;
      if (v.readyState >= 2) {
        const res = lm.detectForVideo(v, performance.now());
        const pose = res.landmarks?.[0];
        if (ctx) {
          c.width = v.videoWidth; c.height = v.videoHeight;
          ctx.clearRect(0, 0, c.width, c.height);
          if (pose) {
            ctx.fillStyle = "#F2B65A";
            for (const p of pose) if ((p.visibility ?? 1) > 0.5) { ctx.beginPath(); ctx.arc(p.x * c.width, p.y * c.height, 4, 0, Math.PI * 2); ctx.fill(); }
          }
        }
        if (pose) {
          const r = step(exercise, live.current, pose);
          if (r.state.feedback && r.state.feedback !== live.current.feedback) say(r.state.feedback);
          live.current = r.state;
          if (r.rep) {
            navigator.vibrate?.(10);
            const c2 = cheer(r.state.reps);
            if (c2) { say(c2); if (alexa) void contextCall("test_announcement", { text: c2 }).catch(() => {}); }
          }
          setState(r.state);
        }
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }

  function stop(save = true) {
    cancelAnimationFrame(raf.current);
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setRunning(false);
    const reps = live.current.reps;
    if (save && reps > 0) {
      const duration_s = Math.round((Date.now() - started.current) / 1000);
      void supabase.from("rep_sessions").insert({ user_id: uid, exercise, reps, duration_s, source: "device_camera" }).then(({ error }) => {
        if (error) return toast("Couldn't save the session.");
        void qc.invalidateQueries({ queryKey: ["rep_sessions"] });
      });
      celebrate({ title: `${reps} ${EXERCISES.find((e) => e.key === exercise)?.name.toLowerCase()}`, body: "Session saved. Nicely done." });
      say(`Done. ${reps} reps. Nicely done.`);
      if (alexa) void contextCall("test_announcement", { text: `Great workout! ${reps} reps done.` }).catch(() => {});
    }
  }

  const ex = EXERCISES.find((e) => e.key === exercise)!;
  return (
    <div className="stack stack-lg">
      <PageHeader eyebrow="Move" title="Coach" sub="Counts reps with your camera, on this device only." />
      {!running && <Segmented label="Exercise" value={exercise} onChange={(v) => { setExercise(v); live.current = initialState(); setState(live.current); }} options={EXERCISES.map((e) => ({ value: e.key, label: e.name }))} />}

      <div className="coach-stage">
        <video ref={video} playsInline muted className="coach-video" />
        <canvas ref={canvas} className="coach-overlay" aria-hidden />
        {running ? (
          <div className="coach-hud">
            <span className="coach-count num" aria-live="polite">{state.reps}</span>
            {state.feedback && <span className="coach-tip">{state.feedback}</span>}
          </div>
        ) : (
          <div className="coach-idle"><Camera size={28} aria-hidden /><span className="small">{ex.tip}</span></div>
        )}
      </div>

      {error && <Alert tone="bad">{error}</Alert>}
      {running
        ? <Button block variant="secondary" onClick={() => stop()}><Square size={16} aria-hidden /> Finish</Button>
        : <Button block loading={loading} onClick={start}><Camera size={18} aria-hidden /> Start {ex.name.toLowerCase()}</Button>}
      {hub.data?.alexa_provider && hub.data.alexa_provider !== "none" && !running && (
        <Switch checked={alexa} onChange={setAlexa} label="Cheer me on through Alexa" description="Milestones and your final count" />
      )}
      <p className="xs muted">Video is processed in this browser and never recorded or uploaded. Form tips are general guidance; stop if anything hurts.</p>

      {(history.data?.length ?? 0) > 0 && (
        <Card title="Recent sessions">
          <div className="list">
            {history.data!.slice(0, 8).map((s) => (
              <div key={s.id} className="list-item small" style={{ minHeight: 44 }}>
                <span className="grow bold">{s.reps} {EXERCISES.find((e) => e.key === s.exercise)?.name.toLowerCase() ?? s.exercise}</span>
                <span className="muted">{relativeTime(s.started_at)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
