# Ojas rebuild: product plan and roadmap

**Vision:** a personal health operating system. It connects what you eat, how you move, how you sleep, what your reports say and who cares for you into one calm intelligence, with qualified professionals one step away.

## Information architecture

| Tab (mobile bottom bar / desktop sidebar) | Answers | Contains |
|---|---|---|
| **Today** | What matters now? | Time-of-day briefing, 3 priorities, quick log, medications due, next appointment, data freshness |
| **Food** | What do I eat? | Meal plan (day/week, regenerate one meal), food log (photo, voice, text, barcode, label, search, saved), grocery, kitchen (ingredients → recipes) |
| **Ojas** (centre) | Ask anything | Assistant with your authorised context, voice in/out, sources cited, emergency escalation |
| **Move** | How do I train and recover? | Workout plans, workout log (sets/reps/weight), steps, sleep and recovery, Coach (on-device rep counting) |
| **Health** | What has changed? | Timeline (lifetime memory), records and reports, vitals and logs, trends, Detective (patterns), weight journey, doctor visits |
| Profile menu (avatar) | Me and mine | Family profiles, Care team and doctors, Devices and apps, Alexa, Plan and billing, Privacy and data, Settings, Feedback |

Professionals get a separate **Ojas Pro** portal (`/pro`), and staff get an **Admin** console (`/admin`). Both are on the same backend, with role checks and audit logs.

## Phases (in your priority order)

Each phase ends with the app working, tests passing and a commit. Status is updated as work lands.

| # | Phase | Scope | Status |
|---|---|---|---|
| 0 | Audit, research, backup | `00-audit.md`, `01-research.md`, this plan, archive branch | ✅ Done |
| 1 | Foundation clean-up + design system + new navigation | Remove camera, places, automations and Voice Monkey from the app; new tokens, typography, components, light and dark themes; new shell and IA; Alexa settings page | ✅ Done (Today priorities engine, Health overview, Me, Alexa pages; old addresses redirect) |
| 2 | AI benchmark and provider architecture | Measured provider comparison on your data types; capability-based routing (fast / vision / reasoning); tool layer; safety and urgency module | ✅ Built (OpenAI GPT-6 Luna alongside Gemini and optional Claude; router by input type, privacy approval, admin choice and benchmark, with circuit breaker and fallback that never moves health data to an unapproved provider; one assistant with 13 validated, idempotent, undoable tools; output safety check; budgets with alerts; admin AI page with usage, cost, latency and projections; 11-case synthetic benchmark). Live comparison runs once the keys are set on staging |
| 3 | Profiles and onboarding | Guided onboarding (goals, lifestyle, allergies, conditions, medications, sleep, language); adaptive Today | ✅ Done (health profile with focus, language, life stage, lifestyle, conditions with food-rule preview, medicines with reminders; Health profile screen; pregnancy pauses deficits; Today nudges for wind-down, missing HbA1c and unfinished profile; health food rules from labs and conditions) |
| 4 | Unified daily logs | Vitals (BP, glucose, HR, SpO2, temperature), symptoms, mood/stress, digestion, cycle, notes; source labels; edit, filter and export | ✅ Done (Logs screen with quick add, rule-based reading checks and emergency guidance, trend chart, 7/30/90-day filters, CSV export; home BP and fasting sugar averages feed food rules; assistant safety fast path) |
| 5 | Nutrition, food logging, weight | Barcode (Open Food Facts), label scan, search, recipes, regenerate one meal, weekly plans, budget; weight journey with BMR/TDEE and milestones | ✅ Done (barcode lookup via Open Food Facts, nutrition-label reading, typed packaged foods, recipes; health food rules extended to own foods; change one meal; plan a week day by day; shared weekly food budget; journey progress and milestone dates. Search, saved meals and BMR/TDEE targets were already in place) |
| 6 | Records intelligence and lifetime memory | Async report jobs with progress; confirm unclear values; history comparison; timeline; natural-language search with citations; doctor-ready summary | ✅ Done (analysis progress steps; rule-based plausibility checks plus the AI's own doubts mark values to check, which stay out of health context and food rules until confirmed; corrections keep the original reading in the database; latest-vs-previous comparison and a chart per test; lifetime timeline; record search with rule-based matching and an optional AI answer whose citations are validated; printable doctor summary, symptoms only by choice) |
| 7 | Fitness | Workout plans and logs, recovery, rest-day guidance, restrictions | ✅ Done (rule-based weekly plans from goal, days, time, equipment and restrictions; limits from the health profile including pregnancy, heart, BP, back and knee; 55-exercise library with cues and swaps; logging with sets, effort and pain, mirrored into activity; progression from earlier sessions; daily readiness from sleep, resting HR, HRV, symptoms, BP, glucose and training load with rest-day guidance; WHO weekly totals; Today nudge; assistant context) |
| 8 | Integrations | Connector framework (OAuth, refresh, incremental sync, de-duplication, sync history); Health Connect extended; WHOOP/Oura foundations; HealthKit foundation | ✅ Done (OAuth with PKCE, encrypted tokens, refresh on expiry or 401, sync locks for single-use refresh tokens; incremental sync with a 2-day overlap, every ~3 hours plus Sync now; fixed source priority and cross-app de-duplication shared by every source; sync history for phone and services; WHOOP v2 and Oura v2 mapped from their published APIs, offered only once their app credentials are set; disconnect with revoke and optional data deletion; Health Connect now also reads blood pressure, glucose and temperature; HealthKit mapping on the server, not shown until an iPhone app exists) |
| 9 | Detective (patterns) | Association engine with minimum-data thresholds and uncertainty language | |
| 10 | Care: doctors and professionals | Pro registration, NMC/council verification workflow, admin approval, discovery, enquiries with explicit sharing consent, visit companion | |
| 11 | Family | Profiles for dependents, guardian consent, caregiver permissions, emergency passport | |
| 12 | Alexa | OAuth account linking, logging intents with confirmation, Reminders API, Hindi | |
| 13 | Subscriptions and admin | Entitlements, trials, usage limits, Razorpay (test mode first), admin console, feature flags | |
| 14 | Hardening and the test week | Performance benchmarks (p50/p95), accessibility, E2E tests, test-week dashboard, in-app feedback, 7-day checklist | |

## Rules for every phase

- No simulated integrations, invented data or fake statuses. Unbuilt features are not shown.
- Deterministic code for numbers; AI only for language, extraction and judgement, always validated.
- Wellness, not diagnosis: no diagnoses, doses or treatment changes. Emergencies get emergency guidance.
- No destructive database change and no production release without your explicit approval.
