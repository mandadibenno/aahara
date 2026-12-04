-- Phase 7: fitness.
--
-- fitness_profiles  what you train for, how often, with what, and what to avoid (joints, jumping)
-- workout_plans     one week's plan per person, built by fixed rules in core/fitness.ts (no AI)
-- workout_logs      what you actually did: sets, effort (RPE 1-10) and any pain
--
-- All three are private to their owner. Each logged workout is mirrored into exercise_sessions
-- (external_id 'workout-<id>', self-reported) so activity totals, the assistant and partner
-- sharing under "activity" see it like any other session; deleting the log removes the mirror.

create table public.fitness_profiles (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  goal text not null default 'general' check (goal in ('general', 'strength', 'endurance', 'weight_loss', 'mobility')),
  experience text not null default 'beginner' check (experience in ('beginner', 'intermediate', 'advanced')),
  days_per_week smallint not null default 3 check (days_per_week between 1 and 6),
  session_min smallint not null default 30 check (session_min between 10 and 120),
  equipment text[] not null default '{}' check (equipment <@ array['dumbbells', 'bands', 'pullup_bar', 'gym']::text[]),
  restrictions text[] not null default '{}' check (restrictions <@ array['knee', 'lower_back', 'shoulder', 'wrist', 'ankle', 'neck', 'hip', 'no_jumping', 'no_floor']::text[]),
  notes text check (char_length(notes) <= 500),
  updated_at timestamptz not null default now()
);
create trigger fitness_profiles_updated before update on public.fitness_profiles for each row execute function public.set_updated_at();

create table public.workout_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  week_start date not null check (extract(isodow from week_start) = 1),
  plan jsonb not null check (jsonb_typeof(plan) = 'object' and pg_column_size(plan) < 65536),
  created_at timestamptz not null default now(),
  unique (user_id, week_start)
);

create table public.workout_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  performed_on date not null,
  plan_id uuid references public.workout_plans (id) on delete set null,
  day_key text check (char_length(day_key) <= 40),
  kind text not null default 'strength' check (kind in ('strength', 'cardio', 'mobility', 'other')),
  title text not null check (char_length(title) between 1 and 120),
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array' and pg_column_size(items) < 65536),
  duration_min smallint not null check (duration_min between 1 and 600),
  rpe smallint check (rpe between 1 and 10),
  pain boolean not null default false,
  pain_area text check (pain_area in ('knee', 'lower_back', 'shoulder', 'wrist', 'ankle', 'neck', 'hip', 'other')),
  notes text check (char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  constraint workout_logs_pain_area check (pain or pain_area is null)
);
create index workout_logs_user_date on public.workout_logs (user_id, performed_on desc);

-- Mirror each workout into exercise_sessions. Runs as definer because people can't edit
-- session rows directly; it only ever touches the log owner's own mirror row.
create or replace function public.workout_logs_mirror() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.workout_logs;
  start_at timestamptz;
begin
  if tg_op = 'DELETE' then
    delete from public.exercise_sessions where user_id = old.user_id and external_id = 'workout-' || old.id;
    return old;
  end if;
  r := new;
  -- No clock time is recorded for a workout; place it at 18:00 India time on its date.
  start_at := (r.performed_on::timestamp + time '18:00') at time zone 'Asia/Kolkata';
  insert into public.exercise_sessions (user_id, external_id, exercise_type, title, start_at, end_at, session_date, duration_min, provenance, source_app)
  values (r.user_id, 'workout-' || r.id,
          case r.kind when 'strength' then 'strength_training' when 'cardio' then 'cardio' when 'mobility' then 'stretching' else 'other' end,
          r.title, start_at, start_at + make_interval(mins => r.duration_min), r.performed_on, r.duration_min, 'self_reported', 'ojas')
  on conflict (user_id, external_id) do update set
    exercise_type = excluded.exercise_type, title = excluded.title, start_at = excluded.start_at, end_at = excluded.end_at,
    session_date = excluded.session_date, duration_min = excluded.duration_min;
  return new;
end $$;
revoke execute on function public.workout_logs_mirror() from public, anon, authenticated;
create trigger workout_logs_mirror after insert or update or delete on public.workout_logs for each row execute function public.workout_logs_mirror();

-- A log's owner can't change.
create or replace function public.workout_logs_keep_owner() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.user_id := old.user_id;
  return new;
end $$;
create trigger workout_logs_keep_owner before update on public.workout_logs for each row execute function public.workout_logs_keep_owner();

alter table public.fitness_profiles enable row level security;
alter table public.workout_plans enable row level security;
alter table public.workout_logs enable row level security;

create policy "fitness profile: own" on public.fitness_profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "workout plans: own" on public.workout_plans for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "workout logs: own" on public.workout_logs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- A log may only point at its owner's own plan.
create policy "workout logs: own plan only (add)" on public.workout_logs as restrictive for insert to authenticated
  with check (plan_id is null or exists (select 1 from public.workout_plans p where p.id = plan_id and p.user_id = (select auth.uid())));
create policy "workout logs: own plan only (edit)" on public.workout_logs as restrictive for update to authenticated
  using (true)
  with check (plan_id is null or exists (select 1 from public.workout_plans p where p.id = plan_id and p.user_id = (select auth.uid())));

grant select, insert, update, delete on public.fitness_profiles, public.workout_plans, public.workout_logs to authenticated;
grant all on public.fitness_profiles, public.workout_plans, public.workout_logs to service_role;
