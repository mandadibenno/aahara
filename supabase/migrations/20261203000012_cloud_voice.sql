-- Alexa without the laptop: Ojas's server sends announcements to Voice Monkey directly.
-- The hub row stays as the household's "home" settings (quiet hours, Echo list, daily updates).
alter table public.hubs drop constraint if exists hubs_alexa_provider_check;
alter table public.hubs add constraint hubs_alexa_provider_check
  check (alexa_provider in ('none', 'alexa_media', 'voicemonkey', 'voicemonkey_cloud'));
