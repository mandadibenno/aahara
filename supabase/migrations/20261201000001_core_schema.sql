-- Aahara core schema.
-- Every personal row references auth.users with ON DELETE CASCADE, so deleting
-- an account deletes all of that person's health data.

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.sex as enum ('female', 'male', 'unspecified');
create type public.activity_level as enum ('sedentary', 'light', 'moderate', 'active', 'very_active');
create type public.diet_type as enum ('vegan', 'veg', 'egg', 'nonveg');
create type public.goal_type as enum ('lose', 'maintain', 'gain');
-- Where a number came from. Shown in the UI so estimates are never mistaken for clinical facts.
create type public.provenance as enum (
  'clinical',            -- from a lab report and confirmed by the user
  'clinical_extracted',  -- read from a report by AI, not yet confirmed
  'wearable',            -- device / Health Connect estimate
  'self_reported',       -- typed by the user
  'ai_estimate',         -- AI estimate (e.g. food photo)
  'ai_generated',        -- AI recommendation
  'calculated'           -- computed by the app from other data
);
create type public.share_scope as enum ('summary', 'weight', 'nutrition', 'meal_plan', 'activity', 'sleep', 'heart', 'reports');
create type public.meal_slot as enum ('early', 'breakfast', 'mid_morning', 'lunch', 'evening', 'dinner', 'bedtime');
create type public.severity as enum ('info', 'watch', 'see_doctor', 'urgent');
create type public.task_status as enum ('queued', 'running', 'succeeded', 'failed', 'dead', 'cancelled');
create type public.reminder_kind as enum ('meal', 'water', 'walk', 'medication', 'sleep', 'weigh_in', 'checkup', 'grocery', 'meal_prep', 'food_log', 'custom');
create type public.consent_kind as enum ('terms', 'health_data', 'ai_processing', 'wearable_sync', 'partner_sharing', 'notifications');

create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 80),
  sex public.sex,
  date_of_birth date check (date_of_birth > '1900-01-01'),
  height_cm numeric(5, 1) check (height_cm between 90 and 250),
  timezone text not null default 'Asia/Kolkata' check (char_length(timezone) <= 64),
  activity_level public.activity_level not null default 'light',
  diet_type public.diet_type,
  likes text[] not null default '{}',
  dislikes text[] not null default '{}',
  allergies text[] not null default '{}',
  cuisine_notes text check (char_length(cuisine_notes) <= 500),
  budget_notes text check (char_length(budget_notes) <= 300),
  cooking_notes text check (char_length(cooking_notes) <= 500),
  wake_time time not null default '06:30',
  sleep_time time not null default '22:30',
  work_start time,
  work_end time,
  lunch_at_work boolean not null default true,
  steps_target integer not null default 8000 check (steps_target between 1000 and 40000),
  scale_bmr integer check (scale_bmr between 800 and 4000),
  scale_body_water_kg numeric(4, 1) check (scale_body_water_kg between 10 and 80),
  onboarded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated before update on public.profiles for each row execute function public.set_updated_at();

create table public.user_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  auto_plan boolean not null default true,
  plan_prep_time time not null default '21:00',
  daily_summary boolean not null default true,
  weekly_report boolean not null default true,
  quiet_start time default '22:30',
  quiet_end time default '06:30',
  ai_monthly_budget_usd numeric(8, 2) not null default 15 check (ai_monthly_budget_usd between 0 and 500),
  updated_at timestamptz not null default now()
);
create trigger user_settings_updated before update on public.user_settings for each row execute function public.set_updated_at();

-- Consent history is append-only: the latest row per kind is the current state.
create table public.consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind public.consent_kind not null,
  granted boolean not null,
  policy_version text not null default '2026-12',
  created_at timestamptz not null default now()
);
create index consents_user_kind on public.consents (user_id, kind, created_at desc);

create table public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  goal_type public.goal_type not null default 'lose',
  start_weight_kg numeric(5, 1) check (start_weight_kg between 25 and 350),
  target_weight_kg numeric(5, 1) not null check (target_weight_kg between 25 and 350),
  preferred_rate_kg_week numeric(3, 2) check (preferred_rate_kg_week between 0.1 and 1.0),
  started_on date not null default current_date,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index goals_one_active on public.goals (user_id) where active;

create table public.nutrition_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  effective_date date not null,
  kcal integer not null check (kcal between 800 and 6000),
  protein_g integer not null,
  carbs_g integer not null,
  fat_g integer not null,
  fibre_g integer not null,
  water_ml integer not null,
  source text not null check (source in ('formula', 'adaptive', 'manual')),
  method jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (user_id, effective_date)
);

-- ---------------------------------------------------------------------------
-- Medical records
-- ---------------------------------------------------------------------------
create table public.medical_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  storage_path text not null unique,
  file_name text not null check (char_length(file_name) <= 200),
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer not null check (size_bytes between 1 and 20971520),
  sha256 text,
  doc_type text not null default 'other' check (doc_type in ('lab_report', 'prescription', 'imaging', 'discharge_summary', 'other')),
  report_date date,
  lab_name text,
  name_on_report text,
  status text not null default 'uploaded' check (status in ('uploaded', 'processing', 'analyzed', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, sha256)
);
create trigger medical_documents_updated before update on public.medical_documents for each row execute function public.set_updated_at();

create table public.document_analyses (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null unique references public.medical_documents (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  model text,
  summary text not null,
  findings jsonb not null default '[]',
  dietary_implications jsonb not null default '[]',
  questions_for_doctor jsonb not null default '[]',
  trends jsonb not null default '[]',
  -- Conditions / medicines / allergies mentioned in the report. Suggestions only:
  -- nothing is added to the person's record until they confirm it.
  extracted jsonb not null default '{}',
  max_severity public.severity not null default 'info',
  name_mismatch boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.lab_results (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  document_id uuid references public.medical_documents (id) on delete cascade,
  test_code text not null,
  test_name text not null,
  value numeric,
  value_text text,
  unit text,
  ref_low numeric,
  ref_high numeric,
  ref_text text,
  flag text not null default 'unknown' check (flag in ('low', 'normal', 'high', 'unknown')),
  severity public.severity not null default 'info',
  note text,
  collected_on date not null,
  provenance public.provenance not null default 'clinical_extracted',
  verified_at timestamptz,
  created_at timestamptz not null default now()
);
create index lab_results_user_code on public.lab_results (user_id, test_code, collected_on);
create unique index lab_results_doc_unique on public.lab_results (document_id, test_code, test_name) where document_id is not null;

create table public.health_conditions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) <= 120),
  status text not null default 'active' check (status in ('active', 'resolved', 'suspected')),
  notes text check (char_length(notes) <= 1000),
  provenance public.provenance not null default 'self_reported',
  source_document_id uuid references public.medical_documents (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger health_conditions_updated before update on public.health_conditions for each row execute function public.set_updated_at();

-- Medications are recorded and reminded about, never changed by the AI.
create table public.medications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) <= 120),
  dose text check (char_length(dose) <= 80),
  frequency text check (char_length(frequency) <= 120),
  times time[] not null default '{}',
  instructions text check (char_length(instructions) <= 500),
  start_date date,
  end_date date,
  prescribed_by text,
  provenance public.provenance not null default 'self_reported',
  source_document_id uuid references public.medical_documents (id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger medications_updated before update on public.medications for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Body, food and water
-- ---------------------------------------------------------------------------
create table public.weight_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  measured_at timestamptz not null default now(),
  weight_kg numeric(5, 2) not null check (weight_kg between 20 and 350),
  body_fat_pct numeric(4, 1) check (body_fat_pct between 3 and 70),
  provenance public.provenance not null default 'self_reported',
  source_app text,
  external_id text,
  note text check (char_length(note) <= 300),
  created_at timestamptz not null default now(),
  unique (user_id, external_id)
);
create index weight_logs_user_time on public.weight_logs (user_id, measured_at desc);

create table public.water_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  logged_at timestamptz not null default now(),
  log_date date not null,
  amount_ml integer not null check (amount_ml between 1 and 3000),
  created_at timestamptz not null default now()
);
create index water_logs_user_date on public.water_logs (user_id, log_date);

-- Food reference table (owner_id null) plus each person's own custom foods.
create table public.foods (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z0-9_]{2,60}$'),
  name text not null check (char_length(name) <= 120),
  aliases text[] not null default '{}',
  category text not null,
  unit text not null check (unit in ('g', 'ml', 'pc')),
  grams_per_piece numeric,
  cooked_factor numeric,
  kcal numeric not null check (kcal >= 0),
  protein_g numeric not null check (protein_g >= 0),
  carbs_g numeric not null check (carbs_g >= 0),
  fat_g numeric not null check (fat_g >= 0),
  fibre_g numeric not null check (fibre_g >= 0),
  diet text not null default 'vegan' check (diet in ('vegan', 'veg', 'egg', 'nonveg')),
  allergens text[] not null default '{}',
  source text not null,
  kind text not null default 'ingredient' check (kind in ('ingredient', 'dish')),
  owner_id uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index foods_owner on public.foods (owner_id);

create table public.saved_meals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) <= 120),
  meal_slot public.meal_slot,
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array'),
  use_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger saved_meals_updated before update on public.saved_meals for each row execute function public.set_updated_at();

-- Logged food. Only user-confirmed entries are stored; AI photo / voice
-- estimates are reviewed in the app before they become a log.
create table public.food_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  log_date date not null,
  eaten_at timestamptz not null default now(),
  meal_slot public.meal_slot not null,
  input_method text not null check (input_method in ('photo', 'voice', 'text', 'manual', 'saved_meal', 'plan')),
  description text check (char_length(description) <= 1000),
  photo_path text,
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array'),
  kcal numeric not null default 0 check (kcal between 0 and 10000),
  protein_g numeric not null default 0,
  carbs_g numeric not null default 0,
  fat_g numeric not null default 0,
  fibre_g numeric not null default 0,
  provenance public.provenance not null default 'self_reported',
  ai_confidence numeric check (ai_confidence between 0 and 1),
  corrected boolean not null default false,
  plan_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index food_logs_user_date on public.food_logs (user_id, log_date);
create trigger food_logs_updated before update on public.food_logs for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Households (the couple) and consent-based sharing
-- ---------------------------------------------------------------------------
create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Our home' check (char_length(name) <= 60),
  shared_planning boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households (id) on delete cascade,
  user_id uuid not null unique references auth.users (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

create table public.household_invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  code_hash text not null unique,
  created_by uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  accepted_by uuid references auth.users (id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

-- owner_id lets grantee_id see owner_id's data in one scope. Nothing is shared by default.
create table public.share_grants (
  owner_id uuid not null references auth.users (id) on delete cascade,
  grantee_id uuid not null references auth.users (id) on delete cascade,
  scope public.share_scope not null,
  created_at timestamptz not null default now(),
  primary key (owner_id, grantee_id, scope),
  check (owner_id <> grantee_id)
);

-- ---------------------------------------------------------------------------
-- Meal plans and groceries
-- ---------------------------------------------------------------------------
-- content holds the DayPlan JSON (meals -> dishes -> one portion per member).
create table public.meal_plans (
  id uuid primary key default gen_random_uuid(),
  plan_date date not null,
  household_id uuid references public.households (id) on delete set null,
  owner_id uuid not null references auth.users (id) on delete cascade,
  member_ids uuid[] not null check (cardinality(member_ids) between 1 and 4),
  status text not null default 'ready' check (status in ('ready', 'superseded')),
  origin text not null default 'user' check (origin in ('agent', 'user')),
  content jsonb not null,
  member_totals jsonb not null default '{}',
  rationale text,
  model text,
  created_at timestamptz not null default now()
);
create unique index meal_plans_one_ready on public.meal_plans (coalesce(household_id, owner_id), plan_date) where status = 'ready';
create index meal_plans_members on public.meal_plans using gin (member_ids);

create table public.grocery_lists (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  household_id uuid references public.households (id) on delete set null,
  member_ids uuid[] not null,
  start_date date not null,
  end_date date not null,
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create trigger grocery_lists_updated before update on public.grocery_lists for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Wearables (written by the wearable-ingest Edge Function only)
-- ---------------------------------------------------------------------------
create table public.device_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  label text not null default 'Android phone' check (char_length(label) <= 60),
  platform text not null default 'android',
  token_hash text not null unique,
  app_version text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);

create table public.device_pairing_codes (
  code_hash text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.wearable_daily (
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  metric text not null,
  value numeric not null,
  source_apps text[] not null default '{}',
  device_id uuid references public.device_links (id) on delete set null,
  synced_at timestamptz not null default now(),
  primary key (user_id, date, metric)
);

create table public.sleep_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  external_id text not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  sleep_date date not null,
  asleep_minutes integer not null check (asleep_minutes between 0 and 1080),
  stages jsonb not null default '{}',
  source_app text,
  created_at timestamptz not null default now(),
  unique (user_id, external_id)
);
create index sleep_sessions_user_date on public.sleep_sessions (user_id, sleep_date);

create table public.exercise_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  external_id text not null,
  exercise_type text not null,
  title text,
  start_at timestamptz not null,
  end_at timestamptz not null,
  session_date date not null,
  duration_min integer not null check (duration_min between 0 and 1440),
  kcal numeric,
  distance_m numeric,
  avg_hr numeric,
  provenance public.provenance not null default 'wearable',
  source_app text,
  created_at timestamptz not null default now(),
  unique (user_id, external_id)
);
create index exercise_sessions_user_date on public.exercise_sessions (user_id, session_date);

create table public.wearable_sync_status (
  user_id uuid primary key references auth.users (id) on delete cascade,
  device_id uuid references public.device_links (id) on delete set null,
  last_sync_at timestamptz,
  granted text[] not null default '{}',
  denied text[] not null default '{}',
  records_last_sync integer not null default 0,
  duplicates_skipped integer not null default 0,
  last_error text,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Reminders and notifications
-- ---------------------------------------------------------------------------
create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind public.reminder_kind not null,
  title text not null check (char_length(title) <= 80),
  body text check (char_length(body) <= 300),
  meal_slot public.meal_slot,
  schedule jsonb not null default '{"times": []}',
  medication_id uuid references public.medications (id) on delete cascade,
  enabled boolean not null default true,
  next_fire_at timestamptz,
  last_fired_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index reminders_due on public.reminders (next_fire_at) where enabled;
create trigger reminders_updated before update on public.reminders for each row execute function public.set_updated_at();

-- Changing a schedule clears next_fire_at so the dispatcher recomputes it.
create or replace function public.reset_reminder_schedule() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.schedule is distinct from old.schedule or (new.enabled and not old.enabled) then
    new.next_fire_at := null;
  end if;
  return new;
end;
$$;
create trigger reminders_reschedule before update on public.reminders for each row execute function public.reset_reminder_schedule();

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  failure_count integer not null default 0,
  last_success_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  reminder_id uuid references public.reminders (id) on delete set null,
  kind text not null,
  title text not null,
  body text,
  url text,
  status text not null default 'sent' check (status in ('sent', 'skipped', 'failed', 'inbox')),
  skip_reason text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_time on public.notifications (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- AI assistant, memory and the background agent
-- ---------------------------------------------------------------------------
create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'New conversation',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger ai_conversations_updated before update on public.ai_conversations for each row execute function public.set_updated_at();

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) <= 20000),
  created_at timestamptz not null default now()
);
create index ai_messages_conv on public.ai_messages (conversation_id, created_at);

-- Long-term memory the person can review, correct or delete.
create table public.ai_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null default 'preference' check (kind in ('preference', 'habit', 'fact', 'goal', 'feedback', 'health')),
  content text not null check (char_length(content) between 3 and 500),
  source text not null default 'assistant' check (source in ('assistant', 'agent', 'user')),
  confidence numeric not null default 0.7 check (confidence between 0 and 1),
  active boolean not null default true,
  last_used_at timestamptz,
  search tsvector generated always as (to_tsvector('simple', content)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ai_memories_search on public.ai_memories using gin (search);
create index ai_memories_user on public.ai_memories (user_id) where active;
create trigger ai_memories_updated before update on public.ai_memories for each row execute function public.set_updated_at();

create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade,
  task text not null,
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  cost_usd numeric(10, 5) not null default 0,
  created_at timestamptz not null default now()
);
create index ai_usage_user_month on public.ai_usage (user_id, created_at);

create table public.agent_tasks (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('daily_plan', 'daily_summary', 'weekly_report', 'analyze_document')),
  user_id uuid references auth.users (id) on delete cascade,
  household_id uuid references public.households (id) on delete cascade,
  target_date date,
  scheduled_for timestamptz not null default now(),
  status public.task_status not null default 'queued',
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  idempotency_key text not null unique,
  payload jsonb not null default '{}',
  result jsonb,
  last_error text,
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check (user_id is not null or household_id is not null)
);
create index agent_tasks_due on public.agent_tasks (status, scheduled_for);

create table public.agent_logs (
  id bigint generated always as identity primary key,
  task_id uuid references public.agent_tasks (id) on delete cascade,
  user_id uuid references auth.users (id) on delete cascade,
  level text not null default 'info' check (level in ('debug', 'info', 'warn', 'error')),
  message text not null,
  data jsonb,
  created_at timestamptz not null default now()
);
create index agent_logs_task on public.agent_logs (task_id);

create table public.daily_summaries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  summary_date date not null,
  content jsonb not null,
  created_at timestamptz not null default now(),
  unique (user_id, summary_date)
);

create table public.weekly_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  week_start date not null,
  content jsonb not null,
  created_at timestamptz not null default now(),
  unique (user_id, week_start)
);

-- Append-only audit trail of sensitive actions (who, what, when; never the health values themselves).
create table public.audit_log (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete cascade,
  actor_id uuid,
  action text not null,
  entity text,
  entity_id text,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_log_user on public.audit_log (user_id, created_at desc);
