-- Row Level Security. Default: a person sees only their own rows. A partner
-- in the same household sees a category only after the owner grants that
-- scope (share_grants). Server-written tables accept no client writes.

create or replace function public.same_household(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.household_members x
    join public.household_members y on y.household_id = x.household_id
    where x.user_id = a and y.user_id = b
  );
$$;

create or replace function public.has_share(p_owner uuid, p_scope public.share_scope) returns boolean
language sql stable security definer set search_path = '' as $$
  select
    p_owner = (select auth.uid())
    or (
      exists (
        select 1 from public.share_grants g
        where g.owner_id = p_owner and g.grantee_id = (select auth.uid()) and g.scope = p_scope
      )
      and public.same_household(p_owner, (select auth.uid()))
    );
$$;

create or replace function public.metric_scope(p_metric text) returns public.share_scope
language sql immutable set search_path = '' as $$
  select case
    when p_metric in ('resting_hr', 'hr_avg', 'hr_min', 'hr_max', 'hrv_rmssd_ms', 'spo2_avg', 'respiratory_rate', 'vo2max') then 'heart'::public.share_scope
    when p_metric = 'sleep_minutes' then 'sleep'::public.share_scope
    else 'activity'::public.share_scope
  end;
$$;

create or replace function public.members_ok(p_members uuid[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) = any (p_members)
    and not exists (
      select 1 from unnest(p_members) m
      where m <> (select auth.uid()) and not public.same_household(m, (select auth.uid()))
    );
$$;

-- Enable RLS everywhere.
alter table public.profiles enable row level security;
alter table public.user_settings enable row level security;
alter table public.consents enable row level security;
alter table public.goals enable row level security;
alter table public.nutrition_targets enable row level security;
alter table public.medical_documents enable row level security;
alter table public.document_analyses enable row level security;
alter table public.lab_results enable row level security;
alter table public.health_conditions enable row level security;
alter table public.medications enable row level security;
alter table public.weight_logs enable row level security;
alter table public.water_logs enable row level security;
alter table public.foods enable row level security;
alter table public.saved_meals enable row level security;
alter table public.food_logs enable row level security;
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invites enable row level security;
alter table public.share_grants enable row level security;
alter table public.meal_plans enable row level security;
alter table public.grocery_lists enable row level security;
alter table public.device_links enable row level security;
alter table public.device_pairing_codes enable row level security;
alter table public.wearable_daily enable row level security;
alter table public.sleep_sessions enable row level security;
alter table public.exercise_sessions enable row level security;
alter table public.wearable_sync_status enable row level security;
alter table public.reminders enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.notifications enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_memories enable row level security;
alter table public.ai_usage enable row level security;
alter table public.agent_tasks enable row level security;
alter table public.agent_logs enable row level security;
alter table public.daily_summaries enable row level security;
alter table public.weekly_reports enable row level security;
alter table public.audit_log enable row level security;

-- Profiles and settings: own only (partners see names through my_household()).
create policy "profiles: read own" on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "profiles: insert own" on public.profiles for insert to authenticated with check (id = (select auth.uid()));
create policy "profiles: update own" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "settings: read own" on public.user_settings for select to authenticated using (user_id = (select auth.uid()));
create policy "settings: insert own" on public.user_settings for insert to authenticated with check (user_id = (select auth.uid()));
create policy "settings: update own" on public.user_settings for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Consent history: read and append only.
create policy "consents: read own" on public.consents for select to authenticated using (user_id = (select auth.uid()));
create policy "consents: append own" on public.consents for insert to authenticated with check (user_id = (select auth.uid()));

-- Goals and targets.
create policy "goals: read own or shared" on public.goals for select to authenticated using (public.has_share(user_id, 'weight'));
create policy "goals: write own" on public.goals for insert to authenticated with check (user_id = (select auth.uid()));
create policy "goals: update own" on public.goals for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "goals: delete own" on public.goals for delete to authenticated using (user_id = (select auth.uid()));

create policy "targets: read own or shared" on public.nutrition_targets for select to authenticated using (public.has_share(user_id, 'nutrition'));
create policy "targets: manual own" on public.nutrition_targets for insert to authenticated with check (user_id = (select auth.uid()) and source = 'manual');
create policy "targets: update own manual" on public.nutrition_targets for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and source = 'manual');

-- Medical records: owner full control; partner read-only with the 'reports' scope.
create policy "docs: read own or shared" on public.medical_documents for select to authenticated using (public.has_share(user_id, 'reports'));
-- The file must sit in the uploader's own storage folder: Edge Functions read files with the secret key.
create policy "docs: upload own" on public.medical_documents for insert to authenticated
  with check (user_id = (select auth.uid()) and status = 'uploaded' and split_part(storage_path, '/', 1) = (select auth.uid())::text);
create policy "docs: edit own" on public.medical_documents for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and split_part(storage_path, '/', 1) = (select auth.uid())::text);
create policy "docs: delete own" on public.medical_documents for delete to authenticated using (user_id = (select auth.uid()));

create policy "analyses: read own or shared" on public.document_analyses for select to authenticated using (public.has_share(user_id, 'reports'));

create policy "labs: read own or shared" on public.lab_results for select to authenticated using (public.has_share(user_id, 'reports'));
create policy "labs: add own" on public.lab_results for insert to authenticated with check (
  user_id = (select auth.uid()) and provenance in ('self_reported', 'clinical')
  and (document_id is null or exists (select 1 from public.medical_documents d where d.id = document_id and d.user_id = (select auth.uid())))
);
create policy "labs: verify own" on public.lab_results for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "labs: delete own" on public.lab_results for delete to authenticated using (user_id = (select auth.uid()));

create policy "conditions: read own or shared" on public.health_conditions for select to authenticated using (public.has_share(user_id, 'reports'));
create policy "conditions: write own" on public.health_conditions for insert to authenticated with check (user_id = (select auth.uid()));
create policy "conditions: update own" on public.health_conditions for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "conditions: delete own" on public.health_conditions for delete to authenticated using (user_id = (select auth.uid()));

create policy "meds: read own or shared" on public.medications for select to authenticated using (public.has_share(user_id, 'reports'));
create policy "meds: write own" on public.medications for insert to authenticated with check (user_id = (select auth.uid()));
create policy "meds: update own" on public.medications for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "meds: delete own" on public.medications for delete to authenticated using (user_id = (select auth.uid()));

-- Body, food, water.
create policy "weight: read own or shared" on public.weight_logs for select to authenticated using (public.has_share(user_id, 'weight'));
create policy "weight: add own" on public.weight_logs for insert to authenticated with check (user_id = (select auth.uid()) and provenance = 'self_reported');
create policy "weight: update own manual" on public.weight_logs for update to authenticated using (user_id = (select auth.uid()) and provenance = 'self_reported') with check (user_id = (select auth.uid()) and provenance = 'self_reported');
create policy "weight: delete own" on public.weight_logs for delete to authenticated using (user_id = (select auth.uid()));

create policy "water: read own or shared" on public.water_logs for select to authenticated using (public.has_share(user_id, 'nutrition'));
create policy "water: add own" on public.water_logs for insert to authenticated with check (user_id = (select auth.uid()));
create policy "water: delete own" on public.water_logs for delete to authenticated using (user_id = (select auth.uid()));

create policy "foods: read reference, own, household" on public.foods for select to authenticated
  using (owner_id is null or owner_id = (select auth.uid()) or public.same_household(owner_id, (select auth.uid())));
create policy "foods: add own" on public.foods for insert to authenticated with check (owner_id = (select auth.uid()) and key like 'u\_%');
create policy "foods: update own" on public.foods for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "foods: delete own" on public.foods for delete to authenticated using (owner_id = (select auth.uid()));

create policy "saved meals: own" on public.saved_meals for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "food logs: read own or shared" on public.food_logs for select to authenticated using (public.has_share(user_id, 'nutrition'));
create policy "food logs: add own" on public.food_logs for insert to authenticated with check (user_id = (select auth.uid()) and provenance in ('self_reported', 'ai_estimate'));
create policy "food logs: update own" on public.food_logs for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "food logs: delete own" on public.food_logs for delete to authenticated using (user_id = (select auth.uid()));

-- Households and sharing (membership changes go through RPCs).
create policy "households: members read" on public.households for select to authenticated
  using (exists (select 1 from public.household_members m where m.household_id = households.id and m.user_id = (select auth.uid())));
create policy "households: members update" on public.households for update to authenticated
  using (exists (select 1 from public.household_members m where m.household_id = households.id and m.user_id = (select auth.uid())));
create policy "members: same household read" on public.household_members for select to authenticated
  using (user_id = (select auth.uid()) or public.same_household(user_id, (select auth.uid())));
create policy "grants: owner or grantee read" on public.share_grants for select to authenticated
  using (owner_id = (select auth.uid()) or grantee_id = (select auth.uid()));
create policy "grants: owner revokes" on public.share_grants for delete to authenticated using (owner_id = (select auth.uid()));

-- Meal plans: visible to the people they were made for; written by Edge Functions.
create policy "plans: members read" on public.meal_plans for select to authenticated using ((select auth.uid()) = any (member_ids));

create policy "grocery: members read" on public.grocery_lists for select to authenticated using ((select auth.uid()) = any (member_ids));
create policy "grocery: create" on public.grocery_lists for insert to authenticated with check (owner_id = (select auth.uid()) and public.members_ok(member_ids));
create policy "grocery: members update" on public.grocery_lists for update to authenticated using ((select auth.uid()) = any (member_ids)) with check (public.members_ok(member_ids));
create policy "grocery: owner delete" on public.grocery_lists for delete to authenticated using (owner_id = (select auth.uid()));

-- Wearables: read-only for clients.
create policy "devices: read own" on public.device_links for select to authenticated using (user_id = (select auth.uid()));
create policy "devices: revoke own" on public.device_links for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "wearable daily: read own or shared" on public.wearable_daily for select to authenticated using (public.has_share(user_id, public.metric_scope(metric)));
create policy "sleep: read own or shared" on public.sleep_sessions for select to authenticated using (public.has_share(user_id, 'sleep'));
create policy "exercise: read own or shared" on public.exercise_sessions for select to authenticated using (public.has_share(user_id, 'activity'));
create policy "exercise: add manual" on public.exercise_sessions for insert to authenticated with check (user_id = (select auth.uid()) and provenance = 'self_reported');
create policy "exercise: delete manual" on public.exercise_sessions for delete to authenticated using (user_id = (select auth.uid()) and provenance = 'self_reported');
create policy "sync status: read own" on public.wearable_sync_status for select to authenticated using (user_id = (select auth.uid()));

-- Reminders and notifications.
create policy "reminders: own" on public.reminders for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "push: own" on public.push_subscriptions for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "notifications: read own" on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy "notifications: mark read" on public.notifications for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- AI.
create policy "conversations: own" on public.ai_conversations for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "messages: read own" on public.ai_messages for select to authenticated using (user_id = (select auth.uid()));
create policy "messages: delete own" on public.ai_messages for delete to authenticated using (user_id = (select auth.uid()));
create policy "memories: own" on public.ai_memories for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "usage: read own" on public.ai_usage for select to authenticated using (user_id = (select auth.uid()));
create policy "tasks: read own" on public.agent_tasks for select to authenticated
  using (user_id = (select auth.uid()) or exists (select 1 from public.household_members m where m.household_id = agent_tasks.household_id and m.user_id = (select auth.uid())));
create policy "agent logs: read own" on public.agent_logs for select to authenticated using (user_id = (select auth.uid()));
create policy "summaries: read own or shared" on public.daily_summaries for select to authenticated using (public.has_share(user_id, 'summary'));
create policy "weekly: read own or shared" on public.weekly_reports for select to authenticated using (public.has_share(user_id, 'summary'));
create policy "audit: read own" on public.audit_log for select to authenticated using (user_id = (select auth.uid()));

-- Privileges: anonymous visitors get nothing; signed-in users are limited by the policies above.
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
-- Device rows: users may only rename or revoke.
revoke update on public.device_links from authenticated;
grant update (label, revoked_at) on public.device_links to authenticated;
