# AI setup: OpenAI, Google Gemini and (optionally) Claude

Ojas has one assistant and one AI layer. Each feature asks for a *task* (meal plan, food photo, report extraction, chat…), and the router (`supabase/functions/_shared/core/airouter.ts`) picks the provider and model for it. Admins can change the choice in the app, without code changes, under **Me → AI administration** (`/admin/ai`).

API keys live only in Edge Function secrets. They are never in the web app, the Android app, Git, logs or API responses. The admin page only shows whether each key is set.

## Secrets to set (ojas-staging)

Dashboard → **ojas-staging** → Edge Functions → Secrets, or the CLI. The values in angle brackets are placeholders: replace them with your own, and don't paste keys into chat.

| Secret | Value | Required |
|---|---|---|
| `OPENAI_API_KEY` | A key from platform.openai.com → API keys (a project key for Ojas staging, with a monthly limit set in the OpenAI dashboard) | For OpenAI |
| `OPENAI_MODEL` | `gpt-6-luna` | Optional (that's the default) |
| `GEMINI_API_KEY` | A key from aistudio.google.com/apikey | For Gemini |
| `GEMINI_MODEL` | `gemini-3.8-flash` (a comma-separated list is tried in order on the free tier) | Optional (that's the default) |
| `GEMINI_FAST_MODEL` | `gemini-3.5-flash-lite` | Optional |
| `ANTHROPIC_API_KEY` | From console.anthropic.com | Optional third provider |

```bash
npx -y supabase@3.4.0 secrets set OPENAI_API_KEY=<your OpenAI key> OPENAI_MODEL=gpt-6-luna --remote=matqqfivsgqjekdlfkjh
npx -y supabase@3.4.0 secrets set GEMINI_API_KEY=<your Gemini key> GEMINI_MODEL=gemini-3.8-flash --remote=matqqfivsgqjekdlfkjh
```

Check them by name only: `npx -y supabase@3.4.0 secrets list --remote=matqqfivsgqjekdlfkjh` lists names and digests, never values. Then use **AI administration → Providers → Test connections**. From a terminal, the same test (and the benchmark) can be run with the staging `CRON_SECRET` instead of an admin sign-in. `<cron secret>` is a placeholder; read it from wherever you keep it, never paste it into chat:

```bash
curl -s -X POST https://matqqfivsgqjekdlfkjh.supabase.co/functions/v1/ai-admin -H "Content-Type: application/json" -H "x-cron-secret: <cron secret>" -d '{"action":"test"}'
```

For OpenAI the result also says whether the model is listed for your key (`model_listed`). Use `{"action":"benchmark"}` to run the synthetic benchmark.

`AI_PROVIDER` is no longer used: the router decides. `AI_MODEL` and `AI_BACKUP_MODEL` still set Claude's models if you add its key.

### Make yourself an admin

The SQL editor of **ojas-staging**. Replace the placeholder with the email you sign in with:

```sql
insert into public.app_admins (user_id)
select id from auth.users where email = '<your sign-in email>';
```

## Health data and each provider's terms

Features that send health information (the assistant, meal plans, summaries, records search, report extraction) only go to a provider an admin has **approved for health data** (Providers tab). Nothing is approved at the start. Until you approve one, those features say plainly that no approved AI service is set up. Food descriptions, nutrition labels, kitchen photos and grocery swaps carry no health data, so they work with any enabled provider.

| Provider | What their terms say (checked 4 Dec 2026) | Approve for health data? |
|---|---|---|
| OpenAI API | Not used for training by default. Kept up to 30 days for abuse monitoring unless Zero Data Retention is approved. Protected health information needs OpenAI's signed Business Associate and Healthcare Addendum. Ojas sends `store: false` and a hashed user id (`safety_identifier`) only. | Your decision, once you've reviewed the terms. For real patients, get ZDR or the healthcare addendum first. |
| Gemini, free tier | Google may use content to improve its products, and human reviewers may read it. | **Never.** The database refuses it (`ai_providers_free_tier`). Synthetic test data and non-sensitive features only. |
| Gemini, paid tier | Not used to improve products. | After you enable billing, set the tier to Paid and review Google's terms. |
| Anthropic API | Not used for training by default under commercial terms. | Your decision, after review. |

**Test data only.** The Routing tab has a switch for environments that hold only made-up data. With it on, any enabled provider may receive any feature. Never turn it on where real people's data is, including your own week of testing.

Fallback never moves health data to a provider that isn't approved. Report extraction is marked *critical*: it never falls back to a model the benchmark hasn't shown scores at least 85% on it. If nothing suitable is available, the person gets a clear message instead of a weaker answer.

## How routing works

For each request, in order:

1. The feature is on, the provider is enabled, and its key is set.
2. The provider accepts the input: text, image or PDF for OpenAI and Claude, plus audio for Gemini.
3. Privacy, as above.
4. The provider isn't paused. Three outages within two minutes pause it for a minute (per function instance).
5. Order: the admin's pinned provider, then the latest benchmark (score, then cost, then speed) if "Route by benchmark" is on, then the built-in preference. Built in, GPT-6 Luna handles language, chat, tools and structured text; Gemini handles photos, documents and audio.

Fallback only happens when a provider is unavailable: an outage, a time-out, a rate limit or a bad key. A refusal never moves to another provider. A malformed answer is retried once on the same provider. In chat, the switch happens only before any text or action, so nothing is said or done twice. Every attempt is recorded in `ai_usage` with provider, model, latency, first-token time, tokens (including reasoning), cost and any fallback.

## Speed and cost controls

- **Effort per request.** Short or simple messages ("hi", "log 2 glasses of water") use no or low reasoning. Planning and explanation questions use medium. Admins can set effort per feature.
- **Small context.** The assistant gets the profile, targets and today. Kitchen, journal, readings and plans are fetched by tools only when needed, never the whole history.
- **Caching.** Prompt caching is on (stable system prompts first; OpenAI `prompt_cache_key`). Repeatable, non-personal answers are reused: the same food description for 7 days, the same label photo for 30 days.
- **Streaming,** with a 12 s start limit and a 30 s silence limit in chat. Calls are cancelled when the person taps Stop or leaves. There's one controlled retry on 5xx errors.
- **One provider per request.** Both are never called for the same request; the benchmark is the only exception.
- **Budgets.** Each person has a monthly limit (default $15, Settings). There's also an overall monthly budget, with inbox alerts to admins at 50, 80 and 100% (raised by `agent-tick`). At 100% AI pauses if "Pause AI at 100%" is on; rule-based answers and logging keep working.
- **Prices** are a dated table, editable under Budgets. Gemini 3.8 Flash doubles on 1 Jan 2027; that row is already there. Free-tier calls cost $0 but are also priced at paid rates (`list_cost_usd`), so projections are realistic.

## The assistant's actions

The model never touches the database. It asks for one of these tools (`_shared/aitools.ts`). The code validates the arguments, acts only on the signed-in person's data, records the action once per message (an idempotency key in `ai_actions`) and, where possible, offers **Undo** in the chat for 7 days.

| Tool | Does | Confirmation |
|---|---|---|
| `get_kitchen`, `get_recent_health`, `get_meal_plan` | Read only | None |
| `log_water`, `log_weight`, `log_workout` | Logs | None; Undo |
| `log_food` | Estimates, then logs | Shows the calculated estimate first and logs only after "yes"; Undo |
| `log_vital` | Logs a reading and grades it with the fixed rules in `core/vitals.ts` | None; urgent readings show an alert; Undo |
| `add_to_grocery_list`, `mark_at_home` | Kitchen | None |
| `create_reminder` | One-off or daily reminder; never medicines | None; Undo |
| `create_meal_plan` | Makes and saves a plan (up to a week), waits for it, then reports what's missing from the list | Asks before replacing an existing plan |
| `remember` | Long-term memory | Visible and deletable in Settings; Undo |

Numbers (nutrition, grocery quantities, reading assessments) come from code, not the model. After every answer, `core/aisafety.ts` adds a note if the text drifts into changing medicines or doses, or into diagnosis.

## Benchmark

**AI administration → Benchmark → Run** sends 11 tests on made-up data to each enabled provider:

- report extraction from text and from a generated PDF
- a vegetarian, peanut-free 1,800 kcal plan
- mixed Telugu-English grocery speech
- the calories in "2 idli with sambar"
- a daily summary that may not invent numbers
- Telugu and Hindi answers
- one- and two-step tool calls
- a short voice-style answer

Each test has a fixed grader (`core/aibench.ts`). Results go to `ai_benchmark_results`, show per test and per feature, and reorder providers when "Route by benchmark" is on.

Real food-photo recognition can't be scored honestly without labelled photos of real meals, so it isn't. Judge it from real use instead.

## A week of personal testing

Use Ojas normally. The Usage tab then shows real requests, cost per model, per feature and per person, latency and failures. **Per person** turns each person's cost per active day into a monthly figure at paid prices. **Commercial projection** scales the typical person to any number of customers. Both use real usage only.

## Troubleshooting

- *"needs an AI service approved for health data"*: no enabled provider with its key set is approved. See Providers.
- *"No AI service is set up on the server yet"*: no keys are set.
- *"Ojas has reached its AI budget for this month"*: raise the budget in Budgets, or turn off the pause.
- `GEMINI_SIMULATE=down|slow` still makes the Gemini client fail without calling Google. Use it only on local copies (`supabase/functions/_dev/serve-one.ts`).
