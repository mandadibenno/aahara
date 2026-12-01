# Supabase setup

## 1. Create the project

1. Sign in at [supabase.com](https://supabase.com) and create a project. Choose the **Mumbai (ap-south-1)** region so data stays close to you.
2. Save the database password in your password manager.
3. A Pro plan is recommended once you rely on the app daily. Free projects can pause after a week of inactivity, and Edge Functions there get 150 seconds per request instead of 400 (see [limitations](limitations-and-costs.md)).

## 2. Keys

In **Project Settings → API Keys**:

| Key | Where it goes | Secret? |
|---|---|---|
| Project URL | `VITE_SUPABASE_URL` (web), the Android pairing screen | No |
| Publishable key (`sb_publishable_…`) | `VITE_SUPABASE_PUBLISHABLE_KEY` (web) | No; it can only do what Row Level Security allows |
| Secret key (`sb_secret_…`) | Nowhere you manage: Edge Functions receive it automatically as `SUPABASE_SECRET_KEYS` | **Yes.** Never put it in the web app or in Git |

## 3. Apply the database

Install the CLI (`npm i -g supabase`, or use `npx supabase`) and log in:

```bash
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push
```

This creates every table, the Row Level Security policies, the RPCs, the storage buckets and policies, the cron schedule, and loads the reference food table.

Alternatively, run the **Deploy Supabase** GitHub workflow (see [deployment](deployment.md)).

## 4. Edge Function secrets

Generate a cron secret and VAPID keys:

```bash
openssl rand -hex 32                    # CRON_SECRET
deno run scripts/gen-vapid.ts           # VAPID_KEYS (private) and VITE_VAPID_PUBLIC_KEY (public)
```

Set the function secrets (Dashboard → Edge Functions → Secrets, or with the CLI):

```bash
npx supabase secrets set \
  ANTHROPIC_API_KEY=... \
  CRON_SECRET=... \
  VAPID_KEYS='{"publicKey":{...},"privateKey":{...}}' \
  VAPID_CONTACT=mailto:you@example.com \
  APP_ORIGINS=https://<user>.github.io
```

Optional: `AI_MODEL` (default `claude-opus-5-5`), `AI_EFFORT_PLAN` (`medium`; use `low` on the free plan), `AI_EFFORT_CHAT` (`medium`), `AGENT_TASKS_PER_TICK` (`4`).

Deploy the functions:

```bash
npx supabase functions deploy --use-api
```

## 5. Let Cron call the agent

In the **SQL editor**, store two Vault secrets (the cron migration reads them at run time):

```sql
select vault.create_secret('https://<project-ref>.supabase.co', 'aahara_project_url');
select vault.create_secret('<the same value as CRON_SECRET>', 'aahara_cron_secret');
```

To check it's running:

```sql
select jobname, schedule, active from cron.job;
select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
```

## 6. Authentication

**Authentication → URL configuration:**

- Site URL: `https://<user>.github.io/<repo>/`, or your custom domain.
- Redirect URLs: add `https://<user>.github.io/<repo>/**` and `http://localhost:5173/**`.

**Authentication → Providers → Email:** keep "Confirm email" on. Set a minimum password length of 10.

**Authentication → Emails:** the default templates work. For reliable delivery, configure a custom SMTP sender (the built-in sender is rate-limited).

## 7. Realtime

The cron migration adds `meal_plans`, `medical_documents`, `agent_tasks` and `notifications` to the `supabase_realtime` publication, so screens refresh when the agent writes. RLS still applies to every realtime event.
