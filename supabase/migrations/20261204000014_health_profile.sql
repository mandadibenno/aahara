-- Phase 3: a fuller health profile from onboarding.
--
-- Each field is used, not just stored:
--   language        AI replies (assistant, summaries) in English, Hindi or Telugu
--   life_stage      pregnancy and breastfeeding pause any calorie deficit (core/energy.ts)
--   health_focus    what Today and the AI prioritise
--   sleep_quality, stress_level, smoking, alcohol, work_pattern
--                   context for meal plans and the assistant; Today's wind-down nudge
-- Profiles stay readable only by their owner ("profiles: read own"), so none of this is visible to
-- household members.

alter table public.profiles
  add column language text not null default 'en' check (language in ('en', 'hi', 'te')),
  add column life_stage text not null default 'none' check (life_stage in ('none', 'pregnant', 'breastfeeding')),
  add column health_focus text[] not null default '{}'
    check (health_focus <@ array['weight', 'blood_sugar', 'heart', 'energy', 'sleep', 'fitness', 'digestion', 'stress']::text[]
           and cardinality(health_focus) <= 8),
  add column sleep_quality text check (sleep_quality in ('good', 'fair', 'poor')),
  add column stress_level text check (stress_level in ('low', 'medium', 'high')),
  add column smoking text check (smoking in ('never', 'former', 'current')),
  add column alcohol text check (alcohol in ('none', 'occasional', 'weekly', 'daily')),
  add column work_pattern text check (work_pattern in ('day', 'shift', 'home', 'student', 'retired', 'other')),
  -- When the person last reviewed the health profile (onboarding or the Health profile screen).
  add column health_profile_at timestamptz;

comment on column public.profiles.life_stage is 'Pregnant or breastfeeding: no calorie deficit is planned; targets are for a doctor or dietitian to set.';

-- Weight-loss goals are not set while pregnant or breastfeeding (the app also pauses the deficit).
create or replace function public.no_loss_goal_in_pregnancy() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.active and new.goal_type = 'lose'
     and exists (select 1 from public.profiles p where p.id = new.user_id and p.life_stage <> 'none') then
    raise exception 'Weight-loss goals are paused during pregnancy and breastfeeding' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger goals_no_loss_in_pregnancy before insert or update on public.goals
  for each row execute function public.no_loss_goal_in_pregnancy();
