-- AI platform: several providers (OpenAI, Google Gemini, Anthropic Claude) behind one router.
--
-- app_admins         who may open the admin AI section (added by hand in the SQL editor)
-- ai_settings        one row: monthly budgets, alert thresholds, hard stop, data mode, benchmark-driven routing
-- ai_providers       per provider: on/off, models, billing tier, and whether it may receive health data
-- ai_routes          per AI task: preferred provider (or automatic), fallbacks, effort
-- ai_prices          per model, dated: USD per million tokens, editable because prices change
-- ai_usage           (extended) provider, latency, first-token time, reasoning tokens, status, fallbacks
-- ai_alerts          spending alerts, one per period, scope and threshold
-- ai_actions         every app action the assistant took, idempotent, with what's needed to undo it
-- ai_benchmark_*     benchmark runs on synthetic data, per case, provider and model
-- ai_response_cache  short-lived cache for repeatable, non-personal results
--
-- Admin tables are readable and editable only by admins; the Edge Functions use the service role.
-- Nothing existing is removed.

create table public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);

create or replace function public.is_app_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_admins where user_id = (select auth.uid()));
$$;
grant execute on function public.is_app_admin() to authenticated;

create table public.ai_settings (
  id smallint primary key default 1 check (id = 1),
  monthly_budget_usd numeric(10, 2) not null default 50 check (monthly_budget_usd >= 0),
  default_user_budget_usd numeric(10, 2) not null default 15 check (default_user_budget_usd >= 0),
  alert_thresholds smallint[] not null default '{50,80,100}' check (alert_thresholds <@ array[25, 50, 75, 80, 90, 100]::smallint[]),
  -- At 100% of the monthly budget: stop AI calls (true) or only alert (false).
  hard_stop boolean not null default true,
  -- 'real': sensitive tasks go only to providers approved for health data. 'synthetic': this environment
  -- holds test data only, so any enabled provider may be used. Never set 'synthetic' where real people's data is.
  data_mode text not null default 'real' check (data_mode in ('real', 'synthetic')),
  -- Order providers per task by the latest benchmark when no provider is pinned.
  auto_route boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);
insert into public.ai_settings (id) values (1);

create table public.ai_providers (
  provider text primary key check (provider in ('openai', 'gemini', 'anthropic')),
  enabled boolean not null default true,
  -- null: the server setting (OPENAI_MODEL, GEMINI_MODEL, AI_MODEL) or the built-in default.
  model text check (char_length(model) between 3 and 80),
  fast_model text check (char_length(fast_model) between 3 and 80),
  billing_tier text not null default 'paid' check (billing_tier in ('free', 'paid')),
  -- Approved for real health data: only after the provider's data terms are confirmed (for example zero data
  -- retention or a signed healthcare addendum). A free tier that may use content to improve products never is.
  allow_health_data boolean not null default false,
  notes text check (char_length(notes) <= 500),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  constraint ai_providers_free_tier check (not (billing_tier = 'free' and allow_health_data))
);
insert into public.ai_providers (provider, billing_tier, notes) values
  ('openai', 'paid', 'Text and image input. Not approved for health data until zero data retention or the healthcare addendum is confirmed.'),
  ('gemini', 'free', 'Free tier: Google may use content to improve its products, so synthetic or non-sensitive data only.'),
  ('anthropic', 'paid', 'Optional; used only when ANTHROPIC_API_KEY is set.');

create table public.ai_routes (
  task text primary key check (task ~ '^[a-z_]{2,40}$'),
  -- null: automatic (benchmark, then the built-in preference)
  primary_provider text check (primary_provider in ('openai', 'gemini', 'anthropic')),
  fallback_providers text[] not null default '{}' check (fallback_providers <@ array['openai', 'gemini', 'anthropic']::text[]),
  allow_fallback boolean not null default true,
  effort text check (effort in ('none', 'low', 'medium', 'high')),
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);
insert into public.ai_routes (task) values
  ('assistant'), ('daily_plan'), ('daily_summary'), ('weekly_report'), ('context_summary'), ('records_search'),
  ('analyze_document'), ('food_photo'), ('food_text'), ('food_label'), ('pantry_photo'), ('pantry_voice'), ('grocery_alternatives');

create table public.ai_prices (
  model text not null check (char_length(model) between 3 and 80),
  provider text not null check (provider in ('openai', 'gemini', 'anthropic')),
  effective_from date not null default '2026-01-01',
  input_per_m numeric(10, 4) not null check (input_per_m >= 0),
  cached_input_per_m numeric(10, 4) not null default 0 check (cached_input_per_m >= 0),
  cache_write_per_m numeric(10, 4) not null default 0 check (cache_write_per_m >= 0),
  output_per_m numeric(10, 4) not null check (output_per_m >= 0),
  source text check (char_length(source) <= 300),
  updated_at timestamptz not null default now(),
  primary key (model, effective_from)
);
-- Paid-tier list prices from the providers' pricing pages (checked 2026-12-04). Gemini 3.8 Flash and
-- 3.6 Flash double on 2027-01-01. Reasoning ("thinking") tokens are billed as output everywhere.
insert into public.ai_prices (model, provider, effective_from, input_per_m, cached_input_per_m, cache_write_per_m, output_per_m, source) values
  ('gpt-6-luna', 'openai', '2026-01-01', 0.10, 0.01, 0.125, 0.50, 'developers.openai.com/api/docs/models/gpt-6-luna'),
  ('gemini-3.8-flash', 'gemini', '2026-01-01', 0.75, 0.075, 0, 3.75, 'ai.google.dev/gemini-api/docs/pricing'),
  ('gemini-3.8-flash', 'gemini', '2027-01-01', 1.50, 0.15, 0, 7.50, 'ai.google.dev/gemini-api/docs/pricing'),
  ('gemini-3.6-flash', 'gemini', '2026-01-01', 0.75, 0.075, 0, 3.75, 'ai.google.dev/gemini-api/docs/pricing'),
  ('gemini-3.6-flash', 'gemini', '2027-01-01', 1.50, 0.15, 0, 7.50, 'ai.google.dev/gemini-api/docs/pricing'),
  ('gemini-3.5-flash-lite', 'gemini', '2026-01-01', 0.30, 0.03, 0, 2.50, 'ai.google.dev/gemini-api/docs/pricing'),
  ('gemini-3.1-flash-lite', 'gemini', '2026-01-01', 0.25, 0.025, 0, 1.50, 'ai.google.dev/gemini-api/docs/pricing'),
  ('gemini-3-flash-preview', 'gemini', '2026-01-01', 0.50, 0.05, 0, 3.00, 'ai.google.dev/gemini-api/docs/pricing'),
  ('gemini-4-hydrogen', 'gemini', '2026-01-01', 1.50, 0.075, 0, 7.50, 'ai.google.dev/gemini-api/docs/pricing'),
  ('claude-opus-5-5', 'anthropic', '2026-01-01', 4, 0.2, 5, 20, 'existing app price table'),
  ('claude-sonnet-5-5', 'anthropic', '2026-01-01', 2, 0.1, 2.5, 10, 'existing app price table'),
  ('claude-haiku-5-5', 'anthropic', '2026-01-01', 0.1, 0.01, 0.125, 0.5, 'existing app price table');

-- Usage gets everything the dashboard needs. Old rows keep their defaults.
alter table public.ai_usage
  add column provider text check (provider in ('openai', 'gemini', 'anthropic')),
  add column status text not null default 'ok' check (status in ('ok', 'error', 'refused', 'cached')),
  add column attempt smallint not null default 1 check (attempt between 1 and 9),
  add column fallback_from text check (fallback_from in ('openai', 'gemini', 'anthropic')),
  add column latency_ms integer check (latency_ms >= 0),
  add column first_token_ms integer check (first_token_ms >= 0),
  add column reasoning_tokens integer not null default 0 check (reasoning_tokens >= 0),
  add column image_count smallint not null default 0 check (image_count >= 0),
  add column document_count smallint not null default 0 check (document_count >= 0),
  -- What the call would cost at paid list prices (free-tier calls cost nothing but still count for projections).
  add column list_cost_usd numeric(10, 5) not null default 0,
  add column error_code text check (char_length(error_code) <= 40),
  add column request_id uuid;
create index ai_usage_time on public.ai_usage (created_at);

create table public.ai_alerts (
  id uuid primary key default gen_random_uuid(),
  period date not null,
  scope text not null check (scope in ('global', 'user')),
  user_id uuid references auth.users (id) on delete cascade,
  threshold smallint not null,
  spent_usd numeric(10, 2) not null,
  budget_usd numeric(10, 2) not null,
  created_at timestamptz not null default now()
);
create unique index ai_alerts_once on public.ai_alerts (period, scope, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid), threshold);

create table public.ai_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  conversation_id uuid references public.ai_conversations (id) on delete set null,
  tool text not null check (tool ~ '^[a-z_]{2,40}$'),
  args jsonb not null default '{}',
  status text not null check (status in ('done', 'failed', 'undone')),
  summary text not null check (char_length(summary) <= 300),
  result jsonb not null default '{}',
  -- What to delete to undo it: [{ "table": ..., "id": ... }]. Empty = can't be undone here.
  undo jsonb not null default '[]',
  idempotency_key text not null unique check (char_length(idempotency_key) <= 100),
  created_at timestamptz not null default now(),
  undone_at timestamptz
);
create index ai_actions_user_time on public.ai_actions (user_id, created_at desc);

create table public.ai_benchmark_runs (
  id uuid primary key default gen_random_uuid(),
  started_by uuid references auth.users (id) on delete set null,
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  note text check (char_length(note) <= 300)
);

create table public.ai_benchmark_results (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.ai_benchmark_runs (id) on delete cascade,
  case_id text not null check (char_length(case_id) <= 60),
  task text not null check (char_length(task) <= 40),
  provider text not null check (provider in ('openai', 'gemini', 'anthropic')),
  model text not null,
  ok boolean not null,
  score numeric(4, 3) not null check (score between 0 and 1),
  latency_ms integer,
  first_token_ms integer,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  reasoning_tokens integer not null default 0,
  cost_usd numeric(10, 6) not null default 0,
  error text check (char_length(error) <= 300),
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index ai_benchmark_results_run on public.ai_benchmark_results (run_id);
create index ai_benchmark_results_task on public.ai_benchmark_results (task, provider, created_at desc);

create table public.ai_response_cache (
  key text primary key check (char_length(key) <= 100),
  task text not null,
  model text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

-- Shared updated_at triggers.
create trigger ai_settings_updated before update on public.ai_settings for each row execute function public.set_updated_at();
create trigger ai_providers_updated before update on public.ai_providers for each row execute function public.set_updated_at();
create trigger ai_routes_updated before update on public.ai_routes for each row execute function public.set_updated_at();
create trigger ai_prices_updated before update on public.ai_prices for each row execute function public.set_updated_at();

alter table public.app_admins enable row level security;
alter table public.ai_settings enable row level security;
alter table public.ai_providers enable row level security;
alter table public.ai_routes enable row level security;
alter table public.ai_prices enable row level security;
alter table public.ai_alerts enable row level security;
alter table public.ai_actions enable row level security;
alter table public.ai_benchmark_runs enable row level security;
alter table public.ai_benchmark_results enable row level security;
alter table public.ai_response_cache enable row level security;

create policy "admins: read" on public.app_admins for select to authenticated using (public.is_app_admin());
create policy "ai settings: admins" on public.ai_settings for all to authenticated using (public.is_app_admin()) with check (public.is_app_admin());
create policy "ai providers: admins" on public.ai_providers for all to authenticated using (public.is_app_admin()) with check (public.is_app_admin());
create policy "ai routes: admins" on public.ai_routes for all to authenticated using (public.is_app_admin()) with check (public.is_app_admin());
create policy "ai prices: admins" on public.ai_prices for all to authenticated using (public.is_app_admin()) with check (public.is_app_admin());
create policy "ai alerts: admins" on public.ai_alerts for select to authenticated using (public.is_app_admin());
create policy "ai benchmark runs: admins" on public.ai_benchmark_runs for select to authenticated using (public.is_app_admin());
create policy "ai benchmark results: admins" on public.ai_benchmark_results for select to authenticated using (public.is_app_admin());
create policy "ai actions: read own" on public.ai_actions for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.app_admins, public.ai_settings, public.ai_providers, public.ai_routes, public.ai_prices, public.ai_alerts,
  public.ai_actions, public.ai_benchmark_runs, public.ai_benchmark_results, public.ai_response_cache from anon, authenticated;
grant select on public.app_admins, public.ai_alerts, public.ai_actions, public.ai_benchmark_runs, public.ai_benchmark_results to authenticated;
grant select, update on public.ai_settings, public.ai_providers, public.ai_routes to authenticated;
grant select, insert, update, delete on public.ai_prices to authenticated;
-- Which columns an admin may change.
revoke update on public.ai_settings, public.ai_providers, public.ai_routes from authenticated;
grant update (monthly_budget_usd, default_user_budget_usd, alert_thresholds, hard_stop, data_mode, auto_route, updated_by) on public.ai_settings to authenticated;
grant update (enabled, model, fast_model, billing_tier, allow_health_data, notes, updated_by) on public.ai_providers to authenticated;
grant update (primary_provider, fallback_providers, allow_fallback, effort, enabled, updated_by) on public.ai_routes to authenticated;
grant all on public.app_admins, public.ai_settings, public.ai_providers, public.ai_routes, public.ai_prices, public.ai_alerts,
  public.ai_actions, public.ai_benchmark_runs, public.ai_benchmark_results, public.ai_response_cache to service_role;

-- Everyone's AI spend this month (budget checks; service role only).
create or replace function public.ai_spend_global_month() returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(cost_usd), 0) from public.ai_usage where created_at >= date_trunc('month', now());
$$;
revoke execute on function public.ai_spend_global_month() from public, anon, authenticated;

-- Spending alerts: records each threshold once per month and tells every admin. Called every minute by
-- agent-tick; cheap (one indexed sum per scope). Returns how many new alerts were raised.
create or replace function public.ai_check_spend_alerts() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  s public.ai_settings;
  spent numeric;
  t smallint;
  raised integer := 0;
  period date := date_trunc('month', now())::date;
  u record;
begin
  select * into s from public.ai_settings where id = 1;
  if s is null then return 0; end if;
  spent := public.ai_spend_global_month();
  if s.monthly_budget_usd > 0 then
    foreach t in array s.alert_thresholds loop
      if spent >= s.monthly_budget_usd * t / 100.0 then
        insert into public.ai_alerts (period, scope, threshold, spent_usd, budget_usd)
        values (period, 'global', t, spent, s.monthly_budget_usd) on conflict do nothing;
        if found then
          raised := raised + 1;
          insert into public.notifications (user_id, kind, title, body, url, status)
          select a.user_id, 'ai_spend', format('AI spending at %s%% of the monthly budget', t),
                 format('$%s of $%s used this month.', round(spent, 2), s.monthly_budget_usd), '/admin/ai', 'inbox'
          from public.app_admins a;
        end if;
      end if;
    end loop;
  end if;
  -- People at their own monthly limit (recorded once; the budget check already stops their AI calls).
  for u in
    select au.user_id, sum(au.cost_usd) as spent, coalesce(us.ai_monthly_budget_usd, s.default_user_budget_usd) as budget
    from public.ai_usage au left join public.user_settings us on us.user_id = au.user_id
    where au.created_at >= date_trunc('month', now()) and au.user_id is not null
    group by au.user_id, us.ai_monthly_budget_usd
    having sum(au.cost_usd) >= coalesce(us.ai_monthly_budget_usd, s.default_user_budget_usd) and coalesce(us.ai_monthly_budget_usd, s.default_user_budget_usd) > 0
  loop
    insert into public.ai_alerts (period, scope, user_id, threshold, spent_usd, budget_usd)
    values (period, 'user', u.user_id, 100, u.spent, u.budget) on conflict do nothing;
    if found then raised := raised + 1; end if;
  end loop;
  return raised;
end $$;
revoke execute on function public.ai_check_spend_alerts() from public, anon, authenticated;

-- The admin dashboard's numbers, computed in the database. Admins only.
create or replace function public.admin_ai_stats(p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  out jsonb;
begin
  if not public.is_app_admin() then raise exception 'admins only' using errcode = '42501'; end if;
  with u as (
    select * from public.ai_usage where created_at >= p_from and created_at < p_to
  ),
  totals as (
    select count(*) as requests,
      count(*) filter (where status = 'ok') as ok,
      count(*) filter (where status = 'error') as failed,
      count(*) filter (where status = 'refused') as refused,
      count(*) filter (where status = 'cached') as cached,
      count(*) filter (where fallback_from is not null) as fallbacks,
      coalesce(sum(cost_usd), 0) as cost, coalesce(sum(list_cost_usd), 0) as list_cost,
      coalesce(sum(input_tokens), 0) as input_tokens, coalesce(sum(output_tokens), 0) as output_tokens,
      coalesce(sum(reasoning_tokens), 0) as reasoning_tokens, coalesce(sum(cache_read_tokens), 0) as cached_tokens,
      round(avg(latency_ms) filter (where status = 'ok')) as avg_latency_ms,
      round(avg(first_token_ms) filter (where status = 'ok' and first_token_ms is not null)) as avg_first_token_ms,
      count(distinct user_id) as users
    from u
  )
  select jsonb_build_object(
    'totals', (select to_jsonb(totals) from totals),
    'by_model', coalesce((select jsonb_agg(x order by x.cost desc) from (
      select coalesce(provider, case when model like 'gemini%' then 'gemini' when model like 'claude%' then 'anthropic' else 'openai' end) as provider,
        model, count(*) as requests, count(*) filter (where status = 'error') as failed,
        sum(cost_usd) as cost, sum(list_cost_usd) as list_cost, sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens,
        sum(reasoning_tokens) as reasoning_tokens, sum(image_count) as images, sum(document_count) as documents,
        round(avg(latency_ms) filter (where status = 'ok')) as avg_latency_ms,
        round(avg(first_token_ms) filter (where status = 'ok' and first_token_ms is not null)) as avg_first_token_ms
      from u group by 1, 2) x), '[]'),
    'by_task', coalesce((select jsonb_agg(x order by x.cost desc) from (
      select task, count(*) as requests, count(*) filter (where status = 'error') as failed,
        count(*) filter (where fallback_from is not null) as fallbacks, sum(cost_usd) as cost, sum(list_cost_usd) as list_cost,
        round(avg(latency_ms) filter (where status = 'ok')) as avg_latency_ms,
        string_agg(distinct provider, ', ') as providers
      from u group by task) x), '[]'),
    'by_day', coalesce((select jsonb_agg(x order by x.day) from (
      select (created_at at time zone 'Asia/Kolkata')::date as day, count(*) as requests, sum(cost_usd) as cost, sum(list_cost_usd) as list_cost,
        count(distinct user_id) as users
      from u group by 1) x), '[]'),
    'by_user', coalesce((select jsonb_agg(x order by x.list_cost desc) from (
      select u.user_id, coalesce(nullif(p.display_name, ''), 'Unnamed') as name, count(*) as requests, sum(u.cost_usd) as cost,
        sum(u.list_cost_usd) as list_cost, count(distinct (u.created_at at time zone 'Asia/Kolkata')::date) as active_days
      from u left join public.profiles p on p.id = u.user_id where u.user_id is not null
      group by u.user_id, p.display_name order by sum(u.list_cost_usd) desc limit 50) x), '[]'),
    'month_to_date', (select jsonb_build_object('cost', coalesce(sum(cost_usd), 0), 'list_cost', coalesce(sum(list_cost_usd), 0))
                      from public.ai_usage where created_at >= date_trunc('month', now()))
  ) into out;
  return out;
end $$;
revoke execute on function public.admin_ai_stats(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_ai_stats(timestamptz, timestamptz) to authenticated;

-- Housekeeping: expired cache entries.
do $do$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('ojas-ai-cache-cleanup', '37 3 * * *', $job$ delete from public.ai_response_cache where expires_at < now(); $job$);
  end if;
end;
$do$;
