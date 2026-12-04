-- Admin → AI → Storage: how much database and file storage Ojas uses, by table, bucket and person.
-- Sizes only; no file names, contents or health data leave this function.
create or replace function public.admin_storage_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare out jsonb;
begin
  if not public.is_app_admin() then raise exception 'admins only' using errcode = '42501'; end if;
  select jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'tables', coalesce((
      select jsonb_agg(t order by t.bytes desc) from (
        select c.relname as "table", pg_total_relation_size(c.oid) as bytes, greatest(c.reltuples, 0)::bigint as rows
        from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
        order by pg_total_relation_size(c.oid) desc limit 12
      ) t), '[]'::jsonb),
    'buckets', coalesce((
      select jsonb_agg(b order by b.bucket) from (
        select o.bucket_id as bucket, count(*) as files, coalesce(sum((o.metadata->>'size')::bigint), 0) as bytes
        from storage.objects o group by o.bucket_id
      ) b), '[]'::jsonb),
    'by_user', coalesce((
      select jsonb_agg(u order by u.bytes desc) from (
        select f.user_id, coalesce(nullif(p.display_name, ''), 'Unnamed') as name,
               count(*) as files, coalesce(sum(f.size), 0) as bytes,
               coalesce(sum(f.size) filter (where f.bucket_id = 'food-photos'), 0) as photo_bytes,
               coalesce(sum(f.size) filter (where f.bucket_id = 'medical-documents'), 0) as document_bytes
        from (
          select o.bucket_id, (o.metadata->>'size')::bigint as size,
                 case when (storage.foldername(o.name))[1] ~ '^[0-9a-f-]{36}$' then ((storage.foldername(o.name))[1])::uuid end as user_id
          from storage.objects o
        ) f
        left join public.profiles p on p.id = f.user_id
        group by f.user_id, p.display_name
        order by 4 desc limit 50
      ) u), '[]'::jsonb)
  ) into out;
  return out;
end;
$$;
revoke execute on function public.admin_storage_stats() from public, anon;
grant execute on function public.admin_storage_stats() to authenticated;
