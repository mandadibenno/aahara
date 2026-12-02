"""Ojas home-camera coach: counts reps from the living room camera, only during a session the
person started in the app. Runs on the laptop's CPU (MediaPipe pose). Reads the camera through
Frigate's restream, so it doesn't use another of the camera's few connections. No frames are
saved; only the count and a short form tip leave this process.

HTTP (local network only, called by the Ojas agent):
  POST /start {"id": "...", "exercise": "squat", "stream": "rtsp://frigate:8554/living_room"}
  POST /stop/<id>
  GET  /status/<id>  -> {"state": "running|done|failed", "reps": n, "feedback": "...", "duration_s": n}
"""
import json
import math
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cv2
import mediapipe as mp
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision

MODEL = "/app/pose_landmarker_lite.task"
IDLE_STOP_S = 120      # stop when no rep for 2 minutes
MAX_SESSION_S = 30 * 60
PROCESS_FPS = 8        # analyse ~8 frames a second

L = dict(shoulderL=11, shoulderR=12, elbowL=13, elbowR=14, wristL=15, wristR=16,
         hipL=23, hipR=24, kneeL=25, kneeR=26, ankleL=27, ankleR=28)

sessions = {}
lock = threading.Lock()


def angle(a, b, c):
    ab = math.atan2(a.y - b.y, a.x - b.x)
    cb = math.atan2(c.y - b.y, c.x - b.x)
    deg = abs((ab - cb) * 180 / math.pi)
    return 360 - deg if deg > 180 else deg


def vis(p):
    return p is not None and (getattr(p, "visibility", 1) or 0) >= 0.5


def side(lm, left, right):
    l = [lm[i] for i in left]
    r = [lm[i] for i in right]
    score = lambda s: sum((getattr(p, "visibility", 1) or 0) for p in s)
    best = l if score(l) >= score(r) else r
    return best if all(vis(p) for p in best) else None


class Counter:
    """Same rules as web/src/lib/reps.ts: one joint angle per exercise, two thresholds (hysteresis)."""

    def __init__(self, exercise):
        self.ex = exercise
        self.reps = 0
        self.phase = "unknown"
        self.feedback = None

    def _transition(self, down, up):
        if down and self.phase != "down":
            self.phase = "down"
        elif up and self.phase == "down":
            self.phase = "up"
            self.reps += 1
            return True
        elif up and self.phase == "unknown":
            self.phase = "up"
        return False

    def step(self, lm):
        ex = self.ex
        if ex in ("squat", "lunge"):
            leg = side(lm, [L["hipL"], L["kneeL"], L["ankleL"], L["shoulderL"]], [L["hipR"], L["kneeR"], L["ankleR"], L["shoulderR"]])
            if not leg:
                self.feedback = "Step back so the camera sees your whole body."
                return False
            hip, knee, ankle, shoulder = leg
            k = angle(hip, knee, ankle)
            if ex == "lunge":
                other = side(lm, [L["hipR"], L["kneeR"], L["ankleR"]], [L["hipL"], L["kneeL"], L["ankleL"]])
                if other:
                    k = min(k, angle(*other))
            rep = self._transition(k < 100, k > 160)
            lean = abs(math.degrees(math.atan2(shoulder.x - hip.x, hip.y - shoulder.y)))
            self.feedback = "Keep your chest up." if (ex == "squat" and self.phase == "down" and lean > 50) else None
            return rep
        if ex == "pushup":
            arm = side(lm, [L["shoulderL"], L["elbowL"], L["wristL"], L["hipL"], L["ankleL"]], [L["shoulderR"], L["elbowR"], L["wristR"], L["hipR"], L["ankleR"]])
            if not arm:
                self.feedback = "Turn side-on so the camera sees your whole body."
                return False
            sh, el, wr, hip, an = arm
            rep = self._transition(angle(sh, el, wr) < 90, angle(sh, el, wr) > 155)
            self.feedback = "Keep your hips in line with your shoulders." if angle(sh, hip, an) < 150 else None
            return rep
        if ex == "curl":
            arm = side(lm, [L["shoulderL"], L["elbowL"], L["wristL"]], [L["shoulderR"], L["elbowR"], L["wristR"]])
            if not arm:
                self.feedback = "Keep your arm in view."
                return False
            e = angle(*arm)
            return self._transition(e < 50, e > 150)
        if ex == "jumping_jack":
            need = [lm[i] for i in (L["shoulderL"], L["shoulderR"], L["wristL"], L["wristR"], L["hipL"], L["hipR"], L["ankleL"], L["ankleR"])]
            if not all(vis(p) for p in need):
                self.feedback = "Face the camera with your whole body in view."
                return False
            sL, sR, wL, wR, hL, hR, aL, aR = need
            hip_w = abs(hL.x - hR.x) or 0.1
            arms_up = wL.y < sL.y and wR.y < sR.y
            arms_down = wL.y > sL.y + 0.05 and wR.y > sR.y + 0.05
            open_ = abs(aL.x - aR.x) > hip_w * 1.8
            closed = abs(aL.x - aR.x) < hip_w * 1.3
            return self._transition(arms_up and open_, arms_down and closed)
        return False


def run_session(sid, exercise, stream):
    s = sessions[sid]
    options = vision.PoseLandmarkerOptions(
        base_options=mp_python.BaseOptions(model_asset_path=MODEL),
        running_mode=vision.RunningMode.VIDEO, num_poses=1)
    counter = Counter(exercise)
    cap = None
    try:
        cap = cv2.VideoCapture(stream, cv2.CAP_FFMPEG)
        if not cap.isOpened():
            raise RuntimeError("Couldn't open the camera stream")
        with vision.PoseLandmarker.create_from_options(options) as landmarker:
            start = time.time()
            last_rep = start
            last_t = 0.0
            while not s["stop"]:
                ok, frame = cap.read()
                now = time.time()
                if not ok:
                    if now - start > 20 and now - last_rep > 20:
                        raise RuntimeError("The camera stopped sending video")
                    time.sleep(0.2)
                    continue
                if now - last_t < 1.0 / PROCESS_FPS:
                    continue
                last_t = now
                h, w = frame.shape[:2]
                if w > 640:
                    frame = cv2.resize(frame, (640, int(h * 640 / w)))
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
                res = landmarker.detect_for_video(image, int(now * 1000))
                if res.pose_landmarks:
                    if counter.step(res.pose_landmarks[0]):
                        last_rep = now
                with lock:
                    s.update(reps=counter.reps, feedback=counter.feedback, duration_s=int(now - start))
                if now - last_rep > IDLE_STOP_S or now - start > MAX_SESSION_S:
                    break
        with lock:
            s["state"] = "done"
    except Exception as e:  # noqa: BLE001
        with lock:
            s.update(state="failed", error=str(e)[:200])
    finally:
        if cap is not None:
            cap.release()


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == "/health":
            return self._send(200, {"ok": True})
        if self.path.startswith("/status/"):
            with lock:
                s = sessions.get(self.path.split("/")[-1])
                body = {k: s[k] for k in ("state", "reps", "feedback", "duration_s", "error")} if s else None
            return self._send(200 if body else 404, body or {"error": "unknown session"})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path == "/start":
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))) or b"{}")
            sid, ex, stream = body.get("id"), body.get("exercise"), body.get("stream")
            if not sid or ex not in ("squat", "pushup", "curl", "jumping_jack", "lunge") or not str(stream).startswith("rtsp://"):
                return self._send(400, {"error": "bad request"})
            with lock:
                for other in sessions.values():
                    other["stop"] = True  # one workout at a time
                sessions[sid] = {"state": "running", "reps": 0, "feedback": None, "duration_s": 0, "error": None, "stop": False}
            threading.Thread(target=run_session, args=(sid, ex, stream), daemon=True).start()
            return self._send(200, {"ok": True})
        if self.path.startswith("/stop/"):
            with lock:
                s = sessions.get(self.path.split("/")[-1])
                if s:
                    s["stop"] = True
            return self._send(200, {"ok": bool(s)})
        self._send(404, {"error": "not found"})


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8091), Handler).serve_forever()
