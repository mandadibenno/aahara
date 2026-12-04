# Staging (ojas-staging)

| | |
|---|---|
| Project | `ojas-staging`, ref `matqqfivsgqjekdlfkjh`, Mumbai (ap-south-1), organisation Benno |
| URL | https://matqqfivsgqjekdlfkjh.supabase.co |
| Database | All migrations applied (63 tables, RLS on every table, 154 reference foods, 2 private buckets, 4 cron jobs) |
| Functions | account, agent-tick, agent-worker, ai-admin, alexa, analyze-report, assistant, connect, connect-callback, context, device-link, estimate-food, food-lookup, generate-plan, kitchen, records-search, targets, wearable-ingest |
| Web app | `npm run dev:staging -w web` → http://localhost:5175 (reads `web/.env.staging.local`, which is not committed) |

Production (`aahara`, `wknasvbjrsjtaqfonytn`) and DayOrbit are separate projects and are not touched by anything here. The Supabase CLI in this folder is linked to **staging**; production commands must name `--remote=wknasvbjrsjtaqfonytn` explicitly.

## Deploying to staging

```bash
npx -y supabase@3.4.0 db push --remote=matqqfivsgqjekdlfkjh --yes
npx -y supabase@3.4.0 functions deploy account agent-tick agent-worker ai-admin alexa analyze-report assistant connect connect-callback context device-link estimate-food food-lookup generate-plan kitchen records-search targets wearable-ingest --remote=matqqfivsgqjekdlfkjh --use-api --yes
```

## Secrets you set yourself

Dashboard → ojas-staging → Edge Functions → Secrets. Never commit these or paste them into chat.

| Name | Needed for | Value |
|---|---|---|
| `OPENAI_API_KEY`, `OPENAI_MODEL` | OpenAI GPT-6 Luna | Key from platform.openai.com; model `gpt-6-luna` ([ai-setup.md](ai-setup.md)) |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Google Gemini | Key from aistudio.google.com/apikey; model `gemini-3.8-flash`. On the free tier it only receives non-health features |
| `ANTHROPIC_API_KEY` | Optional: Claude | From console.anthropic.com |
| `CRON_SECRET` | Background agent, reminders | A new random value for staging: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `VAPID_KEYS` | Push notifications | Run `node_modules/deno/deno.exe run scripts/gen-vapid.ts`; paste the private JSON here |
| `VAPID_CONTACT` | Push notifications | `mailto:` followed by your email |
| `APP_ORIGINS` | Browser access | `http://localhost:5175` (any localhost port is always allowed) |
| `TOKEN_ENC_KEY` | WHOOP and Oura connections | 32 random bytes, base64: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Keep it; changing it means everyone reconnects |
| `WHOOP_CLIENT_ID`, `WHOOP_CLIENT_SECRET` | Optional: WHOOP | From your app at developer.whoop.com ([connectors.md](connectors.md)) |
| `OURA_CLIENT_ID`, `OURA_CLIENT_SECRET` | Optional: Oura | From your application at cloud.ouraring.com ([connectors.md](connectors.md)) |
| `ALEXA_SKILL_ID` | Optional | Only if you create a separate staging Alexa skill |
| `AI_EFFORT_PLAN` | Optional | `low` on the free plan (150-second function limit) |

`SUPABASE_URL` and the secret keys are provided to functions automatically.

Then, in the SQL editor of **ojas-staging**, store two Vault secrets so the cron job can call the agent:

```sql
select vault.create_secret('https://matqqfivsgqjekdlfkjh.supabase.co', 'aahara_project_url');
select vault.create_secret('<the same value as CRON_SECRET>', 'aahara_cron_secret');
```

**Status (4 Dec 2026):** `CRON_SECRET` and both Vault secrets are set on ojas-staging, and `aahara-agent-tick` returns 200 every minute. If you ever rotate `CRON_SECRET`, update `aahara_cron_secret` with `vault.update_secret` to the same value, or the agent stops running.

Check the agent (read-only):

```bash
npx -y supabase@3.4.0 db query --read-only --remote=matqqfivsgqjekdlfkjh "select status_code, left(content::text,200), created from net._http_response order by created desc limit 3"
```

## Staging website (Cloudflare Pages)

The staging site is a static build hosted on Cloudflare Pages, so it works with your PC switched off.

| | |
|---|---|
| Pages project | `ojas-staging` → https://ojas-staging.pages.dev |
| Custom address | https://app.pramodbenno.in (CNAME at Hostinger → `ojas-staging.pages.dev`). During the testing period this address shows **staging**; to give it back to production, point the CNAME at `mandadibenno.github.io` again. |
| Build | `cd web` then `npm run build:staging` (reads `web/.env.staging.local`; adds `_redirects` and security headers, and `noindex` so search engines skip it) |
| Deploy | `npx -y wrangler@4 pages deploy dist --project-name ojas-staging --branch main` from `web` |

`APP_ORIGINS` on ojas-staging lists both addresses. The production Supabase project (aahara) is unchanged; its website build on GitHub Pages stays deployed at mandadibenno.github.io but is not reachable at app.pramodbenno.in while the CNAME points to Cloudflare.

In ojas-staging → Authentication → URL configuration: Site URL `https://app.pramodbenno.in`; redirect URLs `https://app.pramodbenno.in/**`, `https://ojas-staging.pages.dev/**` and `http://localhost:5175/**`.

## Notifications

`VAPID_KEYS` and `VAPID_CONTACT` are set on ojas-staging (generated 4 Dec 2026; the public key is in `web/.env.staging.local`). If you ever regenerate them, every device must turn notifications off and on again. **Reminders → Send test notification** checks a device. On iPhone, notifications need iOS 16.4+ and Ojas added to the Home Screen (Share → Add to Home Screen), opened from there.

## Backups

See [backups.md](backups.md).

## Web app settings

- In `web/.env.staging.local`, set `VITE_VAPID_PUBLIC_KEY` to the public key printed by `gen-vapid.ts`.
- Dashboard → Authentication → URL configuration: Site URL `http://localhost:5175`, and add `http://localhost:5175/**` to the redirect URLs.
