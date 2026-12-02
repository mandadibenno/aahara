-- Morning and evening Alexa updates (what we're eating, prep ahead, shared reminders).

-- Per hub (the household's shared Echo): on/off and time for each update.
alter table public.hubs
  add column brief_morning_enabled boolean not null default true,
  add column brief_morning_at time not null default '07:00',
  add column brief_evening_enabled boolean not null default true,
  add column brief_evening_at time not null default '21:30';
grant update (brief_morning_enabled, brief_morning_at, brief_evening_enabled, brief_evening_at) on public.hubs to authenticated;

-- Per reminder: may it be read out in the morning update? null = the default for its kind
-- (grocery and batch prep yes, others no). Medicines, weigh-ins, sleep and check-ups are never
-- spoken, whatever this says: the server enforces that.
alter table public.reminders add column announce boolean;

-- A morning update with the day's meals, prep and reminders needs more room than a greeting.
alter table public.announcements drop constraint if exists announcements_text_check;
alter table public.announcements add constraint announcements_text_check check (char_length(text) between 1 and 1000);
