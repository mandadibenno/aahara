-- Test accounts that hold only made-up data. AI requests that concern only these accounts are routed
-- as synthetic data (any enabled provider); anything involving a real person keeps the health-data rules.
-- Added by an admin in the SQL editor only; nobody can mark themselves from the app.
create table public.synthetic_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  note text,
  created_at timestamptz not null default now()
);
alter table public.synthetic_accounts enable row level security;
revoke all on public.synthetic_accounts from anon, authenticated;
grant select on public.synthetic_accounts to authenticated;
grant all on public.synthetic_accounts to service_role;
create policy "synthetic accounts: admins read" on public.synthetic_accounts for select to authenticated using (public.is_app_admin());
