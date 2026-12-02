-- Home vision: on-demand "look now" descriptions (one snapshot described by Gemini; only text is kept), household face
-- recognition (opt-in per person, on the hub only) and home-camera workouts. Additive only.
-- No images are ever stored here: only text descriptions, names of consenting members and counts.

alter type public.consent_kind add value if not exists 'face_recognition';

alter table public.hubs add column if not exists face_recognition boolean not null default false;
-- Scene descriptions send one snapshot to Google Gemini per request: off until the household turns it on.
alter table public.hubs add column if not exists scene_ai boolean not null default false;
grant update (face_recognition, scene_ai) on public.hubs to authenticated;

-- Which consenting household member the hub recognised (null = someone, or not enrolled).
alter table public.home_events add column if not exists person_user_id uuid references auth.users (id) on delete set null;

-- Requests the hub picks up: look now, start/stop a home-camera workout. Results are text/JSON only.
create table public.vision_requests (
  id uuid primary key default gen_random_uuid(),
  hub_id uuid not null references public.hubs (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('look', 'coach')),
  camera text check (char_length(camera) <= 120),
  params jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'stopped')),
  result jsonb not null default '{}',
  error text check (char_length(error) <= 300),
  stop_requested boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index vision_requests_hub_status on public.vision_requests (hub_id, status, created_at);

alter table public.vision_requests enable row level security;
-- People see their own requests; the hub writes through the service role.
create policy "vision: read own" on public.vision_requests for select to authenticated using (user_id = (select auth.uid()));
create policy "vision: stop own" on public.vision_requests for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke update on public.vision_requests from authenticated;
grant select on public.vision_requests to authenticated;
grant update (stop_requested) on public.vision_requests to authenticated;
grant all on public.vision_requests to service_role;

create or replace function public.prune_vision_requests() returns void
language sql security definer set search_path = '' as $$
  delete from public.vision_requests where created_at < now() - interval '7 days';
$$;
revoke all on function public.prune_vision_requests() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.vision_requests;
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('ojas-prune-vision', '27 3 * * *', 'select public.prune_vision_requests()');
  end if;
end $$;
