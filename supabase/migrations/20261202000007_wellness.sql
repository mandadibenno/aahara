-- Wellness activities: daily habit check-ins, breathing sessions, badges,
-- couple challenges and partner encouragements. Additive only: no existing
-- table, row or policy is changed apart from one new settings column.

alter table public.user_settings add column if not exists gamification boolean not null default true;

-- A habit done on a day (daily challenge, hydration goal, quiz played, ...).
create table public.habit_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  checkin_date date not null,
  habit text not null check (habit ~ '^[a-z][a-z0-9_]{1,39}$'),
  created_at timestamptz not null default now(),
  unique (user_id, checkin_date, habit)
);
create index habit_checkins_user_date on public.habit_checkins (user_id, checkin_date desc);

create table public.mindful_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null default 'breathing' check (kind in ('breathing', 'stretch', 'gratitude')),
  seconds integer not null check (seconds between 10 and 3600),
  completed_at timestamptz not null default now()
);
create index mindful_sessions_user_time on public.mindful_sessions (user_id, completed_at desc);

-- Badges are decided by the app from the person's own data; this records when each was first earned.
create table public.achievements (
  user_id uuid not null references auth.users (id) on delete cascade,
  badge text not null check (badge ~ '^[a-z][a-z0-9_]{1,39}$'),
  earned_at timestamptz not null default now(),
  primary key (user_id, badge)
);

create table public.couple_challenges (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  kind text not null check (kind in ('walk_together', 'cook_together', 'hydration', 'screen_free_dinner', 'custom')),
  title text not null check (char_length(title) between 2 and 80),
  target integer not null check (target between 1 and 60),
  starts_on date not null,
  ends_on date not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on and ends_on - starts_on <= 31)
);
create index couple_challenges_household on public.couple_challenges (household_id, ends_on desc);

create table public.couple_challenge_entries (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.couple_challenges (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  entry_date date not null,
  note text check (char_length(note) <= 140),
  created_at timestamptz not null default now(),
  unique (challenge_id, user_id, entry_date)
);

create table public.encouragements (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user uuid not null references auth.users (id) on delete cascade,
  emoji text check (char_length(emoji) <= 8),
  message text not null check (char_length(message) between 1 and 140),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  check (from_user <> to_user)
);
create index encouragements_to_time on public.encouragements (to_user, created_at desc);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
create or replace function public.in_household(p_household uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.household_members m where m.household_id = p_household and m.user_id = (select auth.uid()));
$$;
revoke all on function public.in_household(uuid) from public, anon;
grant execute on function public.in_household(uuid) to authenticated;

alter table public.habit_checkins enable row level security;
alter table public.mindful_sessions enable row level security;
alter table public.achievements enable row level security;
alter table public.couple_challenges enable row level security;
alter table public.couple_challenge_entries enable row level security;
alter table public.encouragements enable row level security;

-- Habits and badges are visible to a partner only with the "summary" share.
create policy "habits: read own or shared" on public.habit_checkins for select to authenticated using (public.has_share(user_id, 'summary'));
create policy "habits: add own" on public.habit_checkins for insert to authenticated with check (user_id = (select auth.uid()));
create policy "habits: delete own" on public.habit_checkins for delete to authenticated using (user_id = (select auth.uid()));

create policy "mindful: read own" on public.mindful_sessions for select to authenticated using (user_id = (select auth.uid()));
create policy "mindful: add own" on public.mindful_sessions for insert to authenticated with check (user_id = (select auth.uid()));
create policy "mindful: delete own" on public.mindful_sessions for delete to authenticated using (user_id = (select auth.uid()));

create policy "badges: read own or shared" on public.achievements for select to authenticated using (public.has_share(user_id, 'summary'));
create policy "badges: add own" on public.achievements for insert to authenticated with check (user_id = (select auth.uid()));

create policy "couple: members read" on public.couple_challenges for select to authenticated using (public.in_household(household_id));
create policy "couple: members create" on public.couple_challenges for insert to authenticated
  with check (public.in_household(household_id) and created_by = (select auth.uid()));
create policy "couple: members delete" on public.couple_challenges for delete to authenticated using (public.in_household(household_id));

create policy "couple entries: members read" on public.couple_challenge_entries for select to authenticated
  using (exists (select 1 from public.couple_challenges c where c.id = challenge_id and public.in_household(c.household_id)));
create policy "couple entries: add own" on public.couple_challenge_entries for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.couple_challenges c where c.id = challenge_id and public.in_household(c.household_id)
      and entry_date between c.starts_on and c.ends_on));
create policy "couple entries: delete own" on public.couple_challenge_entries for delete to authenticated using (user_id = (select auth.uid()));

create policy "cheers: sender or recipient read" on public.encouragements for select to authenticated
  using (from_user = (select auth.uid()) or to_user = (select auth.uid()));
create policy "cheers: send to partner" on public.encouragements for insert to authenticated
  with check (from_user = (select auth.uid()) and public.in_household(household_id) and public.same_household(from_user, to_user));
create policy "cheers: recipient marks read" on public.encouragements for update to authenticated
  using (to_user = (select auth.uid())) with check (to_user = (select auth.uid()));
create policy "cheers: sender deletes" on public.encouragements for delete to authenticated using (from_user = (select auth.uid()));

grant select, insert, update, delete on public.habit_checkins, public.mindful_sessions, public.achievements,
  public.couple_challenges, public.couple_challenge_entries, public.encouragements to authenticated;
grant all on public.habit_checkins, public.mindful_sessions, public.achievements,
  public.couple_challenges, public.couple_challenge_entries, public.encouragements to service_role;

-- Live updates for partner cheers and shared challenges (Supabase only).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.encouragements, public.couple_challenge_entries;
  end if;
end $$;
