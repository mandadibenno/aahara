# Ojas: vitality, in rhythm

Ojas (OH-jus; in Ayurveda, the essence of vitality) is a proactive AI health, nutrition and weight-management companion for a couple who cook together. Live at https://app.pramodbenno.in. It plans tomorrow's meals for both of you while you sleep, sizes each portion to each person's own targets, explains your lab reports in plain language, logs food from a photo or your voice, syncs Galaxy Watch, Pixel Watch and Fitbit data, and sends context-aware reminders.

It is built for Indian, and especially Telangana and South Indian, home cooking, and it never pretends an estimate is a fact: every number shows where it came from.

## What it does

New in the redesign: a time-aware Today screen led by the Ojas companion, a Wellness space (daily habits, a garden that only grows, guided breathing, a food quiz built from IFCT data, badges, all optional), and a Together space for couple challenges and encouragement. See [docs/design-system.md](docs/design-system.md).


| Area | What you get |
|---|---|
| **Medical reports** | Upload PDFs or photos. You get a plain-language summary, findings ranked by severity, extracted lab values for you to confirm, trends against earlier reports, food implications, and questions for your doctor. Deterministic safety checks flag dangerous values even if the AI misses them. |
| **Two private profiles** | Separate accounts. An optional household link with per-category, consent-based sharing (weight, food, activity, sleep, heart, reports, summaries). Nothing is shared by default. |
| **Wearables** | An Android companion reads Health Connect, so Samsung Health, Galaxy Watch, Pixel Watch and Fitbit all work. Steps, distance, calories, heart rate, resting HR, HRV, SpO₂, sleep and stages, workouts, weight, body fat and VO₂ max. Duplicates written by several apps are removed. Unavailable metrics are listed with the reason. |
| **Meal plans** | AI chooses practical Indian dishes; the code computes nutrition from the IFCT 2017 food table and scales each person's portions to their targets. One menu, two portion sizes, and a "Cook for two" view. |
| **Agent** | Every evening at your chosen time it reviews the day, writes a summary, and prepares tomorrow's plan. Weekly reports arrive on Sunday. It runs even when nobody has the app open (Supabase Cron). |
| **Food logging** | Photo, voice (Indian English), text, search or saved meals. AI estimates always go through a review step first. |
| **Weight management** | Smoothed trend, adaptive energy expenditure (learns from your real intake and weight), plateau detection, roadmap with realistic dates, and calorie floors that are never crossed. |
| **Reminders** | Meals (with the planned dish), water (only when behind), walks (only when steps are low), medicines (always on time), weigh-ins, sleep, check-ups, groceries, batch prep. Web Push plus an in-app inbox. |
| **Assistant** | Streaming chat that knows your profile, reports and plans, and remembers preferences you can review, edit or delete. |
| **Privacy** | Row Level Security on every table, private storage, granular consents, an audit log, full export and full deletion. |

## Architecture

```mermaid
flowchart LR
  subgraph Phone["Phones and browsers"]
    PWA["React PWA<br/>GitHub Pages"]
    AND["Ojas Sync<br/>Android companion"]
    HC["Health Connect<br/>Samsung Health · Fitbit · Pixel Watch"]
  end
  subgraph SB["Supabase"]
    AUTH["Auth"]
    DB[("Postgres + RLS")]
    ST[("Private Storage")]
    EF["Edge Functions (Deno)"]
    CRON["Supabase Cron<br/>every 5 min"]
  end
  CLAUDE["Claude API<br/>(server-side only)"]
  HC --> AND -- "device token" --> EF
  PWA -- "user JWT" --> AUTH & DB & ST & EF
  CRON --> EF
  EF --> DB & ST
  EF --> CLAUDE
  EF -- "Web Push" --> PWA
```

- `web/`: React 19 + TypeScript + Vite PWA, deployed to GitHub Pages.
- `supabase/migrations/`: schema, Row Level Security, RPCs, storage, cron, food table.
- `supabase/functions/`: 10 Edge Functions. `_shared/core/` holds the pure health logic shared with the web app.
- `android/`: Kotlin + Jetpack Compose companion for Health Connect.
- `tests/db/`: Row Level Security tests running the real migrations in PGlite.
- `docs/`: setup, operations and design documentation.

## Quick start

1. [Supabase setup](docs/supabase-setup.md): project, migrations, secrets, cron.
2. [AI setup](docs/ai-setup.md): Claude API key and budgets.
3. [Deployment](docs/deployment.md): GitHub repository, Pages, CI/CD.
4. [Android companion](docs/android.md): build, install, pair.

Local development:

```bash
npm ci
cp web/.env.example web/.env.local   # add your Supabase URL and publishable key
npm run dev                          # http://localhost:5173
npm test                             # shared logic, database/RLS and web tests
```

## Documentation

- [UX research and design rationale](docs/ux-research.md)
- [Architecture](docs/architecture.md)
- [Privacy, security and medical safety](docs/privacy-and-safety.md)
- [Limitations, permissions and costs](docs/limitations-and-costs.md)
- [Operations and maintenance](docs/operations.md)

## Medical disclaimer

Ojas provides general nutrition and wellness guidance. It does not diagnose conditions, and it never starts, stops or changes prescribed medicines. Always follow your doctor's advice.
