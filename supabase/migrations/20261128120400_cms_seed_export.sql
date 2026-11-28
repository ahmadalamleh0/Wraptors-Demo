-- ══ Wraptors CMS 5: seed import and the build export's safety information ══

-- Minimum counts the production export insists on before anything is built.
-- They catch a wrong, empty or half-restored project, not normal edits: every
-- content type must still exist, all 15 fixed-page SEO entries must exist, and
-- the 15 legacy redirects must all still be there (D5). Only an admin can
-- change them (cms_set_export_floor).
insert into private.cms_settings (key, value) values
  ('export_min_counts', '{"article": 1, "article_category": 1, "location": 1, "focus_page": 1,
                          "service_details": 1, "service_faqs": 1, "page_seo": 15, "redirect_legacy": 15}')
on conflict (key) do nothing;

-- One-time import of the website's current content (scripts/cms-seed.mjs).
-- Service role only. Safe to run again: a record that is already in the CMS
-- with the same content is left alone; one that differs is reported as a
-- conflict and never overwritten. Nothing is written unless p_apply is true,
-- and nothing at all if any record fails validation.
create or replace function public.cms_seed_import(p_records jsonb, p_apply boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_item      jsonb;
  v_type      text;
  v_key       text;
  v_data      jsonb;
  v_sort      integer;
  v_existing  public.cms_records;
  v_new       jsonb := '[]'::jsonb;
  v_conflicts jsonb := '[]'::jsonb;
  v_errors    jsonb := '[]'::jsonb;
  v_unchanged integer := 0;
  v_id        uuid;
  v_rev       bigint;
  v_manifest  jsonb;
  v_pub       bigint;
begin
  perform private.assert_service_role();
  if jsonb_typeof(p_records) <> 'array' then
    raise exception 'Expected a list of records.' using errcode = 'CM422';
  end if;

  for v_item in select value from jsonb_array_elements(p_records) loop
    v_type := v_item ->> 'type';
    v_key := v_item ->> 'key';
    v_data := v_item -> 'data';
    v_sort := coalesce((v_item ->> 'sort')::integer, 0);
    begin
      perform private.validate_record(v_type, v_key, v_data);
    exception when others then
      v_errors := v_errors || jsonb_build_object('type', v_type, 'key', v_key, 'error', sqlerrm);
      continue;
    end;
    select * into v_existing from public.cms_records
     where content_type = v_type and record_key = v_key and state <> 'deleted';
    if not found then
      v_new := v_new || jsonb_build_object('type', v_type, 'key', v_key, 'data', v_data, 'sort', v_sort);
    elsif v_existing.data = v_data and v_existing.sort_order = v_sort and v_existing.state = 'published' then
      v_unchanged := v_unchanged + 1;
    else
      v_conflicts := v_conflicts || jsonb_build_object('type', v_type, 'key', v_key, 'state', v_existing.state,
                                                       'sameContent', v_existing.data = v_data);
    end if;
  end loop;

  if jsonb_array_length(v_errors) > 0 or not p_apply or jsonb_array_length(v_new) = 0 then
    return jsonb_build_object('applied', false, 'toInsert', jsonb_array_length(v_new), 'unchanged', v_unchanged,
                              'conflicts', v_conflicts, 'errors', v_errors,
                              'newKeys', (select coalesce(jsonb_agg(jsonb_build_object('type', n ->> 'type', 'key', n ->> 'key')), '[]'::jsonb)
                                          from jsonb_array_elements(v_new) n));
  end if;

  perform pg_advisory_xact_lock(hashtext('cms_publish'));
  v_manifest := private.latest_manifest();
  for v_item in select value from jsonb_array_elements(v_new) loop
    insert into public.cms_records (content_type, record_key, data, state, sort_order, created_by, updated_by)
    values (v_item ->> 'type', v_item ->> 'key', v_item -> 'data', 'published', (v_item ->> 'sort')::integer, 'seed', 'seed')
    returning id into v_id;
    insert into public.cms_revisions (record_id, content_type, record_key, data, sort_order, kind, note, created_by)
    values (v_id, v_item ->> 'type', v_item ->> 'key', v_item -> 'data', (v_item ->> 'sort')::integer, 'seed',
            'Imported from the website source', 'seed')
    returning id into v_rev;
    update public.cms_records set current_revision_id = v_rev, published_revision_id = v_rev where id = v_id;
    v_manifest := v_manifest || jsonb_build_object(v_id::text, v_rev);
  end loop;

  insert into public.cms_publications (kind, manifest, note, created_by)
  values ('seed', v_manifest, format('Imported %s records from the website source', jsonb_array_length(v_new)), 'seed')
  returning id into v_pub;
  insert into public.cms_audit_log (actor, action, detail)
  values ('seed', 'seed_import', jsonb_build_object('publicationId', v_pub, 'inserted', jsonb_array_length(v_new),
                                                   'unchanged', v_unchanged, 'conflicts', v_conflicts));
  return jsonb_build_object('applied', true, 'inserted', jsonb_array_length(v_new), 'unchanged', v_unchanged,
                            'conflicts', v_conflicts, 'errors', v_errors, 'publicationId', v_pub);
end;
$$;

-- Admin-only change of an export floor (for example after deliberately retiring
-- a legacy redirect).
create or replace function public.cms_set_export_floor(p_type text, p_min integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_role   text := private.require_role('admin');
  v_before jsonb;
begin
  perform private.require_fresh_mfa();
  if p_min is null or p_min < 0 then
    raise exception 'The minimum must be zero or more.' using errcode = 'CM422';
  end if;
  select value into v_before from private.cms_settings where key = 'export_min_counts';
  if not (v_before ? p_type) then
    raise exception 'Unknown export floor "%".', p_type using errcode = 'CM422';
  end if;
  update private.cms_settings set value = value || jsonb_build_object(p_type, p_min) where key = 'export_min_counts';
  perform private.audit('export_floor', null, null, v_before, (select value from private.cms_settings where key = 'export_min_counts'));
end;
$$;

-- The build export, now also telling the build how many records the
-- publication holds and the minimum counts it must find.
create or replace function public.cms_export_published()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_pub     public.cms_publications;
  v_records jsonb;
  v_media   jsonb;
begin
  select * into v_pub from public.cms_publications order by id desc limit 1;
  if not found then
    return jsonb_build_object('publicationId', null, 'records', '[]'::jsonb, 'media', '[]'::jsonb, 'manifestSize', 0,
                              'minCounts', (select value from private.cms_settings where key = 'export_min_counts'));
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('type', v.content_type, 'key', v.record_key, 'sort', v.sort_order,
                                               'revisionId', v.id, 'data', v.data)
                            order by v.content_type, v.sort_order, v.record_key), '[]'::jsonb)
    into v_records
    from jsonb_each_text(v_pub.manifest) m
    join public.cms_revisions v on v.id = m.value::bigint;
  select coalesce(jsonb_agg(jsonb_build_object('key', md.key, 'storagePath', md.storage_path, 'mime', md.mime,
                                               'width', md.width, 'height', md.height) order by md.key), '[]'::jsonb)
    into v_media
    from public.cms_media md
   where exists (select 1 from jsonb_array_elements(v_records) r where position(('"' || md.key || '"') in (r -> 'data')::text) > 0);
  return jsonb_build_object('publicationId', v_pub.id, 'publishedAt', v_pub.created_at, 'kind', v_pub.kind,
                            'manifestSize', (select count(*) from jsonb_object_keys(v_pub.manifest)),
                            'minCounts', (select value from private.cms_settings where key = 'export_min_counts'),
                            'records', v_records, 'media', v_media);
end;
$$;

revoke all on function public.cms_seed_import(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.cms_seed_import(jsonb, boolean) to service_role;
revoke all on function public.cms_set_export_floor(text, integer) from public, anon, authenticated;
grant execute on function public.cms_set_export_floor(text, integer) to authenticated, service_role;
revoke all on function public.cms_export_published() from public, anon, authenticated;
grant execute on function public.cms_export_published() to anon, authenticated, service_role;
