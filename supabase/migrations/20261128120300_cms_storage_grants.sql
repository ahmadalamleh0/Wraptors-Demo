-- ══ Wraptors CMS 4/4: media bucket, storage policies and function grants ══

-- ── Storage bucket ──────────────────────────────────────────────────────────
-- Size and type limits are enforced by Supabase Storage itself, not the browser.
-- Public read: only files referenced by published content are copied into the
-- website at build; paths are random UUIDs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cms-media', 'cms-media', true, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists cms_media_member_select on storage.objects;
create policy cms_media_member_select on storage.objects for select to authenticated
  using (bucket_id = 'cms-media' and private.cms_role() is not null);

drop policy if exists cms_media_member_insert on storage.objects;
create policy cms_media_member_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'cms-media'
              and private.cms_role() is not null
              and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-z0-9][a-z0-9._-]{0,120}$');

-- No update policy: an uploaded file is never overwritten in place.

drop policy if exists cms_media_admin_delete on storage.objects;
create policy cms_media_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cms-media' and private.cms_role() = 'admin' and private.media_purgeable(name));

-- ── Function privileges ─────────────────────────────────────────────────────
-- New functions are executable by PUBLIC in Postgres, and Supabase also grants
-- anon/authenticated by default. Start from nothing, then grant exactly what
-- each caller needs. Re-run this block after adding functions later.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
      and (p.proname like 'cms\_%' or n.nspname = 'private' or p.proname = 'get_my_cms_access')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

-- Helpers used inside RLS and storage policies (they are SECURITY DEFINER, so
-- callers need EXECUTE on these only, never on the tables they read).
grant execute on function private.cms_role() to authenticated;
grant execute on function private.media_purgeable(text) to authenticated;

-- Signed-in CMS operations (each checks role + MFA itself).
grant execute on function public.get_my_cms_access() to authenticated;
grant execute on function public.cms_save(uuid, jsonb, bigint, integer, text) to authenticated;
grant execute on function public.cms_create(text, jsonb, text, integer) to authenticated;
grant execute on function public.cms_archive(uuid, bigint) to authenticated;
grant execute on function public.cms_unarchive(uuid, bigint) to authenticated;
grant execute on function public.cms_delete(uuid, bigint) to authenticated;
grant execute on function public.cms_change_slug(uuid, text, bigint) to authenticated;
grant execute on function public.cms_pending_changes() to authenticated;
grant execute on function public.cms_request_publish(uuid[], text) to authenticated;
grant execute on function public.cms_restore_revision(bigint, bigint) to authenticated;
grant execute on function public.cms_republish_revision(bigint) to authenticated;
grant execute on function public.cms_restore_publication(bigint, boolean) to authenticated;
grant execute on function public.cms_register_media(text, text, text, integer, integer, integer, text) to authenticated;
grant execute on function public.cms_set_media_alt(uuid, text) to authenticated;
grant execute on function public.cms_set_image_alt(text, text) to authenticated;
grant execute on function public.cms_delete_media(uuid) to authenticated;

-- No login: the build export (already-public content) and the deploy-event
-- callback (protected by its shared secret).
grant execute on function public.cms_export_published() to anon, authenticated;
grant execute on function public.cms_record_deploy_event(text, uuid, text, text, text) to anon;

-- Service role only: cms_admin_* user management (granted by the loop above).
