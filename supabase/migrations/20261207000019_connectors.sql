-- Phase 8: integrations.
--
-- connections        one row per person per directly connected service (WHOOP, Oura): status, last sync,
--                    and the incremental-sync cursor. Readable by the owner; written only by the server.
-- connection_tokens  the service's OAuth tokens, encrypted with AES-GCM by the Edge Functions (TOKEN_ENC_KEY
--                    never reaches the database). No policies: only the service role can read or write.
-- oauth_states       short-lived, single-use sign-in states (stored as hashes) with the PKCE verifier.
-- sync_runs          history of every sync from every source, so you can see what came in and what didn't.
--
-- wearable_daily gains a source column so two sources writing the same metric for a day follow a fixed
-- priority (core/connectors.ts) instead of last-write-wins. Nothing existing is removed or rewritten.

create table public.connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('whoop', 'oura')),
  status text not null default 'active' check (status in ('active', 'needs_reauth', 'error')),
  external_user_id text check (char_length(external_user_id) <= 200),
  scopes text[] not null default '{}',
  connected_at timestamptz not null default now(),
  last_sync_at timestamptz,
  last_success_at timestamptz,
  sync_started_at timestamptz,
  cursor jsonb not null default '{}' check (jsonb_typeof(cursor) = 'object'),
  last_error text check (char_length(last_error) <= 300),
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);
-- One service account feeds one Ojas account, so one person's data can't land in someone else's records.
create unique index connections_external on public.connections (provider, external_user_id) where external_user_id is not null;
create index connections_due on public.connections (last_sync_at nulls first) where status = 'active';
create trigger connections_updated before update on public.connections for each row execute function public.set_updated_at();

create table public.connection_tokens (
  connection_id uuid primary key references public.connections (id) on delete cascade,
  access_token text not null,
  refresh_token text,
  expires_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.oauth_states (
  state_hash text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('whoop', 'oura')),
  code_verifier text not null,
  return_to text not null check (char_length(return_to) <= 300),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source text not null check (source in ('health_connect', 'whoop', 'oura', 'healthkit')),
  trigger text not null check (trigger in ('device', 'connect', 'manual', 'scheduled')),
  status text not null check (status in ('ok', 'partial', 'error')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  window_start timestamptz,
  window_end timestamptz,
  records_in integer not null default 0 check (records_in >= 0),
  stored integer not null default 0 check (stored >= 0),
  duplicates integer not null default 0 check (duplicates >= 0),
  lower_priority integer not null default 0 check (lower_priority >= 0),
  dropped integer not null default 0 check (dropped >= 0),
  error text check (char_length(error) <= 300)
);
create index sync_runs_user_time on public.sync_runs (user_id, started_at desc);

alter table public.wearable_daily add column source text not null default 'health_connect'
  check (source in ('health_connect', 'whoop', 'oura', 'healthkit'));

-- Device readings are upserted by (user, source, id). A plain unique index is needed for that (PostgREST
-- can't target a partial one); typed readings have no external_id and never collide because nulls differ.
create unique index vitals_external_all on public.vitals (user_id, source, external_id);
drop index public.vitals_external;

-- New daily metrics from WHOOP and Oura follow the same sharing scopes as the rest.
create or replace function public.metric_scope(p_metric text) returns public.share_scope
language sql immutable set search_path = '' as $$
  select case
    when p_metric in ('resting_hr', 'hr_avg', 'hr_min', 'hr_max', 'hrv_rmssd_ms', 'spo2_avg', 'respiratory_rate', 'vo2max', 'recovery_score', 'readiness_score') then 'heart'::public.share_scope
    when p_metric in ('sleep_minutes', 'sleep_score') then 'sleep'::public.share_scope
    else 'activity'::public.share_scope
  end;
$$;

-- Sync locks. A refresh token is single-use at both services, so two syncs of one connection must never
-- overlap; a lock older than 10 minutes is treated as abandoned.
create or replace function public.claim_connection_sync(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.connections set sync_started_at = now()
   where id = p_id and status in ('active', 'error')
     and (sync_started_at is null or sync_started_at < now() - interval '10 minutes');
  return found;
end $$;

create or replace function public.claim_due_connections(p_limit integer) returns setof public.connections
language sql security definer set search_path = '' as $$
  with due as (
    select id from public.connections
     where status in ('active', 'error')
       and (sync_started_at is null or sync_started_at < now() - interval '10 minutes')
       and (last_sync_at is null or last_sync_at < now() - case when status = 'error' then interval '12 hours' else interval '3 hours' end)
     order by last_sync_at nulls first
     limit greatest(1, least(p_limit, 10))
     for update skip locked
  )
  update public.connections c set sync_started_at = now() from due where c.id = due.id returning c.*;
$$;
revoke execute on function public.claim_connection_sync(uuid) from public, anon, authenticated;
revoke execute on function public.claim_due_connections(integer) from public, anon, authenticated;
grant execute on function public.claim_connection_sync(uuid), public.claim_due_connections(integer) to service_role;

alter table public.connections enable row level security;
alter table public.connection_tokens enable row level security;
alter table public.oauth_states enable row level security;
alter table public.sync_runs enable row level security;

create policy "connections: read own" on public.connections for select to authenticated using (user_id = (select auth.uid()));
create policy "sync runs: read own" on public.sync_runs for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.connections, public.connection_tokens, public.oauth_states, public.sync_runs from anon, authenticated;
grant select on public.connections, public.sync_runs to authenticated;
grant all on public.connections, public.connection_tokens, public.oauth_states, public.sync_runs to service_role;

-- Housekeeping: expired sign-in states and sync history older than 180 days.
do $do$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule(
      'ojas-connections-cleanup',
      '27 3 * * *',
      $job$
      delete from public.oauth_states where expires_at < now() - interval '1 hour';
      delete from public.sync_runs where started_at < now() - interval '180 days';
      $job$
    );
  end if;
end;
$do$;
