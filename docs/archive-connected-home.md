> **Archived (2026-12-03).** Cameras, the laptop hub, places and automations were removed from Ojas in the healthcare rebuild. The code is on branch `archive/connected-home-v1` and tag `pre-healthcare-v1`. This guide describes that version only.

# Connected: places, home cameras, Alexa and automations

Ojas gets real-world context from four sources. Each one works on its own and each can be paused at any time.

| Source | What it gives Ojas | Runs on |
|---|---|---|
| **Places** | Arrivals and departures at your saved places, time spent, modes | Ojas Android app (geofencing) |
| **Home cameras** | "Someone is in the living room", recordings for 7 days | Laptop records only; Gemini does all camera AI |
| **Alexa** | Spoken announcements; two-way questions | Home hub (speaking), Ojas Alexa skill (questions) |
| **Watch** | Steps, workouts, sleep, heart rate | Ojas Android app (Health Connect) |

The automation engine (`supabase/functions/_shared/context.ts`) is deterministic. AI only words messages; it never decides whether something happens. Every spoken message passes a filter that blocks weight, calories, lab results, medicines and conditions. Shared speakers never hear health details.

## 1. Places (Android)

1. In Ojas → **Connected → Places**, allow place tracking and add Home, Office, Gym and so on. Tap the map or use "my current location", and set the boundary (150–250 m suits most buildings).
2. In the Ojas Android app, long-press the icon → **Watch sync** → **Places & modes** → **Allow location**, then choose **Allow all the time**.

| Permission | Why |
|---|---|
| `ACCESS_FINE_LOCATION`, `ACCESS_BACKGROUND_LOCATION` | Geofences around saved places, even when the app is closed. No continuous trail is recorded. |
| `ACTIVITY_RECOGNITION` | "Still for an hour" during Office Mode → movement break suggestion |
| `RECEIVE_BOOT_COMPLETED` | Re-register geofences after a restart |

- **Battery:** the system watches geofences (Google Play services) with up to 3 minutes' responsiveness. The app wakes only at boundaries.
- **Offline and late events:** transitions are queued on the phone and uploaded with retry. Events that arrive more than 20 minutes late update your timeline but don't trigger announcements.
- **Corrections:** in **Connected → Timeline**, edit or delete any visit, or add one by hand. Visits left open for 16 hours are closed automatically and flagged.
- **iPhone:** browsers can't track location in the background. Use **check in / check out** in Places; modes and rules still run.
- **Privacy:** location history is visible only to you; your partner sees none of it. The engine only uses a yes/no for "partner is home" to run a rule (for example, the evening walk), and only while your partner's tracking isn't paused.

### Modes
Arriving at a Home, Office or Gym place sets that mode; leaving sets **Out**.
- **Office:** notifications are held for grocery, meal-prep, weigh-in, custom and walk reminders (meals, water and medicines still come). After an hour of stillness you get a movement break. On leaving, your work time is recorded and evening suggestions are prepared.
- **Gym:** you get a workout suggestion from your synced watch data. On leaving, you get a workout summary and a recovery meal that fits your diet.
- **Home:** a personalised welcome on Alexa (15:00–22:00 by default) mentioning tonight's dinner.

## 2. Home hub (this laptop)

Requirements: Windows 10/11 with WSL2, Docker Desktop, an NVIDIA GPU with a current driver, and about 150 GB free (D:).

```powershell
cd aahara\hub\scripts
.\install.ps1 -PairCode XXXX-XXXX     # code from Ojas → Connected → Cameras
```

The installer:
- **Containers:** sets up Frigate 0.18.3 (recording, GPU video decoding), MQTT and the Ojas agent, all restarting automatically. Home Assistant and the old on-laptop coach are optional (`docker compose --profile extras up -d`) and off by default.
- **Power:** stops the laptop sleeping on mains power, including with the lid closed. Battery behaviour is unchanged.
- **Watchdog:** runs every 5 minutes (Task Scheduler). It starts Docker if it's down and restarts unhealthy services.
- **Private access:** shares the agent privately over HTTPS with Tailscale, if installed. Install Tailscale on the laptop and both phones to watch recordings in the app.

Manage the hub with `.\hub.ps1 status | logs | restart | update | probe`.

Nothing is published to the internet: all ports are bound to `127.0.0.1`. The app reaches the hub only through Tailscale (your devices only), and every request is checked against your Ojas sign-in and household.

### Cameras

Frigate needs a local video stream (RTSP, H.264 or H.265). Add cameras on the laptop in `D:\OjasHub\agent-data\cameras.yaml` (see `hub/cameras.example.yaml`); credentials stay on the laptop. Run `.\hub.ps1 probe`: each camera is opened with ffprobe and reported as compatible or not. Only compatible cameras can be switched on, and only after you confirm in the app that the camera covers a shared common area.

**Your current camera:** a CP Plus device at 192.168.1.21 uses the Tuya cloud platform (port 6668) and does not offer RTSP or ONVIF at the moment.
- Check its app (CP Plus / Ezykam+ / Tuya Smart) → camera settings for **ONVIF** or **RTSP**. Some models add it in a firmware update. Once on, put the RTSP address in `cameras.yaml`.
- If the setting doesn't exist, the camera can't be used for local AI. Models that work well: TP-Link Tapo C200/C210 (enable "Camera account"), Reolink E1/E1 Zoom, Imou with RTSP, or any CP Plus/Dahua IP camera with RTSP.

**Recording:**
- **Modes:** Activity (default; clips around detections) or Always (continuous).
- **Retention:** 7 days by default (1–30), deleted automatically by Frigate.
- **Quality:** Standard records the camera's sub-stream to save space.
- **Storage estimate:** continuous 1080p is about 20 GB per day per camera (140 GB per week). The sub-stream is about 3–5 GB per day.

**Privacy:**
- **Consent:** camera AI runs only when every household member has agreed in the app.
- **Person detection on the laptop:** with camera AI on, Frigate runs a small person detector on the CPU (5 frames a second at 640×360, about 10 ms each). It only answers "is a person there", never who. No image leaves the laptop for presence; the hub sends "someone, living room" and the time. Set `LOCAL_DETECT=0` in `hub/.env` to go back to sending a snapshot to Gemini on motion instead (about every 45 seconds while there is movement, at most 300 a day).
- **Welcome-home greeting:** after nobody has been seen for 30 minutes, the next person seen gets the saved greeting on the Echo, usually about 1 second after detection. The hub also keeps today's greeting on the laptop, so if the Ojas server can't be reached within 6 seconds it still says it (once per greeting window per day, never in quiet hours).
- **No identification:** there is no face recognition. Events say "someone", never who.
- **Privacy masks:** draw them over anything private in Frigate's UI at http://localhost:8971. Ojas keeps them when it updates the config.
- **Instant pause:** recording and AI can be paused from the app; the hub applies it over MQTT within seconds.
- **No video in the cloud:** recordings stay on D:. Only single snapshots for **Look now** (and for presence when `LOCAL_DETECT=0`) go to Gemini, and they aren't stored.

**GPU:** only decodes video (`preset-nvidia`). The person detector runs on the CPU; no face recognition or pose models run on the laptop.

**Speed:** the hub calls the Ojas server in Sydney, where the database is (`OJAS_REGION`, default `ap-southeast-2`). This makes each call about 4 times faster than the nearest region.

## 3. Alexa

### Proactive announcements (no "Alexa" needed)
Amazon's official APIs can't make an Echo speak on its own, so Ojas uses Voice Monkey.

**Without the laptop (recommended): Voice Monkey (no laptop).** Ojas's server sends each message straight to Voice Monkey, so nothing has to run at home. Daily updates, reminders and the phone-based welcome home all work this way.
1. Create an account at voicemonkey.io, link your Amazon account, and create one Voice Monkey Speaker per Echo.
2. Copy your Voice Monkey API token and store it as a server secret yourself (it never goes into the app or GitHub):
   `npx supabase secrets set VOICEMONKEY_TOKEN=<your token>`
3. In Ojas → Connected → Alexa, choose **Voice Monkey (no laptop)**, tap **Find my Echo devices**, switch on your Echos, and send a test message.

Camera greetings need the home hub, so with no laptop the welcome home comes from the Android app's arrival at your Home place (Places).

**With the home hub**, one of these:

- **Voice Monkey** (recommended, free tier):
  1. Create an account at voicemonkey.io and link your Amazon account.
  2. Create one Voice Monkey device per Echo.
  3. Put `VOICEMONKEY_TOKEN` and `VOICEMONKEY_DEVICES` in `hub\.env`, then run `.\hub.ps1 restart`.
  4. In Ojas → Connected → Alexa, choose Voice Monkey and switch on your Echos.
- **Home Assistant + Alexa Media Player** (free, community add-on):
  1. Open http://localhost:8123 and install HACS, then Alexa Media Player.
  2. Sign in to Amazon there.
  3. Create a long-lived token (Profile → Security), set `HA_TOKEN` in `hub\.env`, and restart the hub.

Both routes are unofficial; changes on Amazon's side can interrupt them. Failed announcements retry 3 times and appear in the announcement history with the reason.

**Rules:**
- **Quiet hours:** 22:00–07:00 by default. High-priority rules may speak during quiet hours; nothing speaks while paused.
- **Cooldowns:** a per-rule cooldown applies.
- **Hourly cap:** at most 6 announcements per hour.
- **No duplicates:** each moment is announced once (key per rule and minute; camera greetings once per household).

**Camera greetings** happen on *arrival*: when a person is seen after the camera saw nobody for 30 minutes. Sitting in the room doesn't trigger repeat greetings. The hub log prints a `trace` line per check (motion → check, Gemini, rules, total seconds).

### Daily updates (morning and evening)
Set them in Ojas → Connected → Alexa → **Daily updates** (defaults: 07:00 and 21:30).
- **Morning:** today's breakfast, lunch and dinner, anything to do before cooking, and shared reminders (groceries and meal prep by default; switch any other reminder on with "Say it in the Alexa morning update").
- **Evening:** tomorrow's meals and what to soak or get ready before bed. If tomorrow's plan is still being made, it waits up to 10 minutes for it.
- Built from the saved plans only (no AI call, no cost). Each plays once per day (the database refuses a second copy, so a hub restart can't replay it); an update not collected within 20 minutes is dropped rather than played late. Inside the hub's quiet hours it is skipped and the history says why.
- Never spoken: weight, calories, lab results, reports, medicines, weigh-ins, sleep and check-ups.

**Languages:** English and Hindi (set the Echo's language to Hindi for Hindi). **Telugu isn't available**: Alexa has no Telugu voice or skill locale.

### Two-way voice (Alexa skill)
1. At developer.amazon.com, create a **Custom** skill named Ojas, with locale English (India), "Provision your own" backend.
2. In JSON Editor, paste `docs/alexa/interaction-model.en-IN.json` and build the model.
3. Under Endpoint, choose HTTPS: `https://wknasvbjrsjtaqfonytn.supabase.co/functions/v1/alexa?forceFunctionRegion=ap-southeast-2` (runs next to the database, so answers come faster), with certificate "My development endpoint is a sub-domain of a domain that has a wildcard certificate".
4. Copy the Skill ID and set it as a function secret: `npx supabase secrets set ALEXA_SKILL_ID=amzn1.ask.skill....`
5. Test it: the skill is enabled for your Amazon account in development. Say "Alexa, open Ojas".
6. In Ojas → Connected → Alexa → **Link my Alexa**, then say "Alexa, ask Ojas to link code 1 2 3 4 5 6".

Every request is verified as signed by Amazon (certificate chain, signature, timestamp) and as coming from your skill. Spoken answers are filtered for shared speakers. Anyone near the Echo can ask, so medical details are never spoken.

## 4. Automations
In **Connected → Automations**, each rule is **When** (arrive/leave a place, someone seen in an area, a set time, still for an hour) + optional **If** (time window, mode, partner home, steps or water below a level) + **Then** (say on Alexa, notify the phone, log water). Eight useful rules are created for you and can be edited or switched off. The history shows every run, and why a rule stayed quiet.

## 5. Coach (camera rep counting)
Coach counts squats, push-ups, curls, jumping jacks and lunges with the phone's or laptop browser's camera (MediaPipe, on that device). The home camera isn't used for counting: Gemini can't count reps in real time, and counting on the hub would load the laptop.

## 5b. Gemini camera AI and Look now
Cameras → Camera AI (Gemini) → **Gemini camera AI** (off by default). When on:
- **Presence:** motion on an approved camera sends one snapshot to Gemini; if people are visible, Ojas records "someone, living room" and runs camera rules (greetings and so on).
- **Look now:** ask "what's happening at home?" in the app or the Ojas chat for a 1–3 sentence description.

Only text is kept; images are never stored. On Gemini's free tier Google may use the images to improve its products and reviewers may see them; the switch says so. When it's off, recording continues but camera rules don't run.

## 6. Summaries
"What happened today?", "How much time did I spend at the office?", "How many times did I visit the gym this week?", "Summarise our weekly wellness activities", "What is my plan for tomorrow?" all work in Connected → Overview and on Alexa. Answers list **Confirmed** facts from records. The app may add one sentence clearly labelled **AI interpretation**; Alexa reads the facts only.

## Troubleshooting
| Problem | Fix |
|---|---|
| Arrivals not detected | Location "Allow all the time"; battery optimisation off for Ojas; device location on; boundary at least 150 m |
| Camera "Not reachable" | Turn on RTSP/ONVIF in the camera's app; check the address and credentials; `.\hub.ps1 probe` |
| Hub shows Offline | `.\hub.ps1 status`; is Docker Desktop running; is the laptop on mains power and online |
| Announcements "failed" | Check the reason in history; Voice Monkey token/device; Home Assistant Alexa Media Player sign-in |
| Recordings won't play | Tailscale on the phone and laptop; run `install.ps1` again to set the private address |
| Frigate crashes with "Bus error" | Raise `shm_size` in `hub/docker-compose.yml` |
