-- ══ Wraptors CMS 6: what the admin app reads ══
--
-- The admin reads only through these functions (never the tables directly),
-- so every read passes the same role + MFA check as every write. People are
-- shown as "You", "Administrator" or "SEO editor" to an editor; only an admin
-- sees other members' names.

create or replace function private.actor_label(p_actor text)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when p_actor is null or p_actor = '' then ''
    when p_actor = private.jwt() ->> 'sub' then 'You'
    when p_actor in ('seed', 'netlify', 'service_role', 'postgres') then
      case p_actor when 'seed' then 'Initial import' when 'netlify' then 'Netlify' else 'System' end
    else coalesce(
      (select case when private.cms_role() = 'admin' then nullif(u.label, '') end
         from private.cms_users u where u.clerk_user_id = p_actor),
      (select case u.role when 'admin' then 'Administrator' else 'SEO editor' end
         from private.cms_users u where u.clerk_user_id = p_actor),
      'Former member')
  end;
$$;

-- A short human title for any record, for lists and the activity log.
create or replace function private.record_title(p_type text, p_key text, p_data jsonb)
returns text language sql immutable as $$
  select coalesce(
    case p_type
      when 'article' then p_data ->> 'title'
      when 'article_category' then p_data ->> 'label'
      when 'location' then p_data ->> 'locationName'
      when 'focus_page' then p_data ->> 'serviceName'
      when 'service_details' then p_data ->> 'serviceName'
      when 'redirect' then (p_data ->> 'from') || ' → ' || (p_data ->> 'to')
      else null
    end, p_key);
$$;

-- Lists one content type with each record's state and whether it has
-- unpublished changes.
create or replace function public.cms_list_records(p_type text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role     text := private.require_role('seo_editor');
  v_manifest jsonb := private.latest_manifest();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'key', r.record_key, 'state', r.state, 'sort', r.sort_order,
      'title', private.record_title(r.content_type, r.record_key, r.data),
      'path', private.record_path(r.content_type, r.record_key),
      'seoTitle', coalesce(r.data ->> 'seoTitle', r.data ->> 'title'),
      'metaDescription', coalesce(r.data ->> 'metaDescription', r.data ->> 'description'),
      'live', v_manifest ? r.id::text,
      'pending', case
                   when r.state in ('archived', 'deleted') then v_manifest ? r.id::text
                   else (v_manifest ->> r.id::text) is distinct from r.current_revision_id::text
                 end,
      'source', r.data ->> 'source', 'locked', coalesce((r.data ->> 'locked')::boolean, false),
      'active', r.data ->> 'active',
      'updatedAt', r.updated_at, 'updatedBy', private.actor_label(r.updated_by),
      'revisionId', r.current_revision_id,
      'data', case when r.content_type = 'redirect' then r.data end)
      order by r.sort_order, r.record_key)
    from public.cms_records r
    where r.content_type = p_type and r.state <> 'deleted'), '[]'::jsonb);
end;
$$;

-- One record: working copy, the live version for comparison, and the
-- fields this caller may change.
create or replace function public.cms_get_record(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role   text := private.require_role('seo_editor');
  v_rec    public.cms_records;
  v_policy public.cms_type_policy;
  v_live   bigint;
begin
  select * into v_rec from public.cms_records where id = p_id and state <> 'deleted';
  if not found then
    raise exception 'This item no longer exists.' using errcode = 'CM422';
  end if;
  v_policy := private.type_policy(v_rec.content_type);
  v_live := (private.latest_manifest() ->> v_rec.id::text)::bigint;
  return jsonb_build_object(
    'id', v_rec.id, 'type', v_rec.content_type, 'key', v_rec.record_key, 'state', v_rec.state,
    'sort', v_rec.sort_order, 'data', v_rec.data, 'revisionId', v_rec.current_revision_id,
    'path', private.record_path(v_rec.content_type, v_rec.record_key),
    'liveRevisionId', v_live,
    'liveData', (select data from public.cms_revisions where id = v_live),
    'pending', case when v_rec.state in ('archived', 'deleted') then v_live is not null
                    else v_live is distinct from v_rec.current_revision_id end,
    'updatedAt', v_rec.updated_at, 'updatedBy', private.actor_label(v_rec.updated_by),
    'policy', jsonb_build_object(
      'label', v_policy.label, 'routePrefix', v_policy.route_prefix, 'keyField', v_policy.key_field,
      'editorFields', to_jsonb(v_policy.editor_fields),
      'canChangeKey', v_role = 'admin' or v_policy.editor_can_change_key,
      'canArchive', v_role = 'admin' or (v_policy.editor_can_archive and not coalesce((v_rec.data ->> 'locked')::boolean, false)),
      'canDelete', v_role = 'admin',
      'canEdit', v_role = 'admin' or not coalesce((v_rec.data ->> 'locked')::boolean, false),
      'allFieldsEditable', v_role = 'admin' or v_policy.editor_fields is null,
      'canReorder', v_role = 'admin' or v_policy.editor_can_create,
      'canRemoveListItems', v_role = 'admin' or v_rec.content_type <> 'service_faqs'));
end;
$$;

-- Every revision of a record, newest first, with whether it was ever live.
create or replace function public.cms_record_history(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.require_role('seo_editor');
  v_live bigint := (private.latest_manifest() ->> p_id::text)::bigint;
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', v.id, 'kind', v.kind, 'note', v.note, 'key', v.record_key, 'data', v.data,
      'createdAt', v.created_at, 'createdBy', private.actor_label(v.created_by),
      'isLive', v.id = v_live,
      'wasPublished', exists (select 1 from public.cms_publications p where (p.manifest ->> p_id::text)::bigint = v.id))
      order by v.id desc)
    from public.cms_revisions v where v.record_id = p_id), '[]'::jsonb);
end;
$$;

-- Dashboard: counts, pending changes, recent activity, publishing status.
create or replace function public.cms_dashboard()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role     text := private.require_role('seo_editor');
  v_manifest jsonb := private.latest_manifest();
begin
  return jsonb_build_object(
    'role', v_role,
    'types', (select coalesce(jsonb_object_agg(t.content_type, jsonb_build_object(
        'label', t.label,
        'total', (select count(*) from public.cms_records r where r.content_type = t.content_type and r.state <> 'deleted'),
        'live', (select count(*) from public.cms_records r where r.content_type = t.content_type and v_manifest ? r.id::text),
        'drafts', (select count(*) from public.cms_records r where r.content_type = t.content_type and r.state = 'draft'),
        'archived', (select count(*) from public.cms_records r where r.content_type = t.content_type and r.state = 'archived'))), '{}'::jsonb)
      from public.cms_type_policy t),
    'pendingCount', (select count(*) from public.cms_pending_changes()),
    'latestPublication', (select jsonb_build_object('id', p.id, 'kind', p.kind, 'createdAt', p.created_at,
                                                    'createdBy', private.actor_label(p.created_by), 'note', p.note,
                                                    'liveVerifiedAt', p.live_verified_at)
                            from public.cms_publications p order by p.id desc limit 1),
    'requests', (select coalesce(jsonb_agg(x order by x ->> 'requestedAt' desc), '[]'::jsonb) from (
        select jsonb_build_object('id', q.id, 'status', q.status, 'requestedAt', q.requested_at,
                                  'requestedBy', private.actor_label(q.requested_by), 'finishedAt', q.finished_at,
                                  'error', q.error, 'publicationId', q.publication_id) x
        from public.cms_publish_requests q order by q.requested_at desc limit 5) s),
    'recent', (select coalesce(jsonb_agg(x order by (x ->> 'id')::bigint desc), '[]'::jsonb) from (
        select jsonb_build_object('id', a.id, 'at', a.at, 'actor', private.actor_label(a.actor), 'action', a.action,
                                  'type', a.content_type, 'recordId', a.record_id,
                                  'title', (select private.record_title(r.content_type, r.record_key, r.data)
                                              from public.cms_records r where r.id = a.record_id)) x
        from public.cms_audit_log a
        where v_role = 'admin' or (a.action not like 'user\_%' and a.action <> 'deploy_secret_set')
        order by a.id desc limit 12) s));
end;
$$;

-- Activity log, paged.
create or replace function public.cms_activity(p_before bigint default null, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.require_role('seo_editor');
begin
  return coalesce((select jsonb_agg(x order by (x ->> 'id')::bigint desc) from (
    select jsonb_build_object('id', a.id, 'at', a.at, 'actor', private.actor_label(a.actor), 'action', a.action,
                              'type', a.content_type, 'recordId', a.record_id, 'detail', a.detail,
                              'title', (select private.record_title(r.content_type, r.record_key, r.data)
                                          from public.cms_records r where r.id = a.record_id)) x
    from public.cms_audit_log a
    where (p_before is null or a.id < p_before)
      and (v_role = 'admin' or (a.action not like 'user\_%' and a.action <> 'deploy_secret_set'))
    order by a.id desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) s), '[]'::jsonb);
end;
$$;

-- Publications (the complete snapshots), newest first.
create or replace function public.cms_list_publications()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.require_role('seo_editor');
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'kind', p.kind, 'createdAt', p.created_at, 'createdBy', private.actor_label(p.created_by),
      'note', p.note, 'records', (select count(*) from jsonb_object_keys(p.manifest)),
      'restoredFrom', p.restored_from_publication_id, 'liveVerifiedAt', p.live_verified_at,
      'status', (select q.status from public.cms_publish_requests q where q.id = p.publish_request_id))
      order by p.id desc)
    from public.cms_publications p), '[]'::jsonb);
end;
$$;

-- What restoring a publication would change compared with what is live now.
create or replace function public.cms_publication_diff(p_publication_id bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role   text := private.require_role('seo_editor');
  v_target jsonb;
  v_now    jsonb := private.latest_manifest();
begin
  select manifest into v_target from public.cms_publications where id = p_publication_id;
  if v_target is null then
    raise exception 'That publication does not exist.' using errcode = 'CM422';
  end if;
  return jsonb_build_object(
    'changed', (select coalesce(jsonb_agg(jsonb_build_object('type', v.content_type, 'title', private.record_title(v.content_type, v.record_key, v.data))), '[]'::jsonb)
                from jsonb_each_text(v_target) t join public.cms_revisions v on v.id = t.value::bigint
                where v_now ? t.key and v_now ->> t.key <> t.value),
    'added', (select coalesce(jsonb_agg(jsonb_build_object('type', v.content_type, 'title', private.record_title(v.content_type, v.record_key, v.data))), '[]'::jsonb)
              from jsonb_each_text(v_target) t join public.cms_revisions v on v.id = t.value::bigint
              where not (v_now ? t.key)),
    'removed', (select coalesce(jsonb_agg(jsonb_build_object('type', v.content_type, 'title', private.record_title(v.content_type, v.record_key, v.data))), '[]'::jsonb)
                from jsonb_each_text(v_now) t join public.cms_revisions v on v.id = t.value::bigint
                where not (v_target ? t.key)));
end;
$$;

-- Media library: uploads with usage, and the alt text of bundled images.
create or replace function public.cms_list_media()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.require_role('seo_editor');
begin
  return jsonb_build_object(
    'uploads', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'key', m.key, 'storagePath', m.storage_path, 'filename', m.original_filename, 'mime', m.mime,
        'bytes', m.bytes, 'width', m.width, 'height', m.height, 'altText', m.alt_text,
        'createdAt', m.created_at, 'createdBy', private.actor_label(m.created_by),
        'usedBy', (select coalesce(jsonb_agg(private.record_title(r.content_type, r.record_key, r.data)), '[]'::jsonb)
                   from public.cms_records r where r.state in ('draft', 'published', 'archived')
                     and position(('"' || m.key || '"') in r.data::text) > 0))
        order by m.created_at desc), '[]'::jsonb)
      from public.cms_media m where m.deleted_at is null),
    'bundledAlts', (select coalesce(jsonb_object_agg(a.image_key, a.alt_text), '{}'::jsonb) from public.cms_image_alts a),
    'bundledUsage', (select coalesce(jsonb_object_agg(k.key, k.n), '{}'::jsonb) from (
        select x.key, count(*) n
        from public.cms_records r,
             lateral (select jsonb_array_elements_text(jsonb_path_query_array(r.data, 'lax $.heroImageKey') ||
                                                        jsonb_path_query_array(r.data, 'lax $.sections[*].image')) key) x
        where r.state in ('draft', 'published') group by x.key) k));
end;
$$;

-- Every working SEO title / description, for duplicate and missing checks.
create or replace function public.cms_seo_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.require_role('seo_editor');
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'type', r.content_type, 'key', r.record_key,
      'title', private.record_title(r.content_type, r.record_key, r.data),
      'path', coalesce(private.record_path(r.content_type, r.record_key), case when r.content_type = 'page_seo' then r.record_key end),
      'seoTitle', coalesce(r.data ->> 'seoTitle', case when r.content_type = 'page_seo' then r.data ->> 'title' end),
      'metaDescription', coalesce(r.data ->> 'metaDescription', case when r.content_type = 'page_seo' then r.data ->> 'description' end),
      'noindex', coalesce((r.data ->> 'noindex')::boolean, false)))
    from public.cms_records r
    where r.state in ('draft', 'published') and r.content_type in ('article', 'location', 'focus_page', 'page_seo')), '[]'::jsonb);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.cms_list_records(text)', 'public.cms_get_record(uuid)', 'public.cms_record_history(uuid)',
    'public.cms_dashboard()', 'public.cms_activity(bigint, integer)', 'public.cms_list_publications()',
    'public.cms_publication_diff(bigint)', 'public.cms_list_media()', 'public.cms_seo_overview()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  foreach f in array array['private.actor_label(text)', 'private.record_title(text, text, jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
