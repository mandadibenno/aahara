-- agent-tick (service role) raises AI spend alerts; the earlier revoke from public left service_role without execute.
grant execute on function public.ai_spend_global_month() to service_role;
grant execute on function public.ai_check_spend_alerts() to service_role;
