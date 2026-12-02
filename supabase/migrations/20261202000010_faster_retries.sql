-- Faster recovery when the AI provider is slow or overloaded (Gemini free tier, busy evenings).
-- Before: a killed worker was noticed after 15 minutes, failures retried after 5/10/20 minutes,
-- and the queue was checked every 5 minutes. Now: 3 minutes, 1/2/4 minutes, and every minute.

create or replace function public.claim_agent_tasks(p_limit integer default 3) returns setof public.agent_tasks
language plpgsql security definer set search_path = '' as $$
begin
  -- A worker that died mid-task leaves it 'running'; after 3 minutes it is retried or given up.
  -- (Each AI attempt is capped at about 100 seconds, so 3 minutes means the worker is gone.)
  update public.agent_tasks
  set status = case when attempts >= max_attempts then 'dead'::public.task_status else 'queued'::public.task_status end,
      last_error = left(coalesce(last_error || ' | ', '') || 'worker timed out', 2000),
      locked_at = null,
      finished_at = case when attempts >= max_attempts then now() else null end
  where status = 'running' and locked_at < now() - interval '3 minutes';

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

-- Marks a task finished; failures retry with exponential backoff (1, 2, 4 min).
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
      scheduled_for = case when next_status = 'queued' then now() + (interval '1 minute' * power(2, greatest(t.attempts - 1, 0))) else scheduled_for end
  where id = p_id;
  return next_status;
end;
$$;

revoke execute on function public.claim_agent_tasks(integer) from public, anon, authenticated;
revoke execute on function public.finish_agent_task(uuid, boolean, jsonb, text) from public, anon, authenticated;

-- Check the queue every minute so retries happen promptly.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.alter_job((select jobid from cron.job where jobname = 'aahara-agent-tick'), schedule := '* * * * *');
  end if;
end;
$$;
