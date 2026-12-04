-- The backup function writes results with the service role; tables here don't get that grant by default.
grant select, insert on public.backup_runs to service_role;
