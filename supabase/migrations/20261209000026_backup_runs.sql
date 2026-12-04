-- Results of the nightly off-site backup (ops/backup), written by the backup function, read by admins.
create table public.backup_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  ok boolean not null,
  kind text not null check (kind in ('full', 'incremental')),
  db_bytes bigint, files integer, file_bytes bigint,
  tables_checked integer, mismatches integer,
  note text, run_url text
);
create index backup_runs_created on public.backup_runs (created_at desc);
alter table public.backup_runs enable row level security;
revoke all on public.backup_runs from anon, authenticated;
grant select on public.backup_runs to authenticated;
create policy "backup runs: admins read" on public.backup_runs for select to authenticated using (public.is_app_admin());
