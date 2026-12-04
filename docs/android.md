# Ojas for Android

The Android app (package `com.aahara.sync`) is the Ojas web app in a **Trusted Web Activity**: the live site
(https://app.pramodbenno.in) full-screen, with the same sign-in, notifications and offline support, so web updates reach
the phone instantly. It also contains **watch sync** (Health Connect), opened from Settings → Devices or by long-pressing
the app icon. Long-press also offers *Log food* and *Ask Ojas*.

- **Install:** download `Ojas-<version>.apk` from https://github.com/mandadibenno/aahara/releases/latest on the phone and
  allow installs from the browser when asked. New versions install over the old one.
- **Release:** push a tag `android-vX.Y.Z` (or run *Android app release* manually). CI builds, verifies the signature
  against `web/public/.well-known/assetlinks.json`, and publishes the APK.
- **Signing key:** PKCS#12 keystore stored as the `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` repository secrets, with an offline backup kept by the owner.
  Losing it means existing installs cannot be updated, only reinstalled.
- **Site verification:** `web/public/.well-known/assetlinks.json` must list the signing certificate's SHA-256. If it does
  not match, Android shows the site with a browser address bar instead of full-screen.
- **iPhone:** use Safari → Share → Add to Home Screen (full-screen, offline, notifications on iOS 16.4+). TestFlight
  requires a paid Apple Developer Program membership.

## Watch sync details

Health Connect is an on-device Android API, so a website cannot read it. Ojas Sync is a small Android app that reads Health Connect and uploads to your Ojas backend. It covers:

- **Samsung Galaxy Watch / Samsung Health**: Samsung Health syncs to Health Connect in both directions.
- **Google Pixel Watch / Fitbit**: the Fitbit app writes to Health Connect.

The legacy Fitbit Web API was turned off in autumn 2026, and its replacement (Google Health API) requires a restricted-scope security review. Health Connect is therefore the one practical route for a personal app.

## Install

### Option A: download from GitHub Actions (no Android Studio)

1. Every push runs **CI**, which builds a debug APK. Open the run → **Artifacts** → `aahara-sync-debug-apk`.
2. Copy it to your phone and open it. Allow "Install unknown apps" for your file manager when asked.

### Option B: signed release

1. Create a signing key once, on a computer with a JDK:
   ```bash
   keytool -genkeypair -v -keystore aahara-release.jks -alias aahara -keyalg RSA -keysize 4096 -validity 10000
   base64 -w0 aahara-release.jks > keystore.b64
   ```
2. Add GitHub secrets: `ANDROID_KEYSTORE_BASE64` (contents of `keystore.b64`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`aahara`), `ANDROID_KEY_PASSWORD`. Keep the `.jks` file safe and out of Git; you need the same key for every update.
3. Push a tag such as `sync-v0.1.0`. The **Android release APK** workflow attaches the signed APK to a GitHub Release.

### Option C: Android Studio

Open the `android/` folder, let Studio create the Gradle wrapper, and run on your phone.

## Set up

1. Make sure Samsung Health or the Fitbit app is syncing to Health Connect. Check in Health Connect → App permissions.
2. In the web app: **Settings → Devices → Pair a phone**. On the same phone, tap **Open Ojas Sync**, or type the server address and code into the app.
3. In Ojas Sync: **Allow access** → choose the data types. Allow **Access data in the background** for automatic hourly sync where offered.
4. Tap **Sync now**. The first sync sends the last 30 days.
5. Wearing two devices? In Health Connect → **App priority**, put your main source first, so steps and calories aren't double-counted.

## How sync works

| Data | How it's read | De-duplication |
|---|---|---|
| Steps, distance, active and total calories, BMR, heart rate (avg/min/max), resting HR, floors, exercise minutes | Health Connect daily aggregation | Health Connect applies your app priority |
| Sleep duration | Aggregation, noon to noon, dated by wake-up day | Health Connect |
| HRV, SpO₂, respiratory rate, VO₂ max | Individual readings averaged per day | n/a |
| Sleep sessions and stages, workouts | Individual records with Health Connect ids | Server drops sessions overlapping another app's by more than 50% |
| Weight, body fat | Individual records | Server drops readings within 10 minutes and 0.2 kg of another app's |
| Blood pressure, blood glucose, body temperature | Individual readings (mmHg, mg/dL, °C), with glucose timing (fasting, before or after a meal) when the app recorded it | Server drops a reading within 10 minutes and 2 mmHg / 2 mg/dL / 0.1 °C of one already stored, including one you typed in. They appear in **Health → Logs** labelled Health Connect |

Every sync is listed in **Me → Connections → Sync history**. If you also connect WHOOP or Oura directly, see [connectors.md](connectors.md) for which source wins when both record the same thing.

## Limitations

- **Stress** is not available: Samsung's stress score and Fitbit's stress management score aren't shared to Health Connect. The app says so instead of showing a made-up number.
- **Background sync** needs Health Connect's background-read feature, which depends on the Health Connect version on the phone. Without it, the app syncs when you open it. Android may also delay hourly work under Doze or battery saver.
- **iPhone:** Health Connect is Android-only. An iPhone user can use everything in the web app except automatic watch sync. Apple Health would need a separate iOS app built on a Mac.
- Watch calories and sleep stages are device estimates and are labelled as such.

## Security

- The phone never sees your password. The pairing code is single-use and expires in 10 minutes.
- The device token is stored encrypted with an AES-256-GCM key held in the Android Keystore, and is excluded from backups.
- Unlink a phone at any time in **Settings → Devices**. Its token stops working immediately.
