# Architecture

## Components

| Component | Technology | Responsibility |
|---|---|---|
| Web app | React 19, TypeScript, Vite, TanStack Query, React Router, Recharts, Workbox | All screens, offline app shell, push subscription, voice capture (Web Speech API), image downscaling before upload |
| Shared core | Pure TypeScript (`supabase/functions/_shared/core`) | BMR/TDEE/adaptive expenditure, calorie floors, weight trend, plateau, roadmap, plan balancing, lab safety rules, reminder logic, wearable validation and de-duplication, food table. Imported by both the web app (`@core/*`) and the Edge Functions, so both always compute the same numbers. |
| Database | Supabase Postgres 17 (production `aahara`; staging `ojas-staging`, see staging.md) | Row Level Security on every table, RPCs for households, sharing, consent and the task queue |
| Storage | Supabase Storage | Private buckets `medical-documents` and `food-photos`, one folder per user |
| Edge Functions | Deno | AI calls, the background agent, wearable ingestion, device pairing, export and deletion |
| Scheduler | Supabase Cron (pg_cron + pg_net) | Calls `agent-tick` every 5 minutes |
| AI | OpenAI (GPT-6 Luna), Google Gemini and optionally Claude, behind one router | Structured outputs for plans, reports, food estimates and summaries; streaming chat with app actions. See [ai-setup.md](ai-setup.md) |
| Android companion | Kotlin, Jetpack Compose, Health Connect 1.1.0, WorkManager | Reads Health Connect and uploads to `wearable-ingest` |

## The background agent

```mermaid
sequenceDiagram
  participant Cron as Supabase Cron (every 5 min)
  participant Tick as agent-tick
  participant DB as Postgres
  participant Worker as agent-worker
  participant AI as AI provider (router)
  Cron->>Tick: POST + x-cron-secret
  Tick->>DB: enqueue_due_agent_tasks()  (idempotency keys)
  Tick->>DB: due reminders → evaluate context → push / skip
  Tick->>DB: claim_agent_tasks(4)  (FOR UPDATE SKIP LOCKED)
  Tick-->>Worker: one request per task (background)
  Worker->>DB: build context (targets, intake, wearables, labs, memory)
  Worker->>AI: structured request
  AI-->>Worker: plan / summary / report JSON
  Worker->>DB: validate, balance portions, store
  Worker->>DB: finish_agent_task(ok) or retry with backoff
  Worker-->>Worker: push "Tomorrow's plan is ready"
```

- **No duplicates:** each scheduled task has a unique `idempotency_key` (for example `daily_plan:h:<household>:<date>`), so a repeated tick inserts nothing new.
- **Retries:** failures are retried after 5, 10 and 20 minutes. Permanent errors (no consent, budget used up, incomplete profile) are not retried. A task whose worker died is reclaimed after 15 minutes.
- **Logs:** `agent_logs` records every run with duration and warnings, and `ai_usage` records tokens and cost per user and task.
- **Cost control:** every AI call checks the person's monthly budget (`user_settings.ai_monthly_budget_usd`) and the overall monthly budget (`ai_settings`) first.
- **AI routing:** `_shared/core/airouter.ts` picks a provider per task from the admin's configuration (`ai_providers`, `ai_routes`, `ai_settings`), the latest benchmark and a circuit breaker. Health data only goes to providers approved for it; free tiers never. `_shared/llm.ts` speaks each API (OpenAI Responses, Gemini, Claude). `_shared/aitools.ts` is the only way the assistant changes data. Usage, latency, tokens and cost per attempt are in `ai_usage`; admins see them at `/admin/ai`.

## AI-generated vs calculated

| Number | Source |
|---|---|
| Calorie, protein, fibre and water targets | Calculated in code (`core/energy.ts`), with the working shown to the user |
| Meal nutrition | Calculated from the food table; the AI only picks dishes and rough amounts |
| Portion sizes | AI proposes them; code rescales to each person's targets and enforces floors |
| Lab flags | Deterministic rules (`core/safety.ts`) combined with the report's own reference range; the AI's severity can only raise a flag, never lower it |
| Food photo estimates | AI estimate, always reviewed by the person before saving |
| Report summaries, plans' rationale, coaching notes | AI-generated and labelled as such |
| Grocery quantities | Calculated from the ready meal plans minus kitchen stock (`core/grocery.ts`); recipe conversions such as rotis → atta are marked "est." |
| Health food rules | Deterministic (`core/foodRules.ts`): labs from the last 18 months and recorded conditions become foods to avoid and daily limits for that person only. The planner removes or trims anything that breaks them after the AI answers, and again after portions are rescaled |
| Ingredient alternatives | Candidates filtered in code by everyone's diet, allergies and health food rules, amounts matched on protein; the AI only orders them and gives a short reason |
| Budget | Only from prices you typed in after shopping; shown with "prices known for N of M" |

## Grocery and kitchen

- **The list is never stored.** It is worked out each time (on the phone, in the assistant and on Alexa, by the same `buildList`) from the newest ready plan for each day, the household's kitchen stock and your choices. So it can't hold duplicates, follows plan changes immediately, and your own added items are never dropped.
- **Stock is shared by the household** (`pantry_items`, scoped by `kitchen_scope()`). Planned meals take stock in time order from today, so tomorrow's list already accounts for tonight's dinner.
- **Your choices** (in the cart, unavailable, moved to the next list, a different quantity, items you added) are rows in `grocery_items`. Choices about planned ingredients expire after the dates they were made for.
- **Nothing is bought or used up automatically.** Stock changes only through `kitchen_apply()`, after you confirm a purchase or confirm that a meal was cooked. Each confirmation has a key, so pressing twice or an offline retry counts once.
- **Offline:** the last plans, stock and choices are kept on the phone (removed on sign-out); changes made without signal wait in a queue and are sent in order when the connection returns.
- **Evening reminder:** a reminder of kind `grocery` builds tomorrow's list and only notifies when something needs buying ("You need to purchase 8 ingredients for your planned meals"), opening `/food/grocery?when=tomorrow`.
- **Alexa:** "what groceries do I need", "add eggs to my grocery list", "I already have rice at home", "what ingredients do I need for dinner". Item names and counts only; no health data is spoken.

## Health food rules

| Trigger (lab or condition) | Food rule |
|---|---|
| HbA1c ≥ 6.5% or fasting glucose ≥ 126 mg/dl, or diabetes | No added sugar, sweets, sweetened tea or refined flour; white rice and poha ≤ 150 g raw a day; sweet fruit ≤ 150 g |
| HbA1c 5.7–6.4% or fasting glucose 100–125 (lab, or a home fasting average from 3+ readings in 30 days), or prediabetes / PCOS | No sweets or sweetened tea; added sugar ≤ 10 g; white rice ≤ 200 g raw |
| High triglycerides | No sweets, sweetened drinks or fried snacks; added sugar ≤ 10 g |
| High LDL, total or non-HDL cholesterol, or heart disease | No fried snacks, butter or full-cream milk; ghee ≤ 5 g |
| Low HDL | No fried snacks or refined flour |
| High uric acid, or gout | No mutton, prawns, sardine or mackerel |
| High potassium, or eGFR < 45 | No coconut water, banana, dates, potato, sweet potato, spinach or amaranth |
| eGFR < 60, high creatinine, or kidney disease | No pickle or salty snacks (protein is left to the doctor) |
| Hypertension, or a home blood pressure average ≥ 135/85 (3+ readings, last 2 weeks) | No pickle or salty snacks |
| Fatty liver | No sweets, sweetened drinks or fried snacks; added sugar ≤ 10 g |

- **Only for that person.** In a shared meal, each person's portion follows their own rules. Calorie and protein targets and medicines are never changed by a rule.
- **Swaps suit everyone at the table.** A stand-in that someone in the household should avoid or limit is not offered, and the server refuses it. Only your own rules are named; others see "doesn't suit someone's health needs at your table", and Alexa just leaves it out.
- **Nothing about the rules is stored in the shared plan.** The plan log says only how many items a person's rules changed. Each person sees their own rules, and why, on the Health screen.

## Health profile

- **Fields** (`profiles`, readable only by the person): language for AI replies (English, Hindi, Telugu), life stage (pregnant, breastfeeding), up to three health focuses, work pattern, sleep quality, stress, smoking and alcohol. Conditions and medicines live in their own tables.
- **Where they are used:** plans and the assistant get them as context; the assistant and daily and weekly notes reply in the chosen language (screens stay English); conditions drive the health food rules; medicines get reminders at the times entered.
- **Pregnancy and breastfeeding:** no calorie deficit or surplus is ever planned, adaptive expenditure is not used (weight change is expected), the database refuses a new weight-loss goal, and AI notes are told not to suggest weight loss.
- **Today adapts:** a wind-down nudge in the hour before bedtime for people who want better sleep or sleep badly; a prompt to add an HbA1c result when someone with diabetes has none from the last six months; and a prompt to finish the health profile for people who joined before it existed.

## Daily logs

- **Two tables.** `vitals` holds home readings (blood pressure, glucose, heart rate, SpO₂, temperature) in fixed units (mmHg, mg/dL, bpm, %, °C); the app converts mmol/L and °F on entry and display. `journal_entries` holds symptoms (with severity), mood/stress/energy, digestion (Bristol scale and tags), cycle flow and notes.
- **Database checks** refuse impossible values (a diastolic above the systolic, 98.6 entered as °C, SpO₂ over 100) and entries missing what their kind needs.
- **Source labels.** Typed entries are `self_reported`, source `app`. Device readings are `wearable` with the device's source and id; people can delete them but not edit them, so they always match the device. Only the server can write device readings.
- **Assessment by rules, not AI.** `core/vitals.ts` grades each reading against AHA (blood pressure), ADA (glucose) and WHO/NHS (fever, oxygen, pulse) ranges and says what to do next. Dangerous readings, and symptoms or notes that match emergency red flags, show a Call 112 button; words about self-harm show Tele-MANAS (14416). The assistant answers those messages with the same guidance straight away, without AI.
- **Privacy.** Vitals are shared with a partner only under the existing heart sharing switch. The journal is never shared with anyone; the assistant sees the last week of it only in your own private chat.
- **Where logs are used.** Home blood pressure and fasting sugar averages (never a single reading) add food rules; plans and the assistant see recent readings; the Logs screen filters by kind and 7/30/90 days, draws a trend for one vital, and exports the filtered entries as CSV (cells that a spreadsheet would run as a formula are neutralised). Account export includes both tables.

## Your own foods, recipes and budget

- **Packaged foods.** A barcode is looked up by `food-lookup`: first among your saved foods, then on Open Food Facts (open data; only the barcode is sent). If it isn't there, `estimate-food` reads a photo of the nutrition table with AI, or you type the values. Every result is shown for checking: energy is worked out from protein, carbs, fat and fibre and compared with the label, impossible values are flagged, and you choose the diet from the green or brown dot before it is saved.
- **Recipes.** A home dish is entered once as raw ingredients for the whole pot and a number of servings. Nutrition per serving, the strictest diet and every allergen come from the ingredients (`core/ownFoods.ts`). Recipes can't contain other recipes.
- **Stored as your foods.** Both are rows in `foods` with your `owner_id` and a `u_` key, so search, logging and meal plans use them like any other food. Household members can see and use each other's, but only the owner can change one.
- **Health food rules apply to them too.** A recipe with an ingredient your rules avoid or limit is avoided as a whole. A packaged food high in sugar (over 22.5 g per 100 g, 11.25 g per 100 ml) is avoided under the blood sugar, triglyceride and liver rules; one high in salt (over 1.5 g per 100 g, 0.75 g per 100 ml) under the blood pressure and kidney rules. These are the UK FSA "high" bands.
- **Change one meal.** `generate-plan` with a `slot` asks the AI for just that meal, keeps the rest of the day, then runs the same safety checks, food rules and portion balancing on the whole day.
- **Plan a week.** `generate-plan` with `days` queues the first day; each finished day queues the next, so every day sees the ones before it and dishes vary. You get one notification when the week is done.
- **Weekly food budget.** Kept per kitchen in `kitchen_settings` and shared by the household. Plans are asked to stay within it. The grocery list shows the budget for its dates next to the estimated cost, which counts only items with a price you've recorded and says how many those are.
- **Weight journey.** The roadmap shows progress from the starting weight on the trend line, kg done and to go, and the date each milestone was first reached.

## Records: checking, history, search and the doctor summary

- **Progress.** `analyze-report` sets `medical_documents.progress` to `queued`, then `reading`, `checking` and `saving` as the job runs, and clears it when the job ends. The report screen polls while a report is processing and shows the steps.
- **Values to check.** Every extracted value is checked by fixed rules in `core/records.ts` (`checkReason`): an impossible value for the test, a value far outside the plausible range (often a misplaced decimal), a missing unit, a reversed range, or no result at all. The AI also marks any line it couldn't read with confidence. Such values get `needs_check`. Until the person confirms or corrects them on the report screen, they aren't used for health context, food rules, "Needs a look", results, the timeline or the doctor summary. "They match" confirms only the values that weren't marked; marked ones are confirmed one by one.
- **Corrections keep the original.** When a person changes a value or unit, a database trigger keeps what was first read (`original_value`, `original_unit`, `original_value_text`) and marks the row `corrected`; the original can't be rewritten later. A result's owner, report and date can't be changed by the person. The new value is re-assessed with `evaluateLab`.
- **History.** Results are grouped per test (by code, or by printed name for tests without one). The latest is compared with the one before (`compareLatest`; within 2% counts as the same). Results in different units aren't compared. Each test has a history page with a chart, the latest report's range, and a link from every point to its report.
- **Timeline.** `timeline()` lists analysed reports, results outside the printed range, conditions added or resolved, and medicines started or stopped, newest first, each linked to its source.
- **Search.** `records-search` runs rule-based matching (`searchRecords`) over the person's own results, reports, analyses, conditions and medicines: topics like "sugar" or "thyroid", document types, years, thresholds such as "above 7", and words. Up to 12 sources are returned. If the person has allowed AI, it may write a short answer from those sources only, citing each fact as [n]. Citations that don't point at a returned source are removed, and an answer with no valid citation isn't shown.
- **Doctor summary.** `/health/summary` is built in the browser from saved records only: basics, conditions, current medicines, allergies, the latest result of each test from the last 2 years with its range, date and source report, changes since the previous result for tests outside range, home-reading averages for 30 days (glucose separately per context), and the questions from the latest analysed report. Symptoms are included only if the person switches them on. It prints cleanly or saves as PDF from the browser.

## Workouts

- **No AI.** Plans, progression, readiness and limits are fixed rules in `core/fitness.ts`, following WHO 2020 activity guidelines, ACSM resistance-training progression, ACOG advice for pregnancy and ADA advice on exercise and blood sugar.
- **Setup** (`fitness_profiles`): goal, experience, days a week (1-6, so at least one rest day), minutes per session, equipment, and joints or movements to avoid (including no jumping, no floor work).
- **Health limits** come from the health profile: pregnancy (no impact, no lying on the back, no heavy lifting, doctor's OK first), heart conditions (doctor's OK first, no heavy lifting), high blood pressure (moderate loads, no breath-holding), back pain (spares the lower back), knee arthritis (no impact), osteoporosis (no loaded forward bends), diabetes and age 65+ (advice notes). When a doctor's OK is advised, the plan stays at beginner level.
- **Weekly plan** (`workout_plans`, one per Monday): a split chosen by goal and days a week, spread across the week. Each slot takes the first exercise from a 55-move library that suits the equipment, experience and limits; "B" days take the next option. Sets, reps and rest come from goal and experience; sessions are trimmed to the chosen length. A slot with no suitable exercise is left out and the plan says so. The plan is built when the screen is first opened in a new week and rebuilt when the setup changes. One exercise can be swapped for another of the same movement.
- **Logs** (`workout_logs`): sets with reps, weight or time, overall effort (RPE 1-10), and whether a joint hurt. A database trigger mirrors each log into `exercise_sessions` (`workout-<id>`), so activity totals, the assistant and partner sharing under "activity" count it; deleting the log removes it. Logs, plans and the setup are never shared.
- **Progression** (`nextTarget`): from the last earlier time you did an exercise. Every set at the top of the rep range without a very hard session: add weight (1-2.5 kg), add 2 reps, or move to the harder version. Otherwise hold. Pain in a joint the exercise loads suggests an alternative.
- **Readiness** (`readiness`): stop for heart warning symptoms, blood pressure of 180/110 or more, or glucose under 70 in the last hour; rest for a temperature of 38 °C or fever symptoms; one "easy" signal (under 5 hours' sleep, resting heart rate 7+ above your 14-day median, HRV 25% below it, two hard days in a row, recent joint pain, cold symptoms, glucose over 250) means go easy, two mean rest. Baselines need 4 days of data. Data that isn't there is listed as not checked, never guessed. On an easy day the screen offers an easier version with one set fewer and nothing that loads a sore joint.
- **Today and the assistant.** Today suggests the planned workout until it's logged. The assistant sees your setup, today's planned session and the last 7 days of workouts; shared household meal plans don't.

## Wearable data flow

1. Samsung Health, the Fitbit app and the Pixel Watch app write to **Health Connect** on the phone.
2. **Ojas Sync** reads it: daily totals through Health Connect's aggregation (which de-duplicates across apps using the priority you set); sleep, workouts, weigh-ins and home readings (blood pressure, glucose, temperature) as individual records with their Health Connect ids.
3. It uploads to `wearable-ingest` with a per-device token (only a SHA-256 hash is stored server-side).
4. `validateIngest` checks ranges per source and drops impossible values; `_shared/ingest.ts` stores the rest (shared with direct connections, below).
5. `wearable_sync_status` records what was granted or denied; `sync_runs` records every sync.

## Connected services (WHOOP, Oura)

Details and setup: [connectors.md](connectors.md).

- **Tables:** `connections` (status, cursor; owner can read, server writes), `connection_tokens` (AES-GCM encrypted, no policies: server only), `oauth_states` (hashed single-use state and PKCE verifier, server only), `sync_runs` (history from every source; owner can read). `wearable_daily.source` records which source each daily value came from.
- **Functions:** `connect` (user JWT: providers, start, sync, disconnect) and `connect-callback` (no JWT: the service redirects here; the single-use state identifies the person). `agent-tick` claims due connections each minute.
- **Pure core** (`core/connectors.ts`, tested): provider registry, consent URL, token timing, incremental window (30 days first, then 2 days' overlap), source priority, and mappers from WHOOP v2, Oura v2 and HealthKit records to the common payload.
- **Storage rules** (`_shared/ingest.ts`, used by every source): fixed source priority for daily values, overlap de-duplication for sessions, value-and-time de-duplication for weigh-ins and readings, upserts by id.
- **Locks:** `claim_connection_sync` / `claim_due_connections` (service role only) mark a connection as syncing for up to 10 minutes, because both services issue single-use refresh tokens.

## Request authentication

| Caller | Mechanism |
|---|---|
| Web app → database | User JWT (Supabase Auth) and RLS |
| Web app → user functions | User JWT verified by the platform (`verify_jwt = true`), then RLS or explicit ownership checks |
| Cron → agent functions | Shared `CRON_SECRET` header, compared in constant time |
| Android → ingest | Device token from a one-time pairing code (10 minutes, single use) |
