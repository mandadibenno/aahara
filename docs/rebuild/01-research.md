# Ojas rebuild: product, platform and regulatory research (2026-12-03)

Sources are linked at the end. Points marked *(verify)* come from secondary sources and must be checked against the official text before launch.

## 1. What leading products get right and wrong

| Product | Strength worth learning from | Common complaint / gap | What Ojas does differently |
|---|---|---|---|
| Apple Health | One private store for everything; strong permission model; "Highlights" surface only what changed | It is a database, not a guide; little interpretation; no India food or lab context | Ojas interprets: "what changed and what to do", linked to the source record |
| Samsung Health / Fitbit / Garmin Connect | Excellent device data, sleep stages, trends | Each is locked to its own hardware; heavy dashboards with dozens of tiles | Ojas is hardware-agnostic (Health Connect) and shows 3–5 things that matter today |
| WHOOP / Oura | One daily score that tells you how hard to push; calm, premium design | Paid hardware plus a subscription; proprietary scores without clinical meaning | Ojas uses plain measures with ranges and trends, **no invented composite health score** |
| HealthifyMe / MyFitnessPal | Huge food databases, photo logging, coaching | Users report billing and auto-renewal disputes, paywalled macros, crashes after AI features, rigid plans and slow support | Transparent plans with cancel anywhere; macros stay free; plans built from your own food, not a fixed template |
| Practo / Eka Care | Doctor discovery, appointment booking, record lockers, ABHA | Records are stored but not understood; complaints about upload and support | Records become a searchable timeline with explained results and doctor-ready summaries |
| AI health assistants | Natural conversation | Forget context; generic answers; confident diagnoses | Answers from your own records, cite the record and date, separate "observation" from "possible association", and escalate emergencies |

**The opportunity:** no single product connects food → activity → sleep → symptoms → reports → doctor → family → voice for Indian users in Indian languages and cuisines. Ojas's identity is the **connection layer**: one calm, honest intelligence over everything you already have.

## 2. Design direction (from the research)

- **One question per screen.** Today answers "what matters now", Food answers "what do I eat", Health answers "what has changed".
- **Progressive disclosure.** Three priorities on Today; everything else is one tap away.
- **Calm, not clinical.** A warm neutral base, one confident accent, and severity colours used only for real flags. A serif for headings (human) and a geometric sans for data (precise).
- **Honest data.** Every number shows its source (you, Health Connect device, AI estimate) and its age ("synced 3 h ago"). No fake real-time.
- **Time-aware.** Morning, afternoon, evening and night modes change the order of Today, not the app.

## 3. Health data integrations: what is actually possible

| Source | Official route | Requirements | Plan |
|---|---|---|---|
| Android Health Connect (covers Samsung Health, Galaxy Watch, Fitbit app, Pixel Watch, many others) | Health Connect SDK in the Android app | Google Play health-apps declaration; already built and working | **Live**, extend metrics (BP, glucose, SpO2, temperature, cycle) |
| Apple HealthKit / Apple Watch | Native iOS app | Mac + Xcode + Apple Developer Program ($99/yr) | **Foundation only** (shared ingest API ready); build once you have a Mac |
| Samsung Health Data SDK (direct) | Samsung partner program | Partner approval | Not needed: Samsung Health already writes to Health Connect |
| Fitbit Web API | **Being shut down**: support ends 30 Sep 2026, API off 30 Oct 2026 | Must use the new Google Health API with Google OAuth; all scopes are "Restricted", so a privacy and security review is required | Use Health Connect now; apply for the Google Health API when commercial |
| WHOOP | OAuth 2.0 REST API v2 with webhooks | Developer dashboard app; WHOOP makes no HIPAA representations | **Foundation** (OAuth connector); live once you register an app |
| Oura | API v2, OAuth, per-data-type consent | App approval beyond a small user count *(verify)*; newer rings need an Oura membership *(verify)* | **Foundation** |
| Garmin Connect | Health API, business developers only | Approval; new applications reportedly paused *(verify)* | Documented as pending approval |
| Strava | OAuth API | Strava's API agreement restricts AI use of its data and shows data only to the athlete *(verify)* | Optional later; Health Connect already receives Strava workouts on Android |

No connection is ever shown as "connected" unless a real sync has happened.

## 4. Alexa

- An official custom skill with **account linking** is the supported way to connect without developer-console work. Users enable the skill and sign in to Ojas once. The current "link code" flow is replaced by OAuth account linking, which needs an authorization endpoint in Ojas.
- **Policy:** health skills must carry a "not medical advice" disclaimer and direct emergencies to local emergency numbers. Advertising in responses or reminders is not allowed. HIPAA-eligible skills (US only) need a covered entity and a BAA, which is not relevant for an India wellness skill. Ojas never speaks medical details on a shared speaker by default.
- **Reminders:** the Alexa Reminders API lets a skill create reminders after the user grants the reminders permission. These are user-scoped routine reminders (meal, water, workout), not medical alarms.
- **Languages:** English (India) and Hindi are supported Alexa locales. **Telugu is not available on Alexa**, so Telugu stays in the app.
- **Publishing:** live certification needs a privacy policy URL, test instructions and a test account. You do this from your Amazon developer account; I prepare everything.

## 5. Indian regulation (product implications, not legal advice)

- **DPDP Act 2023 + DPDP Rules 2025** (notified 13 Nov 2025; most obligations from May 2027, consent-manager rules from Nov 2026 *(verify)*): explicit, specific consent; purpose limitation; a way to withdraw consent, correct, export and erase data; breach notification (72-hour detail report); verifiable parental consent for children's data. Ojas already has per-purpose consent records, export and deletion; **guardian consent for child profiles** must be added.
- **CDSCO Medical Device Software guidance** (final, July 2026): software with a medical purpose (diagnosis, treatment decisions, monitoring of disease) is a medical device under MDR 2017, Classes A–D. General wellness and record-keeping software is out of scope. **Implication:** Ojas stays a wellness and records product. It explains reports using the report's own reference ranges, never diagnoses, never doses, and labels associations as associations. Symptom urgency guidance stays rule-based and conservative, and is shown as "seek care" guidance, not triage scores. Any future feature that diagnoses or directs treatment needs regulatory assessment first.
- **Telemedicine Practice Guidelines 2020 / NMC:** only registered medical practitioners (verified against the NMC/State Medical Council register) may consult. Consultation records and consent must be kept. Ojas facilitates enquiries and appointments; it does not rank doctors by payment.
- **ABDM / ABHA:** optional later integration to pull records from the national health stack (needs ABDM sandbox registration and certification).

## 6. AI providers

The main model is chosen after a measured benchmark on your own data types (see `03-ai-benchmark.md`). Requirements: paid API terms that exclude training on inputs, structured output, vision for reports and food, good Hindi and Telugu, and streaming.

## Sources

- DPDP Rules: [PIB notification document](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf), [Bar & Bench](https://www.barandbench.com/view-point/meity-notifies-final-digital-personal-data-protection-rules-2025), [Chambers](https://chambers.com/articles/s-r-data-india-s-digital-personal-data-protection-regime-takes-effect)
- CDSCO software guidance: [Emergo by UL (final guidance)](https://www.emergobyul.com/news/india-cdsco-finalizes-guidance-medical-device-software?linkId=987899634), [India Briefing](https://www.india-briefing.com/news/cdsco-draft-guidance-medical-software-40691.html), [Cyril Amarchand Mangaldas](https://corporate.cyrilamarchandblogs.com/2026/01/medical-device-as-software-has-cdsco-guidance-changed-the-rules/)
- Alexa: [Policy requirements for Alexa skills](https://developer.amazon.com/en-IN/docs/alexa/custom-skills/policy-requirements-for-an-alexa-skill.html), [HIPAA-eligible skills](https://developer.amazon.com/en-AU/docs/alexa/custom-skills/requirements-for-hipaa-eligible-skills.html)
- Fitbit / Google Health API: [About the Google Health API](https://developers.google.com/health/about), [Fitbit developer blog](https://dev.fitbit.com/build/)
- WHOOP: [API terms](https://developer.whoop.com/api-terms-of-use/); Oura: [OpenAPI spec](https://cloud.ouraring.com/v2/static/json/openapi-1.35.json), [Terra on Oura access](https://tryterra.co/blog/oura-api-ai-apps-access-permissions-commercial-restrictions); Garmin: [Health API](https://developer.garmin.com/gc-developer-program/health-api), [Program FAQ](https://developer.garmin.com/gc-developer-program/program-faq), [Terra on the program pause](https://tryterra.co/blog/garmin-connect-developer-program-pause)
- Competitor complaints: [HealthifyMe on Trustpilot](https://www.trustpilot.com/review/www.healthifyme.com?page=2), [Kimola HealthifyMe report](https://kimola.com/reports/unlock-insights-healthifyme-user-feedback-analysis-report-app-store-in-154445), [Eka Care on SoftwareFinder](https://softwarefinder.com/emr-software/eka-care/reviews)
