-- New reminder kinds: a morning briefing notification and workout reminders.
alter type public.reminder_kind add value if not exists 'briefing';
alter type public.reminder_kind add value if not exists 'workout';
