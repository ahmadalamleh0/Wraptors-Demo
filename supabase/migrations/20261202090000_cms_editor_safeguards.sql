-- ══ Wraptors CMS 10: safeguards for SEO editors ══
--
-- Additive. No content, user, publication, Recent Activity or audit row is
-- changed or removed. Administrators are not affected by anything here.
--
-- For the seo_editor role, enforced in the database:
--   * Publishing: at most 2 publish deployments per calendar day
--     (Asia/Dubai). Requests that failed, or were folded into a later build
--     (superseded), don't count; one that is still on its way does. A blocked
--     attempt raises before anything is written, so no build is triggered.
--   * Publishing only their own work: a record can be published by an
--     editor only if every unpublished version of it was made by that editor.
--     "Publish all" publishes the editor's own changes and leaves the rest
--     for an administrator; a selection that includes someone else's
--     unpublished work is refused.
--   * Rebuild: administrators only.
--   * noindex (articles, locations, focus pages): administrators only, on
--     create and on save.
--   * Unpublishing a focus page: administrators only.
--   * Archiving articles: administrators only.
--   * Redirects: editors may only create or edit redirects that point to a
--     wraptorsdubai.com address ("/…" or https://wraptorsdubai.com/…).

-- ── Settings ────────────────────────────────────────────────────────────────
insert into private.cms_settings (key, value) values
  ('editor_publishes_per_day', '2'),
  ('publish_quota_timezone', '"Asia/Dubai"')
on conflict (key) do nothing;

-- Publish deployments this person has used today (in the quota timezone).
create or replace function private.editor_publishes_today(p_actor text)
returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int
  from public.cms_publish_requests q
  where q.requested_by = p_actor
    and q.status in ('requested', 'queued', 'building', 'succeeded', 'verified')
    and (q.requested_at at time zone coalesce(
          (select value #>> '{}' from private.cms_settings where key = 'publish_quota_timezone'), 'Asia/Dubai'))::date
      = (now() at time zone coalesce(
          (select value #>> '{}' from private.cms_settings where key = 'publish_quota_timezone'), 'Asia/Dubai'))::date;
$$;

-- True when every version of the record newer than the live one was made by
-- p_actor (nothing unpublished by anyone else is mixed in).
create or replace function private.unpublished_only_by(p_record_id uuid, p_actor text, p_manifest jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from public.cms_revisions v
    where v.record_id = p_record_id
      and v.id > coalesce((p_manifest ->> p_record_id::text)::bigint, 0)
      and v.created_by is distinct from p_actor);
$$;

-- ── Publish (same as migration 3, plus the editor rules) ────────────────────
create or replace function public.cms_request_publish(p_record_ids uuid[] default null, p_note text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role     text := private.require_role('seo_editor');
  v_actor    text := private.actor();
  v_base     jsonb := private.latest_manifest();
  v_new      jsonb;
  v_selected uuid[];
  v_others   uuid[];
  v_titles   text;
  v_limit    int;
  v_pub      bigint;
  v_last     public.cms_publications;
  v_req      jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('cms_publish'));
  select array_agg(p.record_id) into v_selected
  from public.cms_pending_changes() p
  where p_record_ids is null
     or p.record_id = any (p_record_ids)
     or p.caused_by_record_id = any (p_record_ids);
  if v_selected is null then
    return jsonb_build_object('nothingToPublish', true);
  end if;

  if v_role = 'seo_editor' then
    select array_agg(s) into v_others
      from unnest(v_selected) s
     where not private.unpublished_only_by(s, v_actor, v_base);
    if v_others is not null then
      if p_record_ids is not null then
        select string_agg(private.record_title(r.content_type, r.record_key, r.data), ', ' order by r.record_key)
          into v_titles from public.cms_records r where r.id = any (v_others);
        perform private.fail('42501', format(
          'These changes include unpublished work by someone else: %s. Untick them; an administrator can publish them.', v_titles));
      end if;
      -- "Publish all": the editor's own changes only.
      select array_agg(s) into v_selected from unnest(v_selected) s where not (s = any (v_others));
      if v_selected is null then
        return jsonb_build_object('nothingToPublish', true, 'leftForOthers', cardinality(v_others));
      end if;
    end if;
  end if;

  v_new := v_base;
  select v_new - coalesce(array_agg(r.id::text), '{}') into v_new
    from public.cms_records r where r.id = any (v_selected) and r.state in ('archived', 'deleted');
  select v_new || coalesce(jsonb_object_agg(r.id::text, r.current_revision_id), '{}'::jsonb) into v_new
    from public.cms_records r where r.id = any (v_selected) and r.state in ('draft', 'published');

  -- A double click: the same person publishing the same result seconds later.
  select * into v_last from public.cms_publications order by id desc limit 1;
  if found and v_last.manifest = v_new and v_last.created_by = v_actor
     and v_last.created_at > now() - make_interval(secs => private.setting_int('publish_repeat_seconds', 10)) then
    return jsonb_build_object('publicationId', v_last.id, 'requestId', v_last.publish_request_id,
                              'status', 'duplicate', 'triggerBuild', false);
  end if;

  -- Daily limit, checked before anything is written: a blocked attempt
  -- creates no publication, no request and no build.
  if v_role = 'seo_editor' then
    v_limit := private.setting_int('editor_publishes_per_day', 2);
    if private.editor_publishes_today(v_actor) >= v_limit then
      raise exception '%', format(
        'You''ve used your %s publishing deployments for today. To help manage our Netlify credits, you can publish again tomorrow.', v_limit)
        using errcode = '42501', hint = 'quota';
    end if;
  end if;

  insert into public.cms_publications (kind, manifest, note, created_by)
  values ('publish', v_new, coalesce(p_note, ''), v_actor)
  returning id into v_pub;
  perform private.refresh_live_cache(v_new);
  v_req := private.new_publish_request(v_pub);
  perform private.audit('publish', null, null, null, null,
                        jsonb_build_object('publicationId', v_pub, 'records', to_jsonb(v_selected), 'note', p_note) || v_req);
  return v_req || case when v_others is not null then jsonb_build_object('leftForOthers', cardinality(v_others)) else '{}'::jsonb end;
end;
$$;

-- ── Rebuild: administrators only (otherwise as migration 7) ─────────────────
create or replace function public.cms_request_rebuild()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.require_role('admin');
  v_pub  bigint;
  v_req  jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('cms_publish'));
  select id into v_pub from public.cms_publications order by id desc limit 1;
  if v_pub is null then
    raise exception 'Nothing has been published yet.' using errcode = 'CM422';
  end if;
  perform private.expire_stale_requests();
  if exists (select 1 from public.cms_publish_requests where status = 'queued')
     and exists (select 1 from public.cms_publish_requests where status in ('requested', 'building')) then
    return (select jsonb_build_object('requestId', id, 'publicationId', publication_id, 'status', 'queued', 'triggerBuild', false)
              from public.cms_publish_requests where status = 'queued' order by requested_at desc limit 1);
  end if;
  v_req := private.new_publish_request(v_pub);
  perform private.audit('rebuild', null, null, null, null, v_req);
  return v_req;
end;
$$;

-- ── Archiving articles: administrators only ─────────────────────────────────
update public.cms_type_policy set editor_can_archive = false
 where content_type = 'article' and editor_can_archive;

-- ── Field rules for editors, on every new version (create and save) ─────────
-- Runs before a revision is written; on save the record row still holds the
-- previous working copy.
create or replace function private.editor_revision_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_to  text;
begin
  if private.cms_role() is distinct from 'seo_editor' then
    return new;
  end if;
  -- On create the record row is written before its first revision, so there
  -- is no previous version to compare with.
  if new.kind <> 'create' then
    select data into v_old from public.cms_records where id = new.record_id;
  end if;

  if new.content_type in ('article', 'location', 'focus_page')
     and coalesce((new.data ->> 'noindex')::boolean, false) is distinct from coalesce((v_old ->> 'noindex')::boolean, false) then
    perform private.fail('42501', 'Changing "noindex" needs an administrator.');
  end if;

  if new.content_type = 'focus_page'
     and coalesce((v_old ->> 'published')::boolean, false)
     and not coalesce((new.data ->> 'published')::boolean, false) then
    perform private.fail('42501', 'Unpublishing a focus page needs an administrator.');
  end if;

  if new.content_type = 'redirect' then
    v_to := new.data ->> 'to';
    if v_to is null or not (v_to ~ '^/' or v_to ~ '^https://(www\.)?wraptorsdubai\.com(/|$)') then
      perform private.fail('42501', 'Redirects to other websites need an administrator. Point it at a wraptorsdubai.com page.');
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.editor_revision_guard() from public, anon, authenticated;

drop trigger if exists cms_revisions_editor_guard on public.cms_revisions;
create trigger cms_revisions_editor_guard
  before insert on public.cms_revisions
  for each row execute function private.editor_revision_guard();

-- New helper functions: no direct calls from the API roles (they run inside
-- the publish function).
revoke all on function private.editor_publishes_today(text) from public, anon, authenticated;
revoke all on function private.unpublished_only_by(uuid, text, jsonb) from public, anon, authenticated;
