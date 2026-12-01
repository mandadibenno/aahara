-- Private storage buckets. Files live under "<user id>/..." and only the
-- owner can read, upload or delete them. Partners never get the raw files;
-- shared report insights come from document_analyses instead.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('medical-documents', 'medical-documents', false, 20971520, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
  ('food-photos', 'food-photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "medical documents: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'medical-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "medical documents: owner uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'medical-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "medical documents: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'medical-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "food photos: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'food-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "food photos: owner uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'food-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "food photos: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'food-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
