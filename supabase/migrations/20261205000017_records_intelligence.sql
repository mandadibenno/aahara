-- Phase 6: report analysis progress, values to check, and corrections that keep the original reading.

-- Where an analysis has got to, so the app can show progress. Null when not running.
alter table public.medical_documents
  add column progress text check (progress in ('queued', 'reading', 'checking', 'saving')),
  add column progress_at timestamptz;

-- A value is marked for checking when the AI wasn't sure it read it right, or when fixed rules
-- find it implausible (impossible value, missing unit, reversed reference range).
alter table public.lab_results
  add column needs_check boolean not null default false,
  add column check_reason text check (char_length(check_reason) <= 300),
  add column corrected boolean not null default false,
  add column original_value numeric,
  add column original_unit text,
  add column original_value_text text;

-- When a person corrects a value read from a report, keep what the AI read so the change is visible.
create or replace function public.lab_results_keep_original() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not old.corrected and (new.value is distinct from old.value or new.unit is distinct from old.unit or new.value_text is distinct from old.value_text) then
    new.corrected := true;
    new.original_value := old.value;
    new.original_unit := old.unit;
    new.original_value_text := old.value_text;
  elsif old.corrected then
    -- The original reading can't be rewritten.
    new.corrected := true;
    new.original_value := old.original_value;
    new.original_unit := old.original_unit;
    new.original_value_text := old.original_value_text;
  end if;
  -- What a result is and where it came from can't change; only its reading and confirmation can.
  new.user_id := old.user_id;
  new.document_id := old.document_id;
  new.collected_on := case when auth.uid() is null then new.collected_on else old.collected_on end;
  return new;
end $$;
create trigger lab_results_keep_original before update on public.lab_results for each row execute function public.lab_results_keep_original();

create index lab_results_needs_check on public.lab_results (user_id) where needs_check;
