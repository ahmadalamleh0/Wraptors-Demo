-- ══ Wraptors CMS 3/4: every write path (RPCs) ══
--
-- All functions are SECURITY DEFINER with an empty search_path, and the first
-- thing each one does is check the caller (private.require_role, which also
-- enforces MFA). Error codes the admin UI relies on:
--   42501 not authorized (hint 'reverify' = needs a fresh second factor)
--   CM409 someone else saved first (stale expected revision)
--   CM422 validation failed (message says what)
--   CM423 refused because other content still references this record

-- ── Small helpers ───────────────────────────────────────────────────────────
create or replace function private.fail(p_code text, p_message text)
returns void language plpgsql volatile as $$
begin
  raise exception '%', p_message using errcode = p_code;
end;
$$;

-- Internal paths in their published, trailing-slash form. External URLs and
-- anything with a file extension, query or hash are returned untouched.
create or replace function private.norm_path(p text)
returns text language sql immutable as $$
  select case
    when p is null or p = '' then p
    when p ~ '^https?://' then p
    when p ~ '[?#]' or p ~ '\.[A-Za-z0-9]+$' then p
    when right(p, 1) = '/' then p
    else p || '/'
  end;
$$;

create or replace function private.type_policy(p_type text)
returns public.cms_type_policy language sql stable security definer set search_path = '' as $$
  select * from public.cms_type_policy where content_type = p_type;
$$;

create or replace function private.record_path(p_type text, p_key text)
returns text language sql stable security definer set search_path = '' as $$
  select case when route_prefix is null then null else route_prefix || p_key || '/' end
  from public.cms_type_policy where content_type = p_type;
$$;

create or replace function private.latest_manifest()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select manifest from public.cms_publications order by id desc limit 1), '{}'::jsonb);
$$;

create or replace function private.is_live(p_record_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.latest_manifest() ? p_record_id::text;
$$;

create or replace function private.audit(
  p_action text, p_type text, p_record_id uuid, p_before jsonb, p_after jsonb, p_detail jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.cms_audit_log (actor, action, content_type, record_id, before, after, detail)
  values (private.actor(), p_action, p_type, p_record_id, p_before, p_after, coalesce(p_detail, '{}'::jsonb));
$$;

-- Writes an immutable revision and makes it the record's working copy.
create or replace function private.write_revision(
  p_record_id uuid, p_key text, p_data jsonb, p_sort integer, p_kind text,
  p_note text default '', p_caused_by uuid default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_rev bigint;
  v_type text;
begin
  select content_type into v_type from public.cms_records where id = p_record_id;
  insert into public.cms_revisions (record_id, content_type, record_key, data, sort_order, kind, caused_by_record_id, note, created_by)
  values (p_record_id, v_type, p_key, p_data, p_sort, p_kind, p_caused_by, coalesce(p_note, ''), private.actor())
  returning id into v_rev;
  update public.cms_records
     set current_revision_id = v_rev, record_key = p_key, data = p_data, sort_order = p_sort,
         updated_at = now(), updated_by = private.actor()
   where id = p_record_id;
  return v_rev;
end;
$$;

-- ── Validation ──────────────────────────────────────────────────────────────
create or replace function private.json_type(v jsonb)
returns text language sql immutable as $$ select jsonb_typeof(v); $$;

create or replace function private.validate_record(p_type text, p_key text, p_data jsonb)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_policy public.cms_type_policy := private.type_policy(p_type);
  v_field  text;
  v_spec   public.cms_field_spec;
  v_item   jsonb;
  v_fixed  boolean;
begin
  if v_policy.content_type is null then
    perform private.fail('CM422', format('Unknown content type "%s".', p_type));
  end if;
  if p_key is null or p_key = '' then
    perform private.fail('CM422', 'A key is required.');
  end if;

  -- Service FAQs: an array of {q, a}.
  if p_type = 'service_faqs' then
    if jsonb_typeof(p_data) <> 'array' then
      perform private.fail('CM422', 'Service FAQs must be a list.');
    end if;
    for v_item in select value from jsonb_array_elements(p_data) loop
      if jsonb_typeof(v_item) <> 'object'
         or (select count(*) from jsonb_object_keys(v_item)) <> 2
         or jsonb_typeof(v_item -> 'q') <> 'string' or jsonb_typeof(v_item -> 'a') <> 'string'
         or btrim(v_item ->> 'q') = '' or btrim(v_item ->> 'a') = '' then
        perform private.fail('CM422', 'Every FAQ needs a question and an answer.');
      end if;
    end loop;
    if p_key !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
      perform private.fail('CM422', 'Service key must be lowercase letters, numbers and hyphens.');
    end if;
    return;
  end if;

  if jsonb_typeof(p_data) <> 'object' then
    perform private.fail('CM422', 'Content must be an object.');
  end if;

  -- Known fields only, with the right JSON types; required fields present.
  for v_field in select jsonb_object_keys(p_data) loop
    select * into v_spec from public.cms_field_spec where content_type = p_type and field = v_field;
    if not found then
      perform private.fail('CM422', format('Unknown field "%s" for %s.', v_field, v_policy.label));
    end if;
    if not (private.json_type(p_data -> v_field) = any (v_spec.json_types)) then
      perform private.fail('CM422', format('Field "%s" must be %s.', v_field, array_to_string(v_spec.json_types, ' or ')));
    end if;
    if v_spec.required and jsonb_typeof(p_data -> v_field) = 'string' and btrim(p_data ->> v_field) = '' then
      perform private.fail('CM422', format('Field "%s" can''t be empty.', v_field));
    end if;
  end loop;
  for v_spec in select * from public.cms_field_spec where content_type = p_type and required loop
    if not (p_data ? v_spec.field) then
      perform private.fail('CM422', format('Field "%s" is required.', v_spec.field));
    end if;
  end loop;

  -- The key field must match the record key.
  if v_policy.key_field is not null and p_data ->> v_policy.key_field <> p_key then
    perform private.fail('CM422', 'The slug can only be changed with "Change URL".');
  end if;

  -- Slug-shaped keys.
  if p_type in ('article', 'article_category', 'location', 'focus_page', 'service_details')
     and p_key !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
    perform private.fail('CM422', 'Slugs can only contain lowercase letters, numbers and single hyphens.');
  end if;

  -- Canonical overrides must stay on this site.
  if coalesce(p_data ->> 'canonicalUrl', '') <> ''
     and p_data ->> 'canonicalUrl' !~ '^https://wraptorsdubai\.com/([A-Za-z0-9._~-]+/)*$' then
    perform private.fail('CM422', 'Canonical URL must be a https://wraptorsdubai.com/ page address ending in "/".');
  end if;

  if p_type = 'article' then
    if p_data ->> 'publishDate' !~ '^\d{4}-\d{2}-\d{2}$' or p_data ->> 'updatedDate' !~ '^\d{4}-\d{2}-\d{2}$' then
      perform private.fail('CM422', 'Dates must be written as YYYY-MM-DD.');
    end if;
    for v_item in select value from jsonb_array_elements(p_data -> 'sections') loop
      if jsonb_typeof(v_item) <> 'object' or jsonb_typeof(v_item -> 'heading') <> 'string'
         or jsonb_typeof(v_item -> 'body') <> 'array'
         or exists (select 1 from jsonb_object_keys(v_item) k where k not in ('heading', 'body', 'image', 'imageAlt', 'imageDecorative')) then
        perform private.fail('CM422', 'Each section needs a heading and paragraphs (and optionally one image).');
      end if;
    end loop;
    for v_item in select value from jsonb_array_elements(p_data -> 'faqs') loop
      if jsonb_typeof(v_item -> 'q') <> 'string' or jsonb_typeof(v_item -> 'a') <> 'string' then
        perform private.fail('CM422', 'Every FAQ needs a question and an answer.');
      end if;
    end loop;
    if exists (select 1 from jsonb_array_elements(p_data -> 'relatedArticles') e where jsonb_typeof(e) <> 'string') then
      perform private.fail('CM422', 'Related articles must be article slugs.');
    end if;
    if exists (select 1 from jsonb_array_elements(p_data -> 'relatedArticles') e where e #>> '{}' = p_key) then
      perform private.fail('CM422', 'An article can''t be related to itself.');
    end if;
    if p_key = 'category' then
      perform private.fail('CM422', '"category" is reserved by /learn/category/.');
    end if;
  end if;

  if p_type = 'focus_page' then
    select exists (select 1 from public.cms_fixed_routes where path = '/services/' || p_key || '/') into v_fixed;
    if v_fixed then
      perform private.fail('CM422', format('/services/%s/ is a fixed service page.', p_key));
    end if;
  end if;

  if p_type = 'page_seo' then
    if p_key = '/' or not exists (select 1 from public.cms_fixed_routes where path = p_key) then
      perform private.fail('CM422', 'Page SEO exists only for the fixed service and site pages (homepage SEO stays in code).');
    end if;
  end if;

  if p_type = 'redirect' then
    if p_data ->> 'from' !~ '^/' then
      perform private.fail('CM422', 'The old address must start with "/".');
    end if;
    if p_data ->> 'to' !~ '^(/|https://)' then
      perform private.fail('CM422', 'The new address must start with "/" or "https://".');
    end if;
    if (p_data ->> 'status')::numeric not in (301, 302) then
      perform private.fail('CM422', 'Redirect type must be 301 or 302.');
    end if;
    if p_data ->> 'source' not in ('legacy', 'manual', 'auto') then
      perform private.fail('CM422', 'Unknown redirect source.');
    end if;
    if private.norm_path(p_data ->> 'from') = private.norm_path(p_data ->> 'to') then
      perform private.fail('CM422', 'A redirect can''t point at itself.');
    end if;
    if p_key <> private.norm_path(p_data ->> 'from') then
      perform private.fail('CM422', 'Redirect key must be the normalised old address.');
    end if;
  end if;
end;
$$;

-- Paths of every page that exists in the working copy (plus fixed pages).
create or replace function private.working_page_paths()
returns table (path text) language sql stable security definer set search_path = '' as $$
  select f.path from public.cms_fixed_routes f
  union
  select private.record_path(r.content_type, r.record_key)
  from public.cms_records r
  where r.state in ('draft', 'published') and private.record_path(r.content_type, r.record_key) is not null;
$$;

-- Redirect safety rules: no shadowing of real pages, no unknown targets, no chains.
create or replace function private.check_redirect(p_record_id uuid, p_data jsonb)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_from text := private.norm_path(p_data ->> 'from');
  v_to   text := private.norm_path(p_data ->> 'to');
begin
  if not coalesce((p_data ->> 'active')::boolean, false) then
    return;
  end if;
  if exists (select 1 from private.working_page_paths() w where w.path = v_from) then
    perform private.fail('CM422', format('%s is a page on the site; a redirect from it would never run.', v_from));
  end if;
  if v_to ~ '^/' and v_to !~ '[?#]' and not exists (select 1 from private.working_page_paths() w where w.path = v_to) then
    perform private.fail('CM422', format('%s is not a page on the site.', v_to));
  end if;
  if exists (select 1 from public.cms_records r
             where r.content_type = 'redirect' and r.state in ('draft', 'published') and r.id is distinct from p_record_id
               and (r.data ->> 'active')::boolean and r.record_key = v_to) then
    perform private.fail('CM422', format('%s already redirects elsewhere; point straight at the final page instead.', v_to));
  end if;
  if exists (select 1 from public.cms_records r
             where r.content_type = 'redirect' and r.state in ('draft', 'published') and r.id is distinct from p_record_id
               and (r.data ->> 'active')::boolean and private.norm_path(r.data ->> 'to') = v_from) then
    perform private.fail('CM422', format('Another redirect already points at %s; that would make a chain.', v_from));
  end if;
end;
$$;

-- Records in the working copy that still point at p_record (links, related
-- lists, categories, redirect targets).
create or replace function private.referencing_records(p_record_id uuid)
returns table (id uuid, content_type text, record_key text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_rec  public.cms_records;
  v_path text;
begin
  select * into v_rec from public.cms_records where cms_records.id = p_record_id;
  v_path := private.record_path(v_rec.content_type, v_rec.record_key);
  return query
  select r.id, r.content_type, r.record_key
  from public.cms_records r
  where r.id <> p_record_id and r.state in ('draft', 'published')
    and (
      (v_path is not null and (position(('"' || v_path || '"') in r.data::text) > 0
                               or position(('"' || rtrim(v_path, '/') || '"') in r.data::text) > 0))
      or (v_rec.content_type = 'article' and r.content_type = 'article' and r.data -> 'relatedArticles' ? v_rec.record_key)
      or (v_rec.content_type = 'location' and r.content_type = 'location' and r.data -> 'relatedAreas' ? v_rec.record_key)
      or (v_rec.content_type = 'location' and r.content_type = 'article' and r.data ->> 'relatedGeo' = v_rec.record_key)
      or (v_rec.content_type = 'article_category' and r.content_type = 'article' and r.data ->> 'category' = v_rec.record_key)
    );
end;
$$;

create or replace function private.assert_unreferenced(p_record_id uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_list text;
begin
  select string_agg(format('%s "%s"', t.label, x.record_key), ', ')
    into v_list
    from private.referencing_records(p_record_id) x
    join public.cms_type_policy t on t.content_type = x.content_type;
  if v_list is not null then
    perform private.fail('CM423', 'Still used by: ' || v_list || '. Update those first.');
  end if;
end;
$$;

-- What a seo_editor may change on an existing record.
create or replace function private.assert_editor_changes(p_rec public.cms_records, p_new jsonb, p_new_sort integer)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_policy public.cms_type_policy := private.type_policy(p_rec.content_type);
  v_field  text;
begin
  if p_rec.content_type = 'redirect' and coalesce((p_rec.data ->> 'locked')::boolean, false) then
    perform private.fail('42501', 'Legacy redirects can only be changed by an administrator.');
  end if;
  if p_rec.content_type = 'service_faqs' then
    if jsonb_array_length(p_new) < jsonb_array_length(p_rec.data) then
      perform private.fail('42501', 'Removing an FAQ needs an administrator.');
    end if;
    return;
  end if;
  if p_new_sort <> p_rec.sort_order and not v_policy.editor_can_create then
    perform private.fail('42501', 'Changing the order of these pages needs an administrator.');
  end if;
  for v_field in
    select k from (select jsonb_object_keys(p_rec.data) k union select jsonb_object_keys(p_new)) s
  loop
    if (p_rec.data -> v_field) is distinct from (p_new -> v_field)
       and v_field is distinct from v_policy.key_field
       and v_policy.editor_fields is not null
       and not (v_field = any (v_policy.editor_fields)) then
      perform private.fail('42501', format('"%s" can only be changed by an administrator.', v_field));
    end if;
  end loop;
end;
$$;

create or replace function private.lock_record(p_record_id uuid, p_expected_revision bigint)
returns public.cms_records language plpgsql security definer set search_path = '' as $$
declare
  v_rec public.cms_records;
begin
  select * into v_rec from public.cms_records where id = p_record_id for update;
  if not found or v_rec.state = 'deleted' then
    perform private.fail('CM422', 'This item no longer exists.');
  end if;
  if v_rec.current_revision_id is distinct from p_expected_revision then
    perform private.fail('CM409', 'Someone else saved this item after you opened it. Reload to see their changes.');
  end if;
  return v_rec;
end;
$$;

-- ── Save / create / archive / delete ────────────────────────────────────────
create or replace function public.cms_save(
  p_record_id uuid, p_data jsonb, p_expected_revision bigint, p_sort_order integer default null, p_note text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.require_role('seo_editor');
  v_rec  public.cms_records := private.lock_record(p_record_id, p_expected_revision);
  v_sort integer := coalesce(p_sort_order, v_rec.sort_order);
  v_key  text := v_rec.record_key;
  v_rev  bigint;
begin
  if v_rec.content_type = 'redirect' then
    v_key := private.norm_path(p_data ->> 'from');
  end if;
  if v_role = 'seo_editor' then
    perform private.assert_editor_changes(v_rec, p_data, v_sort);
  end if;
  if v_rec.content_type = 'redirect' and coalesce((v_rec.data ->> 'locked')::boolean, false) then
    perform private.require_fresh_mfa();
  end if;
  perform private.validate_record(v_rec.content_type, v_key, p_data);
  if v_rec.content_type = 'redirect' then
    perform private.check_redirect(v_rec.id, p_data);
  end if;
  if p_data = v_rec.data and v_sort = v_rec.sort_order then
    return jsonb_build_object('id', v_rec.id, 'revisionId', v_rec.current_revision_id, 'changed', false);
  end if;
  if v_key <> v_rec.record_key and exists (
       select 1 from public.cms_records where content_type = v_rec.content_type and record_key = v_key
         and state <> 'deleted' and id <> v_rec.id) then
    perform private.fail('CM422', format('A redirect from %s already exists.', v_key));
  end if;
  v_rev := private.write_revision(v_rec.id, v_key, p_data, v_sort, 'save', p_note);
  perform private.audit('save', v_rec.content_type, v_rec.id, v_rec.data, p_data,
                        jsonb_build_object('revisionId', v_rev, 'note', p_note));
  return jsonb_build_object('id', v_rec.id, 'revisionId', v_rev, 'changed', true);
end;
$$;

create or replace function public.cms_create(
  p_type text, p_data jsonb, p_key text default null, p_sort_order integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role   text := private.require_role('seo_editor');
  v_policy public.cms_type_policy := private.type_policy(p_type);
  v_data   jsonb := p_data;
  v_key    text;
  v_id     uuid;
  v_rev    bigint;
  v_sort   integer;
begin
  if v_policy.content_type is null then
    perform private.fail('CM422', format('Unknown content type "%s".', p_type));
  end if;
  if v_role <> 'admin' and not v_policy.editor_can_create then
    perform private.fail('42501', format('Creating a %s needs an administrator.', lower(v_policy.label)));
  end if;
  if p_type = 'redirect' then
    -- New redirects are always ordinary rules; legacy rows come only from the seed
    -- and auto rows only from URL changes.
    v_data := v_data || jsonb_build_object('source', 'manual', 'locked', false);
    v_key := private.norm_path(v_data ->> 'from');
  elsif v_policy.key_field is not null then
    v_key := v_data ->> v_policy.key_field;
  else
    v_key := p_key;
  end if;
  perform private.validate_record(p_type, v_key, v_data);
  if p_type = 'redirect' then
    perform private.check_redirect(null, v_data);
  end if;
  if exists (select 1 from public.cms_records where content_type = p_type and record_key = v_key and state <> 'deleted') then
    perform private.fail('CM422', format('"%s" is already used.', v_key));
  end if;
  v_sort := coalesce(p_sort_order,
                     (select coalesce(max(sort_order), 0) + 10 from public.cms_records where content_type = p_type));
  insert into public.cms_records (content_type, record_key, data, state, sort_order, created_by, updated_by)
  values (p_type, v_key, v_data, 'draft', v_sort, private.actor(), private.actor())
  returning id into v_id;
  v_rev := private.write_revision(v_id, v_key, v_data, v_sort, 'create');
  perform private.audit('create', p_type, v_id, null, v_data, jsonb_build_object('revisionId', v_rev));
  return jsonb_build_object('id', v_id, 'revisionId', v_rev);
end;
$$;

create or replace function public.cms_archive(p_record_id uuid, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role   text := private.require_role('seo_editor');
  v_rec    public.cms_records := private.lock_record(p_record_id, p_expected_revision);
  v_policy public.cms_type_policy := private.type_policy(v_rec.content_type);
  v_rev    bigint;
begin
  if v_role <> 'admin' and (not v_policy.editor_can_archive
                            or coalesce((v_rec.data ->> 'locked')::boolean, false)) then
    perform private.fail('42501', 'Archiving this item needs an administrator.');
  end if;
  if v_rec.state = 'archived' then
    return jsonb_build_object('id', v_rec.id, 'revisionId', v_rec.current_revision_id, 'changed', false);
  end if;
  perform private.assert_unreferenced(v_rec.id);
  update public.cms_records set state = 'archived' where id = v_rec.id;
  v_rev := private.write_revision(v_rec.id, v_rec.record_key, v_rec.data, v_rec.sort_order, 'archive');
  perform private.audit('archive', v_rec.content_type, v_rec.id, null, null, jsonb_build_object('revisionId', v_rev));
  return jsonb_build_object('id', v_rec.id, 'revisionId', v_rev, 'changed', true);
end;
$$;

create or replace function public.cms_unarchive(p_record_id uuid, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role   text := private.require_role('seo_editor');
  v_rec    public.cms_records := private.lock_record(p_record_id, p_expected_revision);
  v_policy public.cms_type_policy := private.type_policy(v_rec.content_type);
  v_rev    bigint;
begin
  if v_role <> 'admin' and not v_policy.editor_can_archive then
    perform private.fail('42501', 'Restoring this item needs an administrator.');
  end if;
  if v_rec.state <> 'archived' then
    perform private.fail('CM422', 'This item is not archived.');
  end if;
  update public.cms_records
     set state = case when private.is_live(v_rec.id) then 'published' else 'draft' end
   where id = v_rec.id;
  if v_rec.content_type = 'redirect' then
    perform private.check_redirect(v_rec.id, v_rec.data);
  end if;
  v_rev := private.write_revision(v_rec.id, v_rec.record_key, v_rec.data, v_rec.sort_order, 'unarchive');
  perform private.audit('unarchive', v_rec.content_type, v_rec.id, null, null, jsonb_build_object('revisionId', v_rev));
  return jsonb_build_object('id', v_rec.id, 'revisionId', v_rev);
end;
$$;

-- Hard delete keeps a tombstone and every revision, so a snapshot restore can
-- bring the record back.
create or replace function public.cms_delete(p_record_id uuid, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.require_role('admin');
  v_rec  public.cms_records;
  v_rev  bigint;
begin
  perform private.require_fresh_mfa();
  v_rec := private.lock_record(p_record_id, p_expected_revision);
  perform private.assert_unreferenced(v_rec.id);
  update public.cms_records set state = 'deleted' where id = v_rec.id;
  v_rev := private.write_revision(v_rec.id, v_rec.record_key, v_rec.data, v_rec.sort_order, 'delete');
  perform private.audit('delete', v_rec.content_type, v_rec.id, v_rec.data, null, jsonb_build_object('revisionId', v_rev));
  return jsonb_build_object('id', v_rec.id, 'revisionId', v_rev);
end;
$$;

-- ── URL (slug) changes ──────────────────────────────────────────────────────
-- Renames a record, then, in the same transaction:
--   * if it is live: adds a 301 old URL -> new URL (or reuses an archived one),
--   * points existing redirects that targeted the old URL at the new one (no chains),
--   * retires an earlier auto redirect new -> old (renaming back),
--   * updates other records' links and related lists to the new slug.
-- Every touched record gets a revision with caused_by_record_id set, so
-- publishing the renamed record publishes all of it together.
create or replace function private.apply_key_change(p_rec public.cms_records, p_new_key text, p_kind text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_policy   public.cms_type_policy := private.type_policy(p_rec.content_type);
  v_old_key  text := p_rec.record_key;
  v_old_path text := private.record_path(p_rec.content_type, p_rec.record_key);
  v_new_path text := private.record_path(p_rec.content_type, p_new_key);
  v_data     jsonb;
  v_rev      bigint;
  v_redirect public.cms_records;
  v_other    public.cms_records;
  v_new_data jsonb;
  v_rid      uuid;
begin
  if v_policy.route_prefix is null or v_policy.key_field is null then
    perform private.fail('CM422', 'This item has no URL to change.');
  end if;
  if p_new_key = v_old_key then
    return p_rec.current_revision_id;
  end if;
  v_data := jsonb_set(p_rec.data, array[v_policy.key_field], to_jsonb(p_new_key));
  perform private.validate_record(p_rec.content_type, p_new_key, v_data);
  if exists (select 1 from public.cms_records where content_type = p_rec.content_type and record_key = p_new_key
               and state <> 'deleted' and id <> p_rec.id) then
    perform private.fail('CM422', format('"%s" is already used.', p_new_key));
  end if;

  -- An active redirect FROM the new URL: allowed only if it is this record's
  -- own earlier rename (new -> old); that one is retired.
  select * into v_redirect from public.cms_records
   where content_type = 'redirect' and record_key = v_new_path and state in ('draft', 'published')
     and (data ->> 'active')::boolean;
  if found then
    if v_redirect.data ->> 'source' = 'auto' and private.norm_path(v_redirect.data ->> 'to') = v_old_path then
      perform private.write_revision(v_redirect.id, v_redirect.record_key,
                                     v_redirect.data || '{"active": false}'::jsonb,
                                     v_redirect.sort_order, 'reference_update', 'URL renamed back', p_rec.id);
    else
      perform private.fail('CM422', format('%s is currently redirecting elsewhere (see Redirects).', v_new_path));
    end if;
  end if;

  v_rev := private.write_revision(p_rec.id, p_new_key, v_data, p_rec.sort_order, p_kind,
                                  format('URL %s -> %s', v_old_path, v_new_path));

  -- Existing redirects that pointed at the old URL now point at the new one.
  for v_other in
    select * from public.cms_records
     where content_type = 'redirect' and state in ('draft', 'published')
       and private.norm_path(data ->> 'to') = v_old_path and record_key <> v_new_path
  loop
    perform private.write_revision(v_other.id, v_other.record_key,
                                   v_other.data || jsonb_build_object('to', v_new_path),
                                   v_other.sort_order, 'reference_update', 'Target renamed', p_rec.id);
  end loop;

  -- The 301 itself, only when the old URL has actually been public.
  if private.is_live(p_rec.id) then
    select * into v_redirect from public.cms_records
     where content_type = 'redirect' and record_key = v_old_path and state <> 'deleted';
    if found then
      if v_redirect.state = 'archived' then
        update public.cms_records set state = case when private.is_live(v_redirect.id) then 'published' else 'draft' end
         where id = v_redirect.id;
      end if;
      perform private.write_revision(v_redirect.id, v_old_path,
                                     v_redirect.data || jsonb_build_object('to', v_new_path, 'active', true),
                                     v_redirect.sort_order, 'reference_update', 'URL change', p_rec.id);
    else
      insert into public.cms_records (content_type, record_key, data, state, sort_order, created_by, updated_by)
      values ('redirect', v_old_path,
              jsonb_build_object('from', v_old_path, 'to', v_new_path, 'status', 301, 'force', false,
                                 'active', true, 'source', 'auto', 'locked', false),
              'draft',
              (select coalesce(max(sort_order), 0) + 10 from public.cms_records where content_type = 'redirect'),
              private.actor(), private.actor())
      returning id into v_rid;
      perform private.write_revision(v_rid, v_old_path,
                                     (select data from public.cms_records where id = v_rid),
                                     (select sort_order from public.cms_records where id = v_rid),
                                     'create', 'URL change', p_rec.id);
    end if;
  end if;

  -- Other records' links and related lists.
  for v_other in
    select * from public.cms_records
     where state in ('draft', 'published') and id <> p_rec.id and content_type <> 'redirect'
  loop
    v_new_data := replace(replace(v_other.data::text,
                                  '"' || v_old_path || '"', '"' || v_new_path || '"'),
                          '"' || rtrim(v_old_path, '/') || '"', '"' || v_new_path || '"')::jsonb;
    if p_rec.content_type = 'article' and v_other.content_type = 'article' and v_new_data ? 'relatedArticles' then
      v_new_data := jsonb_set(v_new_data, '{relatedArticles}', (
        select coalesce(jsonb_agg(case when e = to_jsonb(v_old_key) then to_jsonb(p_new_key) else e end order by i), '[]'::jsonb)
        from jsonb_array_elements(v_new_data -> 'relatedArticles') with ordinality x(e, i)));
    end if;
    if p_rec.content_type = 'location' and v_other.content_type = 'location' and v_new_data ? 'relatedAreas' then
      v_new_data := jsonb_set(v_new_data, '{relatedAreas}', (
        select coalesce(jsonb_agg(case when e = to_jsonb(v_old_key) then to_jsonb(p_new_key) else e end order by i), '[]'::jsonb)
        from jsonb_array_elements(v_new_data -> 'relatedAreas') with ordinality x(e, i)));
    end if;
    if p_rec.content_type = 'location' and v_other.content_type = 'article' and v_new_data ->> 'relatedGeo' = v_old_key then
      v_new_data := jsonb_set(v_new_data, '{relatedGeo}', to_jsonb(p_new_key));
    end if;
    if p_rec.content_type = 'article_category' and v_other.content_type = 'article' and v_new_data ->> 'category' = v_old_key then
      v_new_data := jsonb_set(v_new_data, '{category}', to_jsonb(p_new_key));
    end if;
    if v_new_data is distinct from v_other.data then
      perform private.write_revision(v_other.id, v_other.record_key, v_new_data, v_other.sort_order,
                                     'reference_update', format('Link to %s updated', v_new_path), p_rec.id);
    end if;
  end loop;

  perform private.audit('slug_change', p_rec.content_type, p_rec.id,
                        jsonb_build_object('key', v_old_key, 'path', v_old_path),
                        jsonb_build_object('key', p_new_key, 'path', v_new_path),
                        jsonb_build_object('revisionId', v_rev, 'redirectCreated', private.is_live(p_rec.id)));
  return v_rev;
end;
$$;

create or replace function public.cms_change_slug(p_record_id uuid, p_new_key text, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role   text := private.require_role('seo_editor');
  v_rec    public.cms_records := private.lock_record(p_record_id, p_expected_revision);
  v_policy public.cms_type_policy := private.type_policy(v_rec.content_type);
  v_rev    bigint;
begin
  if v_role <> 'admin' and not v_policy.editor_can_change_key then
    perform private.fail('42501', 'Changing this URL needs an administrator.');
  end if;
  if v_rec.state not in ('draft', 'published') then
    perform private.fail('CM422', 'Restore this item before changing its URL.');
  end if;
  v_rev := private.apply_key_change(v_rec, p_new_key, 'slug_change');
  return jsonb_build_object('id', v_rec.id, 'revisionId', v_rev);
end;
$$;

-- ── Publishing ──────────────────────────────────────────────────────────────
-- Records whose working copy differs from what is live.
create or replace function public.cms_pending_changes()
returns table (record_id uuid, content_type text, record_key text, state text, change text,
               current_revision_id bigint, live_revision_id bigint, caused_by_record_id uuid, updated_at timestamptz, updated_by text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_manifest jsonb;
begin
  perform private.require_role('seo_editor');
  v_manifest := private.latest_manifest();
  return query
  select r.id, r.content_type, r.record_key, r.state,
         case
           when r.state in ('archived', 'deleted') then 'remove'
           when not (v_manifest ? r.id::text) then 'add'
           else 'update'
         end,
         r.current_revision_id, (v_manifest ->> r.id::text)::bigint, v.caused_by_record_id, r.updated_at, r.updated_by
  from public.cms_records r
  join public.cms_revisions v on v.id = r.current_revision_id
  where (r.state in ('draft', 'published') and (v_manifest ->> r.id::text) is distinct from r.current_revision_id::text)
     or (r.state in ('archived', 'deleted') and v_manifest ? r.id::text)
  order by r.content_type, r.sort_order;
end;
$$;

-- Creates the publish request row for a new publication. Only one build runs
-- at a time: later requests wait as 'queued' and are folded into one follow-up.
create or replace function private.new_publish_request(p_publication_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_in_flight boolean;
  v_id        uuid;
begin
  select exists (select 1 from public.cms_publish_requests where status in ('requested', 'building')) into v_in_flight;
  insert into public.cms_publish_requests (publication_id, status, requested_by)
  values (p_publication_id, case when v_in_flight then 'queued' else 'requested' end, private.actor())
  returning id into v_id;
  update public.cms_publications set publish_request_id = v_id where id = p_publication_id;
  return jsonb_build_object('requestId', v_id, 'publicationId', p_publication_id,
                            'status', case when v_in_flight then 'queued' else 'requested' end,
                            'triggerBuild', not v_in_flight);
end;
$$;

create or replace function private.refresh_live_cache(p_manifest jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.cms_records r
     set published_revision_id = (p_manifest ->> r.id::text)::bigint,
         state = case
                   when r.state = 'draft' and p_manifest ? r.id::text then 'published'
                   when r.state = 'published' and not (p_manifest ? r.id::text) then 'draft'
                   else r.state
                 end
   where r.published_revision_id is distinct from (p_manifest ->> r.id::text)::bigint
      or (r.state = 'draft' and p_manifest ? r.id::text)
      or (r.state = 'published' and not (p_manifest ? r.id::text));
end;
$$;

-- Publish the given records (and everything their URL changes touched), or
-- every pending change when p_record_ids is null.
create or replace function public.cms_request_publish(p_record_ids uuid[] default null, p_note text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role     text := private.require_role('seo_editor');
  v_base     jsonb := private.latest_manifest();
  v_new      jsonb;
  v_selected uuid[];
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

  v_new := v_base;
  select v_new - coalesce(array_agg(r.id::text), '{}') into v_new
    from public.cms_records r where r.id = any (v_selected) and r.state in ('archived', 'deleted');
  select v_new || coalesce(jsonb_object_agg(r.id::text, r.current_revision_id), '{}'::jsonb) into v_new
    from public.cms_records r where r.id = any (v_selected) and r.state in ('draft', 'published');

  -- A double click: the same person publishing the same result seconds later.
  select * into v_last from public.cms_publications order by id desc limit 1;
  if found and v_last.manifest = v_new and v_last.created_by = private.actor()
     and v_last.created_at > now() - make_interval(secs => private.setting_int('publish_repeat_seconds', 10)) then
    return jsonb_build_object('publicationId', v_last.id, 'requestId', v_last.publish_request_id,
                              'status', 'duplicate', 'triggerBuild', false);
  end if;

  insert into public.cms_publications (kind, manifest, note, created_by)
  values ('publish', v_new, coalesce(p_note, ''), private.actor())
  returning id into v_pub;
  perform private.refresh_live_cache(v_new);
  v_req := private.new_publish_request(v_pub);
  perform private.audit('publish', null, null, null, null,
                        jsonb_build_object('publicationId', v_pub, 'records', to_jsonb(v_selected), 'note', p_note) || v_req);
  return v_req;
end;
$$;

-- Called only by the Netlify deploy-event function, which holds the shared
-- secret. Returns the request id of a queued follow-up build, if one is due.
create or replace function public.cms_record_deploy_event(
  p_secret text, p_request_id uuid, p_event text, p_deploy_id text default null, p_error text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_req      public.cms_publish_requests;
  v_followup uuid;
begin
  if p_secret is null or not exists (
       select 1 from private.cms_secrets
        where name = 'deploy_event' and secret_hash = encode(sha256(convert_to(p_secret, 'UTF8')), 'hex')) then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;
  if p_event not in ('building', 'succeeded', 'failed', 'verified') then
    raise exception 'Unknown event %', p_event using errcode = 'CM422';
  end if;
  perform pg_advisory_xact_lock(hashtext('cms_publish'));
  select * into v_req from public.cms_publish_requests where id = p_request_id for update;
  if not found then
    return jsonb_build_object('ignored', true);
  end if;

  if p_event = 'building' then
    update public.cms_publish_requests
       set status = 'building', build_started_at = now(), netlify_deploy_id = coalesce(p_deploy_id, netlify_deploy_id)
     where id = v_req.id and status in ('requested', 'queued');
  elsif p_event = 'succeeded' then
    update public.cms_publish_requests
       set status = 'succeeded', finished_at = now(), netlify_deploy_id = coalesce(p_deploy_id, netlify_deploy_id)
     where id = v_req.id;
    update public.cms_publications set netlify_deploy_id = coalesce(p_deploy_id, netlify_deploy_id)
     where id = v_req.publication_id;
  elsif p_event = 'failed' then
    update public.cms_publish_requests
       set status = 'failed', finished_at = now(), error = left(coalesce(p_error, 'Build failed'), 2000),
           netlify_deploy_id = coalesce(p_deploy_id, netlify_deploy_id)
     where id = v_req.id;
  elsif p_event = 'verified' then
    update public.cms_publish_requests set status = 'verified', verified_at = now() where id = v_req.id;
    update public.cms_publications set live_verified_at = now() where id = v_req.publication_id;
  end if;

  if p_event in ('succeeded', 'failed') then
    -- Fold every waiting request into one follow-up build (the newest
    -- publication already contains all earlier ones).
    select id into v_followup from public.cms_publish_requests where status = 'queued'
     order by requested_at desc limit 1;
    if v_followup is not null then
      update public.cms_publish_requests set status = 'superseded', finished_at = now()
       where status = 'queued' and id <> v_followup;
      update public.cms_publish_requests set status = 'requested' where id = v_followup;
    end if;
  end if;

  insert into public.cms_audit_log (actor, action, detail)
  values ('netlify', 'deploy_event', jsonb_build_object('requestId', p_request_id, 'event', p_event,
                                                       'deployId', p_deploy_id, 'followUpRequestId', v_followup));
  return jsonb_build_object('followUpRequestId', v_followup);
end;
$$;

-- What the build exports: the newest publication only. This is exactly what
-- the live website shows, so it is callable without a login.
create or replace function public.cms_export_published()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_pub     public.cms_publications;
  v_records jsonb;
  v_media   jsonb;
begin
  select * into v_pub from public.cms_publications order by id desc limit 1;
  if not found then
    return jsonb_build_object('publicationId', null, 'records', '[]'::jsonb, 'media', '[]'::jsonb);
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
                            'records', v_records, 'media', v_media);
end;
$$;

-- ── Restore ─────────────────────────────────────────────────────────────────
-- 1. One record back to an earlier revision, as a new draft (URL rules apply).
create or replace function public.cms_restore_revision(p_revision_id bigint, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.require_role('admin');
  v_old  public.cms_revisions;
  v_rec  public.cms_records;
  v_rev  bigint;
begin
  perform private.require_fresh_mfa();
  select * into v_old from public.cms_revisions where id = p_revision_id;
  if not found then
    perform private.fail('CM422', 'That version does not exist.');
  end if;
  select * into v_rec from public.cms_records where id = v_old.record_id for update;
  if v_rec.current_revision_id is distinct from p_expected_revision then
    perform private.fail('CM409', 'Someone else saved this item after you opened it. Reload to see their changes.');
  end if;
  if v_rec.state in ('archived', 'deleted') then
    if exists (select 1 from public.cms_records where content_type = v_rec.content_type and record_key = v_old.record_key
                 and state <> 'deleted' and id <> v_rec.id) then
      perform private.fail('CM422', format('"%s" is now used by another item.', v_old.record_key));
    end if;
    update public.cms_records set state = case when private.is_live(v_rec.id) then 'published' else 'draft' end
     where id = v_rec.id returning * into v_rec;
  end if;
  if v_old.record_key <> v_rec.record_key and private.record_path(v_rec.content_type, v_rec.record_key) is not null then
    perform private.apply_key_change(v_rec, v_old.record_key, 'slug_change');
    select * into v_rec from public.cms_records where id = v_rec.id;
  end if;
  perform private.validate_record(v_rec.content_type, v_old.record_key, v_old.data);
  v_rev := private.write_revision(v_rec.id, v_old.record_key, v_old.data, v_old.sort_order, 'restore',
                                  format('Restored version %s', v_old.id));
  perform private.audit('restore_revision', v_rec.content_type, v_rec.id, v_rec.data, v_old.data,
                        jsonb_build_object('fromRevisionId', v_old.id, 'revisionId', v_rev));
  return jsonb_build_object('id', v_rec.id, 'revisionId', v_rev);
end;
$$;

-- 2. One record's live version rolled back to an earlier PUBLISHED revision,
--    without touching its working copy. The URL must be the one live now;
--    for a version with another URL, restore it as a draft (1.) instead.
create or replace function public.cms_republish_revision(p_revision_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role     text := private.require_role('admin');
  v_old      public.cms_revisions;
  v_base     jsonb;
  v_live_key text;
  v_new      jsonb;
  v_pub      bigint;
  v_req      jsonb;
begin
  perform private.require_fresh_mfa();
  perform pg_advisory_xact_lock(hashtext('cms_publish'));
  select * into v_old from public.cms_revisions where id = p_revision_id;
  if not found or not exists (select 1 from public.cms_publications
                               where (manifest ->> v_old.record_id::text)::bigint = v_old.id) then
    perform private.fail('CM422', 'Only a version that was published before can be put back live.');
  end if;
  v_base := private.latest_manifest();
  select record_key into v_live_key from public.cms_revisions where id = (v_base ->> v_old.record_id::text)::bigint;
  if v_live_key is distinct from v_old.record_key then
    perform private.fail('CM422', 'That version used a different URL. Restore it as a draft instead, then publish.');
  end if;
  v_new := v_base || jsonb_build_object(v_old.record_id::text, v_old.id);
  insert into public.cms_publications (kind, manifest, note, created_by)
  values ('republish_revision', v_new, format('Version %s put back live', v_old.id), private.actor())
  returning id into v_pub;
  perform private.refresh_live_cache(v_new);
  v_req := private.new_publish_request(v_pub);
  perform private.audit('republish_revision', v_old.content_type, v_old.record_id, null, null,
                        jsonb_build_object('revisionId', v_old.id, 'publicationId', v_pub) || v_req);
  return v_req;
end;
$$;

-- 3. The whole site back to an earlier publication.
create or replace function public.cms_restore_publication(p_publication_id bigint, p_keep_newer_drafts boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role      text := private.require_role('admin');
  v_target    public.cms_publications;
  v_conflicts text;
  v_entry     record;
  v_rec       public.cms_records;
  v_old       public.cms_revisions;
  v_pub       bigint;
  v_req       jsonb;
begin
  perform private.require_fresh_mfa();
  perform pg_advisory_xact_lock(hashtext('cms_publish'));
  select * into v_target from public.cms_publications where id = p_publication_id;
  if not found then
    perform private.fail('CM422', 'That publication does not exist.');
  end if;

  -- A key the snapshot needs that another item now uses in the working copy.
  select string_agg(format('%s "%s"', t.label, v.record_key), ', ') into v_conflicts
    from jsonb_each_text(v_target.manifest) m
    join public.cms_revisions v on v.id = m.value::bigint
    join public.cms_records r on r.id = v.record_id
    join public.cms_type_policy t on t.content_type = v.content_type
   where (r.state in ('archived', 'deleted') or not p_keep_newer_drafts)
     and exists (select 1 from public.cms_records o where o.content_type = v.content_type and o.record_key = v.record_key
                   and o.state <> 'deleted' and o.id <> v.record_id
                   and not (v_target.manifest ? o.id::text));
  if v_conflicts is not null then
    perform private.fail('CM422', 'These addresses are now used by other items: ' || v_conflicts || '.');
  end if;

  for v_entry in select key::uuid as record_id, value::bigint as revision_id from jsonb_each_text(v_target.manifest) loop
    select * into v_rec from public.cms_records where id = v_entry.record_id for update;
    select * into v_old from public.cms_revisions where id = v_entry.revision_id;
    if v_rec.state in ('archived', 'deleted') or not p_keep_newer_drafts then
      update public.cms_records set state = 'published' where id = v_rec.id;
      if v_rec.current_revision_id is distinct from v_old.id then
        perform private.write_revision(v_rec.id, v_old.record_key, v_old.data, v_old.sort_order, 'restore',
                                       format('Snapshot %s restored', v_target.id));
      end if;
    end if;
  end loop;

  insert into public.cms_publications (kind, manifest, restored_from_publication_id, note, created_by)
  values ('restore_snapshot', v_target.manifest, v_target.id, format('Restored publication %s', v_target.id), private.actor())
  returning id into v_pub;
  perform private.refresh_live_cache(v_target.manifest);
  v_req := private.new_publish_request(v_pub);
  perform private.audit('restore_snapshot', null, null, null, null,
                        jsonb_build_object('fromPublicationId', v_target.id, 'publicationId', v_pub,
                                           'keepNewerDrafts', p_keep_newer_drafts) || v_req);
  return v_req;
end;
$$;

-- ── Media ───────────────────────────────────────────────────────────────────
create or replace function private.media_key_in_use(p_key text, p_include_history boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.cms_records r
                  where r.state in ('draft', 'published', 'archived')
                    and position(('"' || p_key || '"') in r.data::text) > 0)
      or (p_include_history and exists (
            select 1 from public.cms_publications p, jsonb_each_text(p.manifest) m
              join public.cms_revisions v on v.id = m.value::bigint
             where position(('"' || p_key || '"') in v.data::text) > 0));
$$;

-- Storage delete policy: only files whose media row is already deleted and
-- that no working copy or any past publication refers to.
create or replace function private.media_purgeable(p_storage_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.cms_media m
                  where m.storage_path = p_storage_path and m.deleted_at is not null
                    and not private.media_key_in_use(m.key, true));
$$;

create or replace function public.cms_register_media(
  p_storage_path text, p_original_filename text, p_mime text, p_bytes integer,
  p_width integer default null, p_height integer default null, p_alt_text text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.require_role('seo_editor');
  v_key  text := 'cms-' || left(replace(gen_random_uuid()::text, '-', ''), 10);
  v_id   uuid;
begin
  if not exists (select 1 from storage.objects where bucket_id = 'cms-media' and name = p_storage_path) then
    perform private.fail('CM422', 'Upload the file first.');
  end if;
  insert into public.cms_media (key, storage_path, original_filename, mime, bytes, width, height, alt_text, created_by)
  values (v_key, p_storage_path, coalesce(p_original_filename, ''), p_mime, p_bytes, p_width, p_height,
          coalesce(p_alt_text, ''), private.actor())
  returning id into v_id;
  perform private.audit('media_upload', null, v_id, null,
                        jsonb_build_object('key', v_key, 'storagePath', p_storage_path, 'bytes', p_bytes));
  return jsonb_build_object('id', v_id, 'key', v_key);
end;
$$;

create or replace function public.cms_set_media_alt(p_media_id uuid, p_alt_text text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_role   text := private.require_role('seo_editor');
  v_before text;
begin
  select alt_text into v_before from public.cms_media where id = p_media_id and deleted_at is null;
  if not found then
    perform private.fail('CM422', 'That image no longer exists.');
  end if;
  update public.cms_media set alt_text = coalesce(p_alt_text, '') where id = p_media_id;
  perform private.audit('media_alt', null, p_media_id, to_jsonb(v_before), to_jsonb(p_alt_text));
end;
$$;

create or replace function public.cms_set_image_alt(p_image_key text, p_alt_text text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_role   text := private.require_role('seo_editor');
  v_before text;
begin
  select alt_text into v_before from public.cms_image_alts where image_key = p_image_key;
  insert into public.cms_image_alts (image_key, alt_text, updated_by)
  values (p_image_key, coalesce(p_alt_text, ''), private.actor())
  on conflict (image_key) do update set alt_text = excluded.alt_text, updated_by = excluded.updated_by, updated_at = now();
  perform private.audit('image_alt', null, null, to_jsonb(v_before), to_jsonb(p_alt_text),
                        jsonb_build_object('imageKey', p_image_key));
end;
$$;

create or replace function public.cms_delete_media(p_media_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role  text := private.require_role('admin');
  v_media public.cms_media;
begin
  perform private.require_fresh_mfa();
  select * into v_media from public.cms_media where id = p_media_id and deleted_at is null for update;
  if not found then
    perform private.fail('CM422', 'That image no longer exists.');
  end if;
  if private.media_key_in_use(v_media.key, false) then
    perform private.fail('CM423', 'This image is still used by content. Remove it there first.');
  end if;
  update public.cms_media set deleted_at = now() where id = p_media_id;
  perform private.audit('media_delete', null, p_media_id, to_jsonb(v_media), null);
  -- The file itself can be removed from storage only when no past publication uses it either.
  return jsonb_build_object('fileRemovable', private.media_purgeable(v_media.storage_path),
                            'storagePath', v_media.storage_path);
end;
$$;
