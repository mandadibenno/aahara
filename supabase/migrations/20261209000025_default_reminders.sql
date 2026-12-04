-- Starting reminders for new accounts: adds the morning briefing and a workout reminder, and moves the
-- grocery reminder to the evening (it lists what tomorrow's plan still needs and stays quiet otherwise).
-- Existing reminders are not changed.
create or replace function public.seed_default_reminders() returns integer
language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); n integer;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if exists (select 1 from public.reminders where user_id = uid) then return 0; end if;
  insert into public.reminders (user_id, kind, title, body, meal_slot, schedule) values
    (uid, 'briefing', 'Morning briefing', null, null, '{"times": ["07:30"]}'),
    (uid, 'meal', 'Breakfast', null, 'breakfast', '{"times": ["08:15"]}'),
    (uid, 'meal', 'Lunch', null, 'lunch', '{"times": ["13:30"]}'),
    (uid, 'meal', 'Evening snack', null, 'evening', '{"times": ["16:30"]}'),
    (uid, 'meal', 'Dinner', null, 'dinner', '{"times": ["20:30"]}'),
    (uid, 'water', 'Water', null, null, '{"times": ["10:00", "12:00", "15:00", "17:30"]}'),
    (uid, 'walk', 'Walk', null, null, '{"times": ["17:00"]}'),
    (uid, 'workout', 'Workout', null, null, '{"times": ["18:30"], "days": [1, 3, 5]}'),
    (uid, 'weigh_in', 'Weigh-in', null, null, '{"times": ["07:00"], "days": [1, 3, 5]}'),
    (uid, 'grocery', 'Grocery shopping', null, null, '{"times": ["18:00"]}'),
    (uid, 'food_log', 'Log today''s food', null, null, '{"times": ["21:00"]}'),
    (uid, 'sleep', 'Wind down for bed', 'Screens off soon: 7-8 hours of sleep keeps hunger in check tomorrow.', null, '{"times": ["22:00"]}'),
    (uid, 'meal_prep', 'Sunday batch prep', 'Grind batter, soak pulses, chop vegetables for the week.', null, '{"times": ["10:00"], "days": [0]}');
  get diagnostics n = row_count;
  return n;
end;
$$;
