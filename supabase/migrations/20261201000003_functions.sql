-- Triggers and RPCs: account setup, consent, households and sharing,
-- audit logging, reminders and the background-agent task queue.

-- ---------------------------------------------------------------------------
-- New accounts
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(coalesce(new.email, ''), '@', 1), ''), 80))
  on conflict (id) do nothing;
  insert into public.user_settings (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Audit trail (who did what; never health values)
-- ---------------------------------------------------------------------------
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  rec jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  changed jsonb;
  details jsonb := '{}';
begin
  -- When an account is deleted, its rows cascade away; there is no one left to audit for.
  if not exists (select 1 from auth.users u where u.id = (rec ->> tg_argv[0])::uuid) then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    select coalesce(jsonb_agg(n.key), '[]') into changed
    from jsonb_each(to_jsonb(new)) n
    where n.value is distinct from (to_jsonb(old) -> n.key) and n.key not in ('updated_at');
    if changed = '[]'::jsonb then return null; end if;
    details := jsonb_build_object('changed', changed);
  end if;
  if tg_argv[1] = 'full' then details := details || jsonb_build_object('row', rec); end if;
  insert into public.audit_log (user_id, actor_id, action, entity, entity_id, details)
  values ((rec ->> tg_argv[0])::uuid, (select auth.uid()), lower(tg_op), tg_table_name, rec ->> 'id', details);
  return null;
end;
$$;

create trigger audit_medical_documents after insert or update or delete on public.medical_documents for each row execute function public.audit_row('user_id');
create trigger audit_lab_results after update or delete on public.lab_results for each row execute function public.audit_row('user_id');
create trigger audit_health_conditions after insert or update or delete on public.health_conditions for each row execute function public.audit_row('user_id');
create trigger audit_medications after insert or update or delete on public.medications for each row execute function public.audit_row('user_id');
create trigger audit_share_grants after insert or delete on public.share_grants for each row execute function public.audit_row('owner_id', 'full');
create trigger audit_consents after insert on public.consents for each row execute function public.audit_row('user_id', 'full');
create trigger audit_household_members after insert or delete on public.household_members for each row execute function public.audit_row('user_id', 'full');
create trigger audit_device_links after insert or update or delete on public.device_links for each row execute function public.audit_row('user_id');

-- ---------------------------------------------------------------------------
-- Consent
-- ---------------------------------------------------------------------------
create or replace function public.has_consent(p_user uuid, p_kind public.consent_kind) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select c.granted from public.consents c
    where c.user_id = p_user and c.kind = p_kind
    order by c.created_at desc limit 1
  ), false);
$$;

create or replace function public.set_consent(p_kind public.consent_kind, p_granted boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'not signed in'; end if;
  insert into public.consents (user_id, kind, granted) values (uid, p_kind, p_granted);
  -- Withdrawing sharing consent stops every share of my data immediately.
  if p_kind = 'partner_sharing' and not p_granted then
    delete from public.share_grants where owner_id = uid;
  end if;
  -- Withdrawing AI consent cancels pending AI work for me.
  if p_kind = 'ai_processing' and not p_granted then
    update public.agent_tasks set status = 'cancelled', finished_at = now()
    where user_id = uid and status = 'queued';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Households (couples) and sharing
-- ---------------------------------------------------------------------------
create or replace function public.create_household(p_name text default 'Our home') returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); hid uuid;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if exists (select 1 from public.household_members where user_id = uid) then
    raise exception 'You are already in a household.';
  end if;
  insert into public.households (name, created_by) values (left(coalesce(nullif(trim(p_name), ''), 'Our home'), 60), uid) returning id into hid;
  insert into public.household_members (household_id, user_id, role) values (hid, uid, 'owner');
  return hid;
end;
$$;

-- Returns a one-time code like 7F3A2-9C1D0, valid for 48 hours. Only its hash is stored.
create or replace function public.create_household_invite() returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); hid uuid; raw text; code text;
begin
  select household_id into hid from public.household_members where user_id = uid;
  if hid is null then hid := public.create_household(); end if;
  if (select count(*) from public.household_members where household_id = hid) >= 4 then
    raise exception 'This household is full.';
  end if;
  raw := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  code := substr(raw, 1, 5) || '-' || substr(raw, 6, 5);
  insert into public.household_invites (household_id, code_hash, created_by, expires_at)
  values (hid, encode(sha256(convert_to(raw, 'UTF8')), 'hex'), uid, now() + interval '48 hours');
  return code;
end;
$$;

create or replace function public.accept_household_invite(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  norm text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  inv public.household_invites;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select * into inv from public.household_invites
  where code_hash = encode(sha256(convert_to(norm, 'UTF8')), 'hex') for update;
  if inv.id is null or inv.accepted_at is not null or inv.expires_at < now() then
    raise exception 'This invite code is invalid or has expired.';
  end if;
  if inv.created_by = uid then raise exception 'You cannot accept your own invite.'; end if;
  if exists (select 1 from public.household_members where user_id = uid) then
    raise exception 'Leave your current household before joining another.';
  end if;
  if (select count(*) from public.household_members where household_id = inv.household_id) >= 4 then
    raise exception 'This household is full.';
  end if;
  insert into public.household_members (household_id, user_id, role) values (inv.household_id, uid, 'member');
  update public.household_invites set accepted_by = uid, accepted_at = now() where id = inv.id;
  return inv.household_id;
end;
$$;

create or replace function public.leave_household() returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); hid uuid;
begin
  select household_id into hid from public.household_members where user_id = uid;
  if hid is null then return; end if;
  delete from public.share_grants g
  where (g.owner_id = uid and public.same_household(g.grantee_id, uid))
     or (g.grantee_id = uid and public.same_household(g.owner_id, uid));
  delete from public.household_members where user_id = uid;
  if not exists (select 1 from public.household_members where household_id = hid) then
    delete from public.households where id = hid;
  end if;
end;
$$;

create or replace function public.set_share_scope(p_grantee uuid, p_scope public.share_scope, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'not signed in'; end if;
  if not p_enabled then
    delete from public.share_grants where owner_id = uid and grantee_id = p_grantee and scope = p_scope;
    return;
  end if;
  if not public.same_household(uid, p_grantee) or uid = p_grantee then
    raise exception 'You can only share with someone in your household.';
  end if;
  if not public.has_consent(uid, 'partner_sharing') then
    raise exception 'Turn on partner sharing consent first.';
  end if;
  insert into public.share_grants (owner_id, grantee_id, scope) values (uid, p_grantee, p_scope)
  on conflict do nothing;
end;
$$;

create or replace function public.my_household()
returns table (
  household_id uuid, household_name text, shared_planning boolean,
  member_id uuid, display_name text, role text, is_me boolean,
  shared_with_me public.share_scope[], shared_by_me public.share_scope[]
)
language sql stable security definer set search_path = '' as $$
  select h.id, h.name, h.shared_planning, m.user_id, p.display_name, m.role, m.user_id = (select auth.uid()),
    coalesce((select array_agg(g.scope order by g.scope) from public.share_grants g where g.owner_id = m.user_id and g.grantee_id = (select auth.uid())), '{}'),
    coalesce((select array_agg(g.scope order by g.scope) from public.share_grants g where g.owner_id = (select auth.uid()) and g.grantee_id = m.user_id), '{}')
  from public.household_members me
  join public.households h on h.id = me.household_id
  join public.household_members m on m.household_id = h.id
  join public.profiles p on p.id = m.user_id
  where me.user_id = (select auth.uid())
  order by m.joined_at;
$$;

-- ---------------------------------------------------------------------------
-- Reminders
-- ---------------------------------------------------------------------------
-- Sensible starting reminders; next_fire_at is computed by the dispatcher.
create or replace function public.seed_default_reminders() returns integer
language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); n integer;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if exists (select 1 from public.reminders where user_id = uid) then return 0; end if;
  insert into public.reminders (user_id, kind, title, body, meal_slot, schedule) values
    (uid, 'meal', 'Breakfast', null, 'breakfast', '{"times": ["08:15"]}'),
    (uid, 'meal', 'Lunch', null, 'lunch', '{"times": ["13:30"]}'),
    (uid, 'meal', 'Evening snack', null, 'evening', '{"times": ["16:30"]}'),
    (uid, 'meal', 'Dinner', null, 'dinner', '{"times": ["20:30"]}'),
    (uid, 'water', 'Water', null, null, '{"times": ["10:00", "12:00", "15:00", "17:30"]}'),
    (uid, 'walk', 'Walk', null, null, '{"times": ["17:00"]}'),
    (uid, 'weigh_in', 'Weigh-in', null, null, '{"times": ["07:00"], "days": [1, 3, 5]}'),
    (uid, 'food_log', 'Log today''s food', null, null, '{"times": ["21:00"]}'),
    (uid, 'sleep', 'Wind down for bed', 'Screens off soon: 7-8 hours of sleep keeps hunger in check tomorrow.', null, '{"times": ["22:00"]}'),
    (uid, 'meal_prep', 'Sunday batch prep', 'Grind batter, soak pulses, chop vegetables for the week.', null, '{"times": ["10:00"], "days": [0]}'),
    (uid, 'grocery', 'Grocery list', 'This week''s list is ready in the app.', null, '{"times": ["11:00"], "days": [6]}');
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- AI budget and the agent task queue (service role only)
-- ---------------------------------------------------------------------------
create or replace function public.ai_spend_this_month(p_user uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(cost_usd), 0) from public.ai_usage
  where user_id = p_user and created_at >= date_trunc('month', now());
$$;

-- Queue tomorrow's plan, today's summary and Sunday's weekly report once the
-- person's chosen preparation time has passed in their own time zone.
-- Idempotency keys make repeated runs harmless.
create or replace function public.enqueue_due_agent_tasks() returns integer
language plpgsql security definer set search_path = '' as $$
declare total integer := 0; n integer;
begin
  -- Shared households: one plan for everyone who opted into shared planning.
  insert into public.agent_tasks (kind, household_id, target_date, idempotency_key, payload)
  select 'daily_plan', h.id, m.local_date + 1,
         'daily_plan:h:' || h.id || ':' || (m.local_date + 1),
         jsonb_build_object('member_ids', m.members)
  from public.households h
  join lateral (
    select array_agg(hm.user_id order by hm.joined_at) as members,
           min(s.plan_prep_time) as prep,
           (now() at time zone min(p.timezone))::date as local_date,
           (now() at time zone min(p.timezone))::time as local_time,
           bool_or(s.auto_plan) as any_auto,
           bool_and(p.onboarded_at is not null) as all_ready,
           count(*) as n
    from public.household_members hm
    join public.profiles p on p.id = hm.user_id
    join public.user_settings s on s.user_id = hm.user_id
    where hm.household_id = h.id
  ) m on true
  where h.shared_planning and m.n > 1 and m.any_auto and m.all_ready and m.local_time >= m.prep
    and not exists (
      select 1 from public.meal_plans mp
      where mp.status = 'ready' and mp.household_id = h.id and mp.plan_date = m.local_date + 1
    )
  on conflict (idempotency_key) do nothing;
  get diagnostics n = row_count; total := total + n;

  -- Everyone else gets an individual plan.
  insert into public.agent_tasks (kind, user_id, target_date, idempotency_key)
  select 'daily_plan', p.id, (now() at time zone p.timezone)::date + 1,
         'daily_plan:u:' || p.id || ':' || ((now() at time zone p.timezone)::date + 1)
  from public.profiles p
  join public.user_settings s on s.user_id = p.id
  where s.auto_plan and p.onboarded_at is not null
    and (now() at time zone p.timezone)::time >= s.plan_prep_time
    and not exists (
      select 1 from public.household_members hm
      join public.households h on h.id = hm.household_id
      where hm.user_id = p.id and h.shared_planning
        and (select count(*) from public.household_members x where x.household_id = h.id) > 1
    )
    and not exists (
      select 1 from public.meal_plans mp
      where mp.status = 'ready' and p.id = any (mp.member_ids) and mp.plan_date = (now() at time zone p.timezone)::date + 1
    )
  on conflict (idempotency_key) do nothing;
  get diagnostics n = row_count; total := total + n;

  -- Daily summary of today, queued at the same evening time.
  insert into public.agent_tasks (kind, user_id, target_date, idempotency_key)
  select 'daily_summary', p.id, (now() at time zone p.timezone)::date,
         'daily_summary:' || p.id || ':' || (now() at time zone p.timezone)::date
  from public.profiles p
  join public.user_settings s on s.user_id = p.id
  where s.daily_summary and p.onboarded_at is not null
    and (now() at time zone p.timezone)::time >= s.plan_prep_time
  on conflict (idempotency_key) do nothing;
  get diagnostics n = row_count; total := total + n;

  -- Weekly report on Sunday evening for the week starting Monday.
  insert into public.agent_tasks (kind, user_id, target_date, idempotency_key)
  select 'weekly_report', p.id, (now() at time zone p.timezone)::date - 6,
         'weekly_report:' || p.id || ':' || ((now() at time zone p.timezone)::date - 6)
  from public.profiles p
  join public.user_settings s on s.user_id = p.id
  where s.weekly_report and p.onboarded_at is not null
    and extract(dow from (now() at time zone p.timezone)) = 0
    and (now() at time zone p.timezone)::time >= s.plan_prep_time
  on conflict (idempotency_key) do nothing;
  get diagnostics n = row_count; total := total + n;

  return total;
end;
$$;

create or replace function public.claim_agent_tasks(p_limit integer default 3) returns setof public.agent_tasks
language plpgsql security definer set search_path = '' as $$
begin
  -- A worker that died mid-task leaves it 'running'; after 15 minutes it is retried or given up.
  update public.agent_tasks
  set status = case when attempts >= max_attempts then 'dead'::public.task_status else 'queued'::public.task_status end,
      last_error = left(coalesce(last_error || ' | ', '') || 'worker timed out', 2000),
      locked_at = null,
      finished_at = case when attempts >= max_attempts then now() else null end
  where status = 'running' and locked_at < now() - interval '15 minutes';

  return query
  update public.agent_tasks t
  set status = 'running', attempts = t.attempts + 1, locked_at = now()
  where t.id in (
    select q.id from public.agent_tasks q
    where q.status = 'queued' and q.scheduled_for <= now()
    order by q.scheduled_for
    limit greatest(1, least(p_limit, 10))
    for update skip locked
  )
  returning t.*;
end;
$$;

-- Claims one specific queued task (used when a person asks for a plan now).
create or replace function public.claim_agent_task(p_id uuid) returns setof public.agent_tasks
language sql security definer set search_path = '' as $$
  update public.agent_tasks t
  set status = 'running', attempts = t.attempts + 1, locked_at = now()
  where t.id = p_id and t.status = 'queued'
  returning t.*;
$$;

-- Marks a task finished; failures retry with exponential backoff (5, 10, 20 min).
create or replace function public.finish_agent_task(p_id uuid, p_ok boolean, p_result jsonb default null, p_error text default null)
returns public.task_status
language plpgsql security definer set search_path = '' as $$
declare t public.agent_tasks; next_status public.task_status;
begin
  select * into t from public.agent_tasks where id = p_id for update;
  if t.id is null then raise exception 'task not found'; end if;
  if p_ok then
    next_status := 'succeeded';
  elsif t.attempts >= t.max_attempts then
    next_status := 'dead';
  else
    next_status := 'queued';
  end if;
  update public.agent_tasks
  set status = next_status,
      result = coalesce(p_result, result),
      last_error = case when p_ok then null else left(p_error, 2000) end,
      locked_at = null,
      finished_at = case when next_status in ('succeeded', 'dead') then now() else null end,
      scheduled_for = case when next_status = 'queued' then now() + (interval '5 minutes' * power(2, greatest(t.attempts - 1, 0))) else scheduled_for end
  where id = p_id;
  return next_status;
end;
$$;

-- ---------------------------------------------------------------------------
-- Function privileges: only what the app calls is exposed to signed-in users.
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
grant execute on function public.same_household(uuid, uuid) to authenticated;
grant execute on function public.has_share(uuid, public.share_scope) to authenticated;
grant execute on function public.metric_scope(text) to authenticated;
grant execute on function public.members_ok(uuid[]) to authenticated;
grant execute on function public.has_consent(uuid, public.consent_kind) to authenticated;
grant execute on function public.set_consent(public.consent_kind, boolean) to authenticated;
grant execute on function public.create_household(text) to authenticated;
grant execute on function public.create_household_invite() to authenticated;
grant execute on function public.accept_household_invite(text) to authenticated;
grant execute on function public.leave_household() to authenticated;
grant execute on function public.set_share_scope(uuid, public.share_scope, boolean) to authenticated;
grant execute on function public.my_household() to authenticated;
grant execute on function public.seed_default_reminders() to authenticated;
revoke execute on function public.enqueue_due_agent_tasks() from authenticated;
revoke execute on function public.claim_agent_tasks(integer) from authenticated;
revoke execute on function public.claim_agent_task(uuid) from authenticated;
revoke execute on function public.finish_agent_task(uuid, boolean, jsonb, text) from authenticated;
revoke execute on function public.ai_spend_this_month(uuid) from authenticated;
grant execute on all functions in schema public to service_role;
