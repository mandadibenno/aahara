-- Phase 4: unified daily logs.
--
-- vitals           blood pressure, glucose, heart rate, SpO2 and temperature, in one canonical unit each
--                  (mmHg, mg/dL, bpm, %, °C); the app converts mmol/L and °F on entry.
-- journal_entries  symptoms, mood, digestion, cycle and free notes.
--
-- Every row says where it came from (provenance + source), so a reading typed by you is never confused
-- with one from a device. You can add, edit and delete your own entries; device readings can be deleted
-- but not edited. Vitals can be shared with a partner under the existing "heart" scope; the journal
-- (symptoms, mood, digestion, cycle, notes) is never shared.

create table public.vitals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('bp', 'glucose', 'heart_rate', 'spo2', 'temperature')),
  measured_at timestamptz not null,
  value numeric(6, 1) not null,
  value2 numeric(6, 1),
  context text check (context in ('fasting', 'before_meal', 'after_meal', 'random', 'bedtime', 'resting', 'after_exercise')),
  note text check (char_length(note) <= 300),
  provenance public.provenance not null default 'self_reported' check (provenance in ('self_reported', 'wearable')),
  source text not null default 'app' check (char_length(source) <= 60),
  external_id text check (char_length(external_id) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Plausible ranges for a living adult; anything outside is a typing or device error. (coalesce: a CHECK
  -- that evaluates to null would otherwise pass.)
  constraint vitals_plausible check (coalesce(case kind
    when 'bp' then value2 is not null and value between 60 and 280 and value2 between 30 and 180 and value > value2
    when 'glucose' then value between 20 and 700 and value2 is null
    when 'heart_rate' then value between 25 and 250 and value2 is null
    when 'spo2' then value between 50 and 100 and value2 is null
    when 'temperature' then value between 34 and 43 and value2 is null
  end, false)),
  constraint vitals_context check (context is null or case kind
    when 'glucose' then context in ('fasting', 'before_meal', 'after_meal', 'random', 'bedtime')
    when 'heart_rate' then context in ('resting', 'after_exercise')
    else false
  end)
);
create index vitals_user_time on public.vitals (user_id, measured_at desc);
create index vitals_user_kind_time on public.vitals (user_id, kind, measured_at desc);
-- Re-syncing a device reading updates it instead of adding a duplicate.
create unique index vitals_external on public.vitals (user_id, source, external_id) where external_id is not null;
create trigger vitals_updated before update on public.vitals for each row execute function public.set_updated_at();

create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('symptom', 'mood', 'digestion', 'cycle', 'note')),
  logged_at timestamptz not null,
  -- symptom
  name text check (char_length(name) <= 80),
  severity smallint check (severity between 1 and 3),           -- mild, moderate, severe
  -- mood
  mood smallint check (mood between 1 and 5),
  stress smallint check (stress between 1 and 5),
  energy smallint check (energy between 1 and 5),
  -- digestion
  stool smallint check (stool between 1 and 7),                 -- Bristol stool scale
  -- cycle
  flow text check (flow in ('none', 'spotting', 'light', 'medium', 'heavy')),
  -- symptom details, digestion complaints, mood words
  tags text[] not null default '{}' check (cardinality(tags) <= 12),
  note text check (char_length(note) <= 1000),
  provenance public.provenance not null default 'self_reported' check (provenance = 'self_reported'),
  source text not null default 'app' check (char_length(source) <= 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint journal_shape check (coalesce(case kind
    when 'symptom' then name is not null and severity is not null
    when 'mood' then mood is not null
    when 'digestion' then stool is not null or cardinality(tags) > 0
    when 'cycle' then flow is not null
    when 'note' then note is not null and char_length(trim(note)) > 0
  end, false))
);
create index journal_user_time on public.journal_entries (user_id, logged_at desc);
create index journal_user_kind_time on public.journal_entries (user_id, kind, logged_at desc);
create trigger journal_updated before update on public.journal_entries for each row execute function public.set_updated_at();

alter table public.vitals enable row level security;
alter table public.journal_entries enable row level security;

create policy "vitals: read own or shared" on public.vitals for select to authenticated using (public.has_share(user_id, 'heart'));
create policy "vitals: add own" on public.vitals for insert to authenticated
  with check (user_id = (select auth.uid()) and provenance = 'self_reported' and source = 'app' and external_id is null);
create policy "vitals: edit own typed" on public.vitals for update to authenticated
  using (user_id = (select auth.uid()) and provenance = 'self_reported')
  with check (user_id = (select auth.uid()) and provenance = 'self_reported' and source = 'app' and external_id is null);
create policy "vitals: delete own" on public.vitals for delete to authenticated using (user_id = (select auth.uid()));

create policy "journal: read own" on public.journal_entries for select to authenticated using (user_id = (select auth.uid()));
create policy "journal: add own" on public.journal_entries for insert to authenticated with check (user_id = (select auth.uid()) and source = 'app');
create policy "journal: edit own" on public.journal_entries for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and source = 'app');
create policy "journal: delete own" on public.journal_entries for delete to authenticated using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.vitals, public.journal_entries to authenticated;
grant all on public.vitals, public.journal_entries to service_role;
