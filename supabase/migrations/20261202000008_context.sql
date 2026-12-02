-- Real-world context: places and geofence visits, modes, the home hub (cameras and
-- Alexa), automation rules and their history, voice summaries and camera workouts.
-- Additive only. Location history is private to each person; nothing here is shared
-- with a partner unless stated.

alter type public.consent_kind add value if not exists 'location_tracking';
alter type public.consent_kind add value if not exists 'camera_vision';
alter type public.consent_kind add value if not exists 'voice_assistant';

-- ---------------------------------------------------------------------------
-- Places and visits
-- ---------------------------------------------------------------------------
create table public.places (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  kind text not null check (kind in ('home', 'office', 'gym', 'supermarket', 'custom')),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  radius_m integer not null default 150 check (radius_m between 75 and 2000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index places_user on public.places (user_id);
create trigger places_updated before update on public.places for each row execute function public.set_updated_at();

-- Raw transitions from the phone (kept 90 days), the evidence behind visits.
create table public.location_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  place_id uuid references public.places (id) on delete cascade,
  kind text not null check (kind in ('enter', 'exit', 'dwell', 'still_start', 'still_end')),
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  device_id uuid references public.device_links (id) on delete set null,
  accuracy_m real
);
create index location_events_user_time on public.location_events (user_id, occurred_at desc);

create table public.place_visits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  place_id uuid not null references public.places (id) on delete cascade,
  arrived_at timestamptz not null,
  departed_at timestamptz,
  source text not null default 'geofence' check (source in ('geofence', 'manual', 'camera')),
  corrected boolean not null default false,
  note text check (char_length(note) <= 140),
  created_at timestamptz not null default now(),
  check (departed_at is null or departed_at >= arrived_at)
);
create index place_visits_user_time on public.place_visits (user_id, arrived_at desc);
create unique index place_visits_one_open on public.place_visits (user_id, place_id) where departed_at is null;

-- Current mode per person (written by the automation engine) and personal switches.
create table public.user_context (
  user_id uuid primary key references auth.users (id) on delete cascade,
  mode text not null default 'none' check (mode in ('none', 'home', 'office', 'gym', 'away')),
  mode_since timestamptz,
  place_id uuid references public.places (id) on delete set null,
  still_since timestamptz,
  location_paused boolean not null default false,
  announcements_paused boolean not null default false,
  office_focus boolean not null default true,
  voice_language text not null default 'en' check (voice_language in ('en', 'hi')),
  cooldown_minutes integer not null default 45 check (cooldown_minutes between 5 and 600),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Home hub (the always-on laptop): cameras, speakers, events, recordings index
-- ---------------------------------------------------------------------------
create table public.hubs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  household_id uuid references public.households (id) on delete set null,
  name text not null default 'Home hub' check (char_length(name) <= 40),
  token_hash text unique,
  local_url text check (local_url ~ '^https://[a-z0-9.-]+(:[0-9]+)?$'),
  alexa_provider text not null default 'none' check (alexa_provider in ('none', 'alexa_media', 'voicemonkey')),
  recording_paused boolean not null default false,
  vision_paused boolean not null default false,
  announcements_paused boolean not null default false,
  record_mode text not null default 'events' check (record_mode in ('continuous', 'events', 'off')),
  retain_days integer not null default 7 check (retain_days between 1 and 30),
  record_quality text not null default 'sub' check (record_quality in ('main', 'sub')),
  quiet_start time not null default '22:00',
  quiet_end time not null default '07:00',
  status jsonb not null default '{}',
  version text,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);
create index hubs_owner on public.hubs (owner_id);

create table public.hub_pairing_codes (
  code_hash text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz
);

create table public.hub_devices (
  id uuid primary key default gen_random_uuid(),
  hub_id uuid not null references public.hubs (id) on delete cascade,
  kind text not null check (kind in ('camera', 'speaker')),
  external_id text not null check (char_length(external_id) <= 120),
  name text not null check (char_length(name) <= 60),
  room text check (char_length(room) <= 40),
  status text not null default 'pending' check (status in ('online', 'offline', 'incompatible', 'pending')),
  compatible boolean not null default false,
  compatibility_note text check (char_length(compatibility_note) <= 300),
  enabled boolean not null default false,
  approved_area boolean not null default false,
  capabilities jsonb not null default '{}',
  verified_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  unique (hub_id, kind, external_id)
);

-- Camera events carry no images: only what was detected, where and when.
create table public.home_events (
  id uuid primary key default gen_random_uuid(),
  hub_id uuid not null references public.hubs (id) on delete cascade,
  camera_id uuid references public.hub_devices (id) on delete set null,
  external_id text not null,
  label text not null check (label in ('person', 'motion', 'activity')),
  activity text check (char_length(activity) <= 40),
  zone text check (char_length(zone) <= 40),
  score real,
  started_at timestamptz not null,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  unique (hub_id, external_id)
);
create index home_events_hub_time on public.home_events (hub_id, started_at desc);

-- ---------------------------------------------------------------------------
-- Automation rules, runs and announcements
-- ---------------------------------------------------------------------------
create table public.automation_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  enabled boolean not null default true,
  trigger jsonb not null,
  conditions jsonb not null default '[]',
  actions jsonb not null,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  cooldown_minutes integer not null default 60 check (cooldown_minutes between 0 and 10080),
  last_run_at timestamptz,
  created_at timestamptz not null default now()
);
create index automation_rules_user on public.automation_rules (user_id);

create table public.automation_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  rule_id uuid references public.automation_rules (id) on delete set null,
  rule_name text not null,
  trigger_event text not null,
  outcome text not null check (outcome in ('done', 'skipped', 'failed')),
  reason text check (char_length(reason) <= 300),
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index automation_runs_user_time on public.automation_runs (user_id, created_at desc);

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  hub_id uuid not null references public.hubs (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  text text not null check (char_length(text) between 1 and 400),
  lang text not null default 'en' check (lang in ('en', 'hi')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  speaker_ids uuid[] not null default '{}',
  source text not null check (char_length(source) <= 60),
  ai_generated boolean not null default false,
  dedupe_key text not null check (char_length(dedupe_key) <= 160),
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped', 'expired')),
  reason text check (char_length(reason) <= 300),
  attempts integer not null default 0,
  expires_at timestamptz not null default now() + interval '10 minutes',
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (hub_id, dedupe_key)
);
create index announcements_hub_status on public.announcements (hub_id, status, created_at);

-- Voice account linking for the Alexa skill (one Alexa account per person).
create table public.voice_links (
  alexa_user_id text primary key check (char_length(alexa_user_id) <= 300),
  user_id uuid not null references auth.users (id) on delete cascade,
  linked_at timestamptz not null default now()
);
create table public.voice_link_codes (
  code text primary key check (code ~ '^[0-9]{6}$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null
);

-- Camera workouts counted on the device (phone/laptop camera) or by the hub.
create table public.rep_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  exercise text not null check (exercise in ('squat', 'pushup', 'curl', 'jumping_jack', 'lunge')),
  reps integer not null check (reps between 0 and 2000),
  duration_s integer not null check (duration_s between 0 and 14400),
  feedback jsonb not null default '[]',
  source text not null default 'device_camera' check (source in ('device_camera', 'home_camera')),
  started_at timestamptz not null default now()
);
create index rep_sessions_user_time on public.rep_sessions (user_id, started_at desc);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
create or replace function public.hub_member(p_hub uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.hubs h
    where h.id = p_hub and (
      h.owner_id = (select auth.uid())
      or (h.household_id is not null and exists (
        select 1 from public.household_members m where m.household_id = h.household_id and m.user_id = (select auth.uid())))
    )
  );
$$;
revoke all on function public.hub_member(uuid) from public, anon;
grant execute on function public.hub_member(uuid) to authenticated;

alter table public.places enable row level security;
alter table public.location_events enable row level security;
alter table public.place_visits enable row level security;
alter table public.user_context enable row level security;
alter table public.hubs enable row level security;
alter table public.hub_pairing_codes enable row level security;
alter table public.hub_devices enable row level security;
alter table public.home_events enable row level security;
alter table public.automation_rules enable row level security;
alter table public.automation_runs enable row level security;
alter table public.announcements enable row level security;
alter table public.voice_links enable row level security;
alter table public.voice_link_codes enable row level security;
alter table public.rep_sessions enable row level security;

-- Location: strictly private to its owner.
create policy "places: own" on public.places for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "location events: read own" on public.location_events for select to authenticated using (user_id = (select auth.uid()));
create policy "visits: read own" on public.place_visits for select to authenticated using (user_id = (select auth.uid()));
create policy "visits: add own manual" on public.place_visits for insert to authenticated
  with check (user_id = (select auth.uid()) and source = 'manual'
    and exists (select 1 from public.places p where p.id = place_id and p.user_id = (select auth.uid())));
create policy "visits: correct own" on public.place_visits for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and corrected);
create policy "visits: delete own" on public.place_visits for delete to authenticated using (user_id = (select auth.uid()));

create policy "context: read own" on public.user_context for select to authenticated using (user_id = (select auth.uid()));
create policy "context: add own" on public.user_context for insert to authenticated with check (user_id = (select auth.uid()) and mode = 'none');
-- Only personal switches are client-writable; mode is written by the server.
create policy "context: switches own" on public.user_context for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke update on public.user_context from authenticated;
grant update (location_paused, announcements_paused, office_focus, voice_language, cooldown_minutes) on public.user_context to authenticated;

-- Hub: visible to the owner and their household; members may pause or change recording settings.
create policy "hubs: members read" on public.hubs for select to authenticated using (public.hub_member(id));
create policy "hubs: members update" on public.hubs for update to authenticated using (public.hub_member(id)) with check (public.hub_member(id));
create policy "hubs: owner deletes" on public.hubs for delete to authenticated using (owner_id = (select auth.uid()));
revoke update on public.hubs from authenticated;
grant update (name, alexa_provider, recording_paused, vision_paused, announcements_paused, record_mode, retain_days, record_quality, quiet_start, quiet_end, household_id) on public.hubs to authenticated;

create policy "hub devices: members read" on public.hub_devices for select to authenticated using (public.hub_member(hub_id));
create policy "hub devices: members configure" on public.hub_devices for update to authenticated using (public.hub_member(hub_id)) with check (public.hub_member(hub_id));
revoke update on public.hub_devices from authenticated;
grant update (name, room, enabled, approved_area) on public.hub_devices to authenticated;

create policy "home events: members read" on public.home_events for select to authenticated using (public.hub_member(hub_id));

create policy "rules: own" on public.automation_rules for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "runs: read own" on public.automation_runs for select to authenticated using (user_id = (select auth.uid()));
create policy "announcements: members read" on public.announcements for select to authenticated using (public.hub_member(hub_id));

create policy "voice links: read own" on public.voice_links for select to authenticated using (user_id = (select auth.uid()));
create policy "voice links: unlink own" on public.voice_links for delete to authenticated using (user_id = (select auth.uid()));

create policy "reps: own" on public.rep_sessions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.places, public.place_visits, public.automation_rules, public.rep_sessions to authenticated;
grant select on public.location_events, public.home_events, public.automation_runs, public.announcements to authenticated;
grant select, insert on public.user_context to authenticated;
grant select, delete on public.hubs, public.voice_links to authenticated;
grant select on public.hub_devices to authenticated;
grant all on public.places, public.location_events, public.place_visits, public.user_context, public.hubs, public.hub_pairing_codes,
  public.hub_devices, public.home_events, public.automation_rules, public.automation_runs, public.announcements,
  public.voice_links, public.voice_link_codes, public.rep_sessions to service_role;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Time spent per place in a range, with open visits counted up to now.
create or replace function public.place_time(p_from timestamptz, p_to timestamptz)
returns table (place_id uuid, name text, kind text, visits bigint, minutes numeric)
language sql stable security invoker set search_path = '' as $$
  select p.id, p.name, p.kind, count(v.id),
    round(coalesce(sum(extract(epoch from (least(coalesce(v.departed_at, now()), p_to) - greatest(v.arrived_at, p_from))) / 60), 0)::numeric, 0)
  from public.places p
  join public.place_visits v on v.place_id = p.id
  where p.user_id = (select auth.uid()) and v.arrived_at < p_to and coalesce(v.departed_at, now()) > p_from
  group by p.id, p.name, p.kind
  order by 5 desc;
$$;
grant execute on function public.place_time(timestamptz, timestamptz) to authenticated;

-- Raw location evidence is kept for 90 days; finished announcements for 30.
create or replace function public.prune_context_history() returns void
language sql security definer set search_path = '' as $$
  delete from public.location_events where occurred_at < now() - interval '90 days';
  delete from public.announcements where created_at < now() - interval '30 days';
  delete from public.automation_runs where created_at < now() - interval '90 days';
  delete from public.hub_pairing_codes where expires_at < now() - interval '1 day';
  delete from public.voice_link_codes where expires_at < now();
$$;
revoke all on function public.prune_context_history() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.user_context, public.announcements, public.hub_devices, public.hubs;
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('ojas-prune-context', '17 3 * * *', 'select public.prune_context_history()');
  end if;
end $$;
