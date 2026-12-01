-- Background agent schedule (Supabase Cron = pg_cron + pg_net).
--
-- Every 5 minutes Postgres calls the agent-tick Edge Function, which queues
-- due work, dispatches reminders and hands AI tasks to agent-worker. Runs
-- even when nobody has the app open.
--
-- Before this works, store two secrets in Vault (SQL editor, once):
--   select vault.create_secret('https://<project-ref>.supabase.co', 'aahara_project_url');
--   select vault.create_secret('<the same value as the CRON_SECRET function secret>', 'aahara_cron_secret');
-- See docs/supabase-setup.md.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Realtime: the app refreshes plans, report analyses and task status as they change.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.meal_plans, public.medical_documents, public.agent_tasks, public.notifications;
  end if;
end;
$$;

select cron.schedule(
  'aahara-agent-tick',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'aahara_project_url') || '/functions/v1/agent-tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'aahara_cron_secret')
    ),
    body := jsonb_build_object('source', 'pg_cron', 'at', now()),
    timeout_milliseconds := 25000
  );
  $$
);

-- Housekeeping: pg_net and pg_cron never trim their own history tables.
select cron.schedule(
  'aahara-cleanup',
  '17 3 * * *',
  $$
  delete from net._http_response where created < now() - interval '2 days';
  delete from cron.job_run_details where end_time < now() - interval '7 days';
  delete from public.agent_logs where created_at < now() - interval '90 days';
  delete from public.device_pairing_codes where expires_at < now() - interval '1 day';
  delete from public.household_invites where expires_at < now() - interval '7 days' and accepted_at is null;
  delete from public.notifications where created_at < now() - interval '120 days';
  update public.agent_tasks set status = 'dead', finished_at = now(), last_error = 'expired'
    where status = 'queued' and created_at < now() - interval '2 days';
  $$
);
