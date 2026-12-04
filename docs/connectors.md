# Connected services: WHOOP, Oura and Apple Health

Ojas reads wearable data three ways:

| Source | How | Status |
|---|---|---|
| **Health Connect** (Android) | The Ojas Android app reads it on the phone and uploads it ([android.md](android.md)) | Live |
| **WHOOP** | Direct connection: you sign in at WHOOP, Ojas reads through WHOOP's developer API v2 | Built; offered once the server has WHOOP app credentials |
| **Oura** | Direct connection: you sign in at Oura, Ojas reads through Oura's API v2 | Built; offered once the server has Oura app credentials |
| **Apple Health** (HealthKit) | Server-side mapping only | Not offered: needs an iPhone app (native iOS build, paid Apple Developer membership) |

A service appears on **Me → Devices and apps** only when the server is set up for it. Nothing is shown for a service that can't be used.

## What each service brings in

| | WHOOP | Oura |
|---|---|---|
| Sleep sessions with stages | Scored sleeps (naps kept as sessions, not counted in the night's total) | Sleep periods except "rest" and deleted ones |
| Sleep minutes per night | Light + deep (slow wave) + REM of the main sleep | Total sleep of all non-nap periods |
| Resting heart rate | Recovery's resting heart rate | Lowest heart rate of the main (long) sleep, which Oura shows as resting heart rate |
| HRV (RMSSD, ms) | Recovery's `hrv_rmssd_milli` | Average HRV of the main sleep |
| Blood oxygen, breathing rate | Recovery SpO₂; sleep respiratory rate | Daily SpO₂ average (0 means not measured and is dropped); average breath |
| Own scores | Recovery %, day strain (finished days only) | Readiness score, sleep score |
| Activity | Day calories (kJ ÷ 4.184), average and max heart rate; workouts | Steps, active and total calories; workouts |

Only scored records are stored; pending or unscorable ones are picked up by a later sync. Every value is range-checked before it's stored. These readings feed the same places as Health Connect data: activity totals, sleep, workout readiness (resting heart rate and HRV baselines), the assistant and partner sharing (scores follow the heart, sleep or activity scope).

## When two sources record the same thing

- **Daily values** (one per day per metric): Health Connect is preferred for steps, distance and calories; a directly connected WHOOP or Oura is preferred for sleep, resting heart rate, HRV, blood oxygen and breathing rate. A lower-priority value never overwrites a higher one; the sync history counts them as "kept from a preferred source".
- **Sleep and workouts:** a session overlapping another app's by more than half is a duplicate and isn't stored again (WHOOP and Oura also write to Health Connect, so this is common).
- **Weigh-ins and home readings:** the same value within 10 minutes from another app (or typed in by you) is a duplicate.
- **Re-syncs** update records by their id; they never add copies.

## How syncing works

- **First sync** runs straight after you connect and reaches back 30 days.
- **Afterwards** each connection syncs about every 3 hours (every 12 hours after an error), from the per-minute background tick, two connections per tick. Each sync re-reads the last 2 days, because both services re-score sleep and recovery after the fact.
- **Sync now** is allowed every 5 minutes. A connection is locked while it syncs, so two syncs never use the same single-use refresh token.
- **Tokens** are refreshed 5 minutes before they expire, or after a 401. If the refresh fails, the connection shows "Sign in again" and stops syncing until you reconnect.
- **Rate limits:** WHOOP allows 100 requests a minute. A 429 stops the sync and it tries again later.
- **History:** every sync from every source (phone included) is listed with what was saved, skipped as duplicate, kept from a preferred source, or dropped as out of range.

## Security and privacy

- Sign-in uses OAuth 2.0 with PKCE and a single-use state (stored as a hash, valid 10 minutes). Ojas never sees your WHOOP or Oura password.
- Access and refresh tokens are encrypted with AES-256-GCM (`TOKEN_ENC_KEY`) before they're stored, in a table only the server can read. They never reach the browser and aren't in your data export.
- One WHOOP or Oura account can be connected to only one Ojas account.
- Wearable sync consent is checked before connecting and before every sync.
- **Disconnect** asks the service to revoke Ojas's access (best effort), deletes the tokens, and, if you choose, deletes everything imported from that service. Deleting your Ojas account revokes access too.
- Ojas only reads; it never writes to WHOOP or Oura.

## Setting it up (staging first)

You register the developer apps and set the secrets yourself; don't paste any of these values into chat.

1. **Token key.** Generate one and set it as the `TOKEN_ENC_KEY` secret (Dashboard → ojas-staging → Edge Functions → Secrets):
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
   Keep it: if it's lost or changed, everyone has to reconnect.
2. **WHOOP:** at developer.whoop.com, create a team and an app.
   - Scopes: `read:recovery`, `read:cycles`, `read:workout`, `read:sleep`, `read:profile` (refresh tokens come from the `offline` scope Ojas requests).
   - Redirect URL: `https://matqqfivsgqjekdlfkjh.supabase.co/functions/v1/connect-callback`
   - Set `WHOOP_CLIENT_ID` and `WHOOP_CLIENT_SECRET`.
3. **Oura:** at cloud.ouraring.com → API applications, create an application.
   - Redirect URI: `https://matqqfivsgqjekdlfkjh.supabase.co/functions/v1/connect-callback`
   - Scopes requested: `personal`, `daily`, `workout`, `spo2`.
   - Set `OURA_CLIENT_ID` and `OURA_CLIENT_SECRET`.
4. Make sure `APP_ORIGINS` includes the address you open the app from; the sign-in returns only to an allowed origin.

For production, use separate apps (or add the production redirect URL `https://wknasvbjrsjtaqfonytn.supabase.co/functions/v1/connect-callback`) and a separate `TOKEN_ENC_KEY`, only once a production release is approved.

## Apple Health

`mapHealthKit` in `core/connectors.ts` maps HealthKit samples (steps, distance, active and basal energy, flights, resting heart rate, SpO₂, breathing rate, VO₂ max, weight, body fat, blood pressure, glucose with meal timing, body temperature, sleep stages) to the same format, with exact-unit checks. Apple's HRV is SDNN, not RMSSD, so it isn't mapped. There's no iPhone app to read HealthKit yet; until there is, nothing about Apple Health is shown in the app.
