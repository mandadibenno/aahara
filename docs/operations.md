# Operations and maintenance

## Health checks

```sql
-- Is cron firing?
select status, return_message, start_time from cron.job_run_details order by start_time desc limit 10;

-- Agent tasks in the last day
select kind, status, count(*) from agent_tasks where created_at > now() - interval '1 day' group by 1, 2 order by 1, 2;

-- Failures with reasons
select kind, last_error, attempts, created_at from agent_tasks where status in ('failed', 'dead') order by created_at desc limit 20;
select level, message, data, created_at from agent_logs where level in ('warn', 'error') order by created_at desc limit 20;

-- AI spend this month per person
select user_id, round(sum(cost_usd), 2) as usd, count(*) as calls from ai_usage
where created_at >= date_trunc('month', now()) group by 1;

-- Last wearable sync per person
select user_id, last_sync_at, records_last_sync, duplicates_skipped, last_error from wearable_sync_status;
```

Function logs: Supabase Dashboard → Edge Functions → *function* → Logs.

## Common problems

| Symptom | Check |
|---|---|
| No plan in the morning | `cron.job_run_details` for errors. Vault secrets `aahara_project_url` and `aahara_cron_secret` match `CRON_SECRET`. The person has AI consent, a finished profile, and budget left |
| Plan task fails with a time-out | Free plan's 150 s limit: set `AI_EFFORT_PLAN=low`, or move to Pro |
| "AI budget used up" | Raise it in Settings → Agent & AI, or wait for the 1st |
| No push notifications | `VAPID_KEYS` set; the public key in `VITE_VAPID_PUBLIC_KEY` comes from the same pair; the browser allowed notifications; iPhone needs Home Screen install |
| Sign-up email links fail | Auth → URL configuration includes the deployed URL; custom SMTP configured |
| Watch data stale | Open Aahara Sync; check its permissions and background access; check `wearable_sync_status.last_error` |

## Changing the database

1. Add a new file in `supabase/migrations/` (never edit applied ones).
2. `npm run test:db`: the RLS tests run all migrations in PGlite.
3. Run **Deploy Supabase** (or `npx supabase db push`).

Changing reference foods: edit `supabase/functions/_shared/core/foods-data.ts`, then `npm run gen:seed`. CI fails if the migration is out of date.

## Backups

Pro projects have daily backups (Point-in-Time Recovery is an add-on). Each person can also export their data from Settings.

## Rotating secrets

| Secret | How |
|---|---|
| `ANTHROPIC_API_KEY` | Create a new key, `supabase secrets set`, delete the old one in the Console |
| `CRON_SECRET` | Set the new function secret, then update the Vault secret `aahara_cron_secret` |
| VAPID keys | Generate new ones, set both; browsers re-subscribe the next time notifications are turned on |
| Device tokens | Unlink in Settings → Devices and pair again |
| Supabase secret key | Rotate in the dashboard; functions pick it up automatically |

## Updating dependencies

Dependabot opens PRs weekly (npm) and monthly (Actions, Gradle). CI must pass before merging. Edge Functions pin exact versions in `supabase/functions/deno.json`; Deno refuses packages published in the last 24 hours by default, which helps against supply-chain attacks.
