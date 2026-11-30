-- ══ Wraptors CMS 8: service pages ══
--
-- Every service page (/services/<key>/ for the 11 fixed service pages) becomes
-- one editable record: { serviceName, hero, sections: [ {id, type, ...} ] }.
-- The section model is src/data/servicePageSections.js; the two tables below
-- hold the same rules for the database (cms-db.test.mjs checks they agree).
--
-- Rules, enforced on every write of a service page revision (save, create,
-- seed, restore), whoever the caller is:
--   * the hero has its eyebrow, headline and supporting line;
--   * sections have unique ids and known types, and only the fields their
--     layout uses; lists tied to photos/icons keep their length;
--   * every built-in section of the page is present (hide, never remove);
--   * added sections (ids "c-…") are of an addable type.
-- Additionally an SEO editor cannot hide or show sections (administrators
-- can), and nobody can archive, delete or re-address a service page.
--
-- Nothing here changes any existing record or the live website. Run it, then
-- seed the service pages: node scripts/cms-seed.mjs --target <env> --yes
-- (adds only the new records, as one new publication).

-- ── Type, fields, export floor ──────────────────────────────────────────────
insert into public.cms_type_policy
  (content_type, label, route_prefix, key_field, editor_fields, editor_can_create, editor_can_archive, editor_can_change_key)
values ('service_page', 'Service page', '/services/', null, null, false, false, false)
on conflict (content_type) do nothing;

insert into public.cms_field_spec (content_type, field, json_types, required) values
  ('service_page', 'serviceName', '{string}', true),
  ('service_page', 'hero', '{object}', true),
  ('service_page', 'sections', '{array}', true)
on conflict do nothing;

update private.cms_settings set value = value || '{"service_page": 11}'::jsonb
 where key = 'export_min_counts' and not (value ? 'service_page');

-- ── Section model ───────────────────────────────────────────────────────────
create table if not exists private.cms_section_types (
  section_type text primary key,
  addable      boolean not null,
  fields       jsonb not null            -- { field: kind } (text, textarea, tags, alts, list, blocks)
);
create table if not exists private.cms_builtin_sections (
  page_key     text not null,
  section_id   text not null,
  section_type text not null references private.cms_section_types (section_type),
  position     integer not null,
  fields       text[],                   -- the fields this layout uses (null: all of the type's)
  counts       jsonb not null default '{}'::jsonb,  -- { field: exact list length }
  primary key (page_key, section_id)
);
alter table private.cms_section_types enable row level security;
alter table private.cms_builtin_sections enable row level security;
revoke all on table private.cms_section_types from public, anon, authenticated;
revoke all on table private.cms_builtin_sections from public, anon, authenticated;

-- Generated from src/data/servicePageSections.js (SECTION_TYPES, SERVICE_PAGE_DEFS).
insert into private.cms_section_types (section_type, addable, fields) values
  ('content', true, '{"eyebrow": "text", "heading": "text", "blocks": "blocks"}'),
  ('intro', true, '{"kicker": "text", "statement": "text", "description": "textarea", "options": "tags"}'),
  ('process', true, '{"eyebrow": "text", "heading": "text", "steps": "list"}'),
  ('textBreak', false, '{"heading": "textarea", "text": "textarea"}'),
  ('benefits', false, '{"heading": "text", "items": "list"}'),
  ('cards', false, '{"eyebrow": "text", "heading": "text", "items": "list"}'),
  ('imageBanner', false, '{"text": "textarea", "imageAlt": "text"}'),
  ('imagePair', false, '{"text": "text", "imageAlts": "alts"}'),
  ('gallery', false, '{"eyebrow": "text", "caption": "text", "detail": "text", "imageAlts": "alts"}'),
  ('captionedGallery', false, '{"eyebrow": "text", "heading": "text", "text": "text", "items": "list"}'),
  ('featuredProject', false, '{"label": "text", "title": "text", "imageAlts": "alts"}'),
  ('beforeAfter', false, '{"eyebrow": "text", "heading": "text", "imageAlts": "alts"}'),
  ('widget', false, '{"eyebrow": "text", "heading": "text", "text": "textarea", "note": "text"}'),
  ('coverageExplorer', false, '{"eyebrow": "text", "heading": "text", "text": "textarea", "ctaLabel": "text", "zones": "list"}'),
  ('filmLayers', false, '{"eyebrow": "text", "heading": "textarea", "text": "textarea", "layers": "list"}'),
  ('cta', false, '{"eyebrow": "text", "heading": "text", "text": "textarea", "buttonLabel": "text"}'),
  ('details', false, '{}'),
  ('quote', false, '{"title": "text", "subtitle": "text"}'),
  ('aftercare', false, '{"eyebrow": "text", "heading": "text", "text": "textarea"}'),
  ('faq', false, '{"eyebrow": "text", "heading": "text"}'),
  ('insights', false, '{"eyebrow": "text", "heading": "text"}')
on conflict do nothing;

insert into private.cms_builtin_sections (page_key, section_id, section_type, position, fields, counts) values
  ('wraps', 'intro', 'intro', 1, null, '{}'),
  ('wraps', 'photo-break', 'imageBanner', 2, null, '{}'),
  ('wraps', 'brand', 'textBreak', 3, null, '{}'),
  ('wraps', 'mclaren', 'gallery', 4, array['eyebrow', 'caption', 'detail', 'imageAlts'], '{"imageAlts":4}'),
  ('wraps', 'commercial-intro', 'intro', 5, null, '{}'),
  ('wraps', 'commercial', 'gallery', 6, array['imageAlts'], '{"imageAlts":5}'),
  ('wraps', 'process', 'process', 7, null, '{}'),
  ('wraps', 'g-wagon', 'imagePair', 8, null, '{"imageAlts":2}'),
  ('wraps', 'details', 'details', 9, null, '{}'),
  ('wraps', 'quote', 'quote', 10, null, '{}'),
  ('wraps', 'aftercare', 'aftercare', 11, null, '{}'),
  ('wraps', 'faq', 'faq', 12, null, '{}'),
  ('wraps', 'insights', 'insights', 13, null, '{}'),
  ('starlight', 'preview', 'widget', 1, array['eyebrow', 'heading', 'text'], '{}'),
  ('starlight', 'intro', 'intro', 2, null, '{}'),
  ('starlight', 'before-after', 'beforeAfter', 3, null, '{"imageAlts":2}'),
  ('starlight', 'gallery', 'captionedGallery', 4, null, '{"items":4}'),
  ('starlight', 'editorial', 'imageBanner', 5, null, '{}'),
  ('starlight', 'details', 'details', 6, null, '{}'),
  ('starlight', 'quote', 'quote', 7, null, '{}'),
  ('starlight', 'faq', 'faq', 8, null, '{}'),
  ('ppf', 'intro', 'intro', 1, null, '{}'),
  ('ppf', 'coverage', 'coverageExplorer', 2, null, '{"zones":6}'),
  ('ppf', 'layers', 'filmLayers', 3, null, '{"layers":4}'),
  ('ppf', 'explainer', 'imageBanner', 4, array['imageAlt'], '{}'),
  ('ppf', 'benefits', 'cards', 5, null, '{"items":4}'),
  ('ppf', 'colour-ppf', 'intro', 6, null, '{}'),
  ('ppf', 'gallery', 'captionedGallery', 7, array['heading', 'text', 'items'], '{"items":4}'),
  ('ppf', 'details', 'details', 8, null, '{}'),
  ('ppf', 'quote', 'quote', 9, null, '{}'),
  ('ppf', 'aftercare', 'aftercare', 10, null, '{}'),
  ('ppf', 'faq', 'faq', 11, null, '{}'),
  ('ppf', 'insights', 'insights', 12, null, '{}'),
  ('ppf', 'final-cta', 'cta', 13, null, '{}'),
  ('tint', 'intro', 'intro', 1, null, '{}'),
  ('tint', 'compare', 'widget', 2, null, '{}'),
  ('tint', 'ceramic-tint', 'textBreak', 3, null, '{}'),
  ('tint', 'showcase', 'imagePair', 4, null, '{"imageAlts":2}'),
  ('tint', 'details', 'details', 5, null, '{}'),
  ('tint', 'quote', 'quote', 6, null, '{}'),
  ('tint', 'car-pair', 'imagePair', 7, array['imageAlts'], '{"imageAlts":2}'),
  ('tint', 'aftercare', 'aftercare', 8, null, '{}'),
  ('tint', 'faq', 'faq', 9, null, '{}'),
  ('tint', 'insights', 'insights', 10, null, '{}'),
  ('ceramic', 'intro', 'intro', 1, null, '{}'),
  ('ceramic', 'intro-image', 'imageBanner', 2, null, '{}'),
  ('ceramic', 'benefits', 'benefits', 3, null, '{}'),
  ('ceramic', 'gallery', 'gallery', 4, array['eyebrow', 'caption', 'imageAlts'], '{"imageAlts":3}'),
  ('ceramic', 'process', 'process', 5, null, '{}'),
  ('ceramic', 'split-banner', 'imagePair', 6, null, '{"imageAlts":2}'),
  ('ceramic', 'details', 'details', 7, null, '{}'),
  ('ceramic', 'quote', 'quote', 8, null, '{}'),
  ('ceramic', 'aftercare', 'aftercare', 9, null, '{}'),
  ('ceramic', 'faq', 'faq', 10, null, '{}'),
  ('ceramic', 'insights', 'insights', 11, null, '{}'),
  ('custom-builds', 'intro', 'intro', 1, null, '{}'),
  ('custom-builds', 'gallery', 'gallery', 2, array['eyebrow', 'caption', 'imageAlts'], '{"imageAlts":3}'),
  ('custom-builds', 'mid-section', 'textBreak', 3, null, '{}'),
  ('custom-builds', 'featured', 'featuredProject', 4, null, '{"imageAlts":5}'),
  ('custom-builds', 'gallery-2', 'gallery', 5, array['eyebrow', 'caption', 'imageAlts'], '{"imageAlts":3}'),
  ('custom-builds', 'quote', 'quote', 6, null, '{}'),
  ('custom-builds', 'faq', 'faq', 7, null, '{}'),
  ('custom-builds', 'insights', 'insights', 8, null, '{}'),
  ('detailing', 'intro', 'intro', 1, null, '{}'),
  ('detailing', 'benefits', 'benefits', 2, null, '{}'),
  ('detailing', 'process', 'process', 3, null, '{}'),
  ('detailing', 'quote', 'quote', 4, null, '{}'),
  ('detailing', 'faq', 'faq', 5, null, '{}'),
  ('detailing', 'insights', 'insights', 6, null, '{}'),
  ('custom-interiors', 'intro', 'intro', 1, null, '{}'),
  ('custom-interiors', 'benefits', 'benefits', 2, null, '{}'),
  ('custom-interiors', 'process', 'process', 3, null, '{}'),
  ('custom-interiors', 'quote', 'quote', 4, null, '{}'),
  ('custom-interiors', 'faq', 'faq', 5, null, '{}'),
  ('stripes-decals', 'intro', 'intro', 1, null, '{}'),
  ('stripes-decals', 'benefits', 'benefits', 2, null, '{}'),
  ('stripes-decals', 'process', 'process', 3, null, '{}'),
  ('stripes-decals', 'quote', 'quote', 4, null, '{}'),
  ('stripes-decals', 'faq', 'faq', 5, null, '{}'),
  ('stripes-decals', 'insights', 'insights', 6, null, '{}'),
  ('caliper-painting', 'intro', 'intro', 1, null, '{}'),
  ('caliper-painting', 'benefits', 'benefits', 2, null, '{}'),
  ('caliper-painting', 'process', 'process', 3, null, '{}'),
  ('caliper-painting', 'quote', 'quote', 4, null, '{}'),
  ('caliper-painting', 'faq', 'faq', 5, null, '{}'),
  ('wheel-painting', 'intro', 'intro', 1, null, '{}'),
  ('wheel-painting', 'benefits', 'benefits', 2, null, '{}'),
  ('wheel-painting', 'process', 'process', 3, null, '{}'),
  ('wheel-painting', 'quote', 'quote', 4, null, '{}'),
  ('wheel-painting', 'faq', 'faq', 5, null, '{}')
on conflict do nothing;

-- ── Validation ──────────────────────────────────────────────────────────────
create or replace function private.validate_service_page(p_key text, p_data jsonb)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_hero    jsonb := p_data -> 'hero';
  v_sec     jsonb;
  v_type    private.cms_section_types;
  v_builtin private.cms_builtin_sections;
  v_id      text;
  v_ids     text[] := '{}';
  v_k       text;
  v_kind    text;
  v_val     jsonb;
  v_allowed text[];
  v_missing text;
  v_n       integer := 0;
begin
  if not exists (select 1 from private.cms_builtin_sections where page_key = p_key)
     or not exists (select 1 from public.cms_fixed_routes where path = '/services/' || p_key || '/') then
    perform private.fail('CM422', format('"%s" is not a service page.', p_key));
  end if;

  if jsonb_typeof(v_hero) is distinct from 'object' then
    perform private.fail('CM422', 'The hero is missing.');
  end if;
  for v_k in select jsonb_object_keys(v_hero) loop
    if v_k not in ('eyebrow', 'headline', 'supportingLine', 'description', 'imageAlt') then
      perform private.fail('CM422', format('Unknown hero field "%s".', v_k));
    end if;
    if jsonb_typeof(v_hero -> v_k) <> 'string' then
      perform private.fail('CM422', format('Hero field "%s" must be text.', v_k));
    end if;
  end loop;
  foreach v_k in array array['eyebrow', 'headline', 'supportingLine'] loop
    if coalesce(btrim(v_hero ->> v_k), '') = '' then
      perform private.fail('CM422', format('The hero %s can''t be empty.', v_k));
    end if;
  end loop;

  for v_sec in select value from jsonb_array_elements(p_data -> 'sections') loop
    v_n := v_n + 1;
    if jsonb_typeof(v_sec) <> 'object' then
      perform private.fail('CM422', format('Section %s must be an object.', v_n));
    end if;
    v_id := v_sec ->> 'id';
    if jsonb_typeof(v_sec -> 'id') is distinct from 'string' or v_id !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
      perform private.fail('CM422', format('Section %s needs an id of lowercase letters, numbers and hyphens.', v_n));
    end if;
    if v_id = any (v_ids) then
      perform private.fail('CM422', format('Section id "%s" is used twice.', v_id));
    end if;
    v_ids := v_ids || v_id;
    select * into v_type from private.cms_section_types where section_type = v_sec ->> 'type';
    if not found then
      perform private.fail('CM422', format('Section "%s" has an unknown type.', v_id));
    end if;
    if v_sec ? 'hidden' and jsonb_typeof(v_sec -> 'hidden') <> 'boolean' then
      perform private.fail('CM422', format('Section "%s": "hidden" must be true or false.', v_id));
    end if;

    v_builtin := null;
    if v_id like 'c-%' then
      if not v_type.addable then
        perform private.fail('CM422', format('A "%s" section can''t be added to a page.', v_type.section_type));
      end if;
    else
      select * into v_builtin from private.cms_builtin_sections where page_key = p_key and section_id = v_id;
      if not found then
        perform private.fail('CM422', format('"%s" is not a section of this page (added sections have ids starting "c-").', v_id));
      end if;
      if v_builtin.section_type <> v_type.section_type then
        perform private.fail('CM422', format('Section "%s" must stay a "%s" section.', v_id, v_builtin.section_type));
      end if;
    end if;

    select coalesce(array_agg(k), '{}') into v_allowed
      from jsonb_object_keys(v_type.fields) k
     where v_builtin.fields is null or k = any (v_builtin.fields);
    for v_k in select jsonb_object_keys(v_sec) loop
      continue when v_k in ('id', 'type', 'hidden');
      if not (v_k = any (v_allowed)) then
        perform private.fail('CM422', format('Section "%s" has an unknown field "%s".', v_id, v_k));
      end if;
      v_kind := v_type.fields ->> v_k;
      v_val := v_sec -> v_k;
      if (v_kind in ('text', 'textarea') and jsonb_typeof(v_val) <> 'string')
         or (v_kind in ('tags', 'alts') and (jsonb_typeof(v_val) <> 'array'
             or exists (select 1 from jsonb_array_elements(v_val) e where jsonb_typeof(e) <> 'string')))
         or (v_kind = 'list' and (jsonb_typeof(v_val) <> 'array'
             or exists (select 1 from jsonb_array_elements(v_val) e where jsonb_typeof(e) <> 'object')))
         or (v_kind = 'blocks' and (jsonb_typeof(v_val) <> 'array'
             or exists (select 1 from jsonb_array_elements(v_val) e
                         where jsonb_typeof(e) <> 'object'
                            or coalesce(e ->> 'kind', '') not in ('paragraph', 'subheading', 'list', 'image', 'links')))) then
        perform private.fail('CM422', format('Section "%s": "%s" has the wrong form.', v_id, v_k));
      end if;
    end loop;

    if v_builtin.section_id is not null then
      for v_k, v_val in select key, value from jsonb_each(v_builtin.counts) loop
        if jsonb_typeof(v_sec -> v_k) is distinct from 'array'
           or jsonb_array_length(v_sec -> v_k) <> (v_val #>> '{}')::integer then
          perform private.fail('CM422', format('Section "%s": "%s" must keep exactly %s entries.', v_id, v_k, v_val #>> '{}'));
        end if;
      end loop;
    end if;
  end loop;

  select string_agg(b.section_id, ', ' order by b.position) into v_missing
    from private.cms_builtin_sections b
   where b.page_key = p_key and not (b.section_id = any (v_ids));
  if v_missing is not null then
    perform private.fail('CM422', format('Built-in sections can''t be removed (hide them instead): %s.', v_missing));
  end if;
end;
$$;

-- What an SEO editor may not do on a service page: hide or show a section.
create or replace function private.assert_service_page_editor(p_old jsonb, p_new jsonb)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_id text;
begin
  select s ->> 'id' into v_id
    from jsonb_array_elements(p_new -> 'sections') s
   where coalesce((s ->> 'hidden')::boolean, false) is distinct from coalesce((
           select (o ->> 'hidden')::boolean from jsonb_array_elements(p_old -> 'sections') o
            where o ->> 'id' = s ->> 'id'), false)
   limit 1;
  if v_id is not null then
    perform private.fail('42501', 'Hiding or showing a section needs an administrator.');
  end if;
end;
$$;

-- Runs before every revision of a service page is written. The record row
-- still holds the previous working copy at this point (write_revision inserts
-- the revision first), which the editor rules compare against.
create or replace function private.service_page_revision_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
begin
  perform private.validate_service_page(new.record_key, new.data);
  if private.cms_role() = 'seo_editor' then
    select data into v_old from public.cms_records where id = new.record_id;
    perform private.assert_service_page_editor(coalesce(v_old, '{}'::jsonb), new.data);
  end if;
  return new;
end;
$$;
drop trigger if exists cms_revisions_service_page on public.cms_revisions;
create trigger cms_revisions_service_page before insert on public.cms_revisions
  for each row when (new.content_type = 'service_page') execute function private.service_page_revision_guard();

-- Service pages are fixed pages: never archived, deleted or re-addressed.
create or replace function private.service_page_record_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.state in ('archived', 'deleted') then
    perform private.fail('CM422', 'Service pages can''t be archived or deleted. Hide the sections you don''t want instead.');
  end if;
  if new.record_key <> old.record_key then
    perform private.fail('CM422', 'A service page''s address can''t change.');
  end if;
  return new;
end;
$$;
drop trigger if exists cms_records_service_page on public.cms_records;
create trigger cms_records_service_page before update on public.cms_records
  for each row when (old.content_type = 'service_page') execute function private.service_page_record_guard();

-- A full-site restore to a snapshot taken before the service pages were in
-- the CMS would leave the build without them (and the build would refuse to
-- run). Refuse it up front with a clear message instead.
create or replace function private.service_page_publication_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'restore_snapshot' and exists (
       select 1 from public.cms_records r
        where r.content_type = 'service_page' and r.state <> 'deleted' and not (new.manifest ? r.id::text)) then
    perform private.fail('CM422', 'That snapshot is from before the service pages were in the CMS, so the website can''t be built from it. Restore a later publication.');
  end if;
  return new;
end;
$$;
drop trigger if exists cms_publications_service_page on public.cms_publications;
create trigger cms_publications_service_page before insert on public.cms_publications
  for each row execute function private.service_page_publication_guard();

-- Titles in lists and the activity log.
create or replace function private.record_title(p_type text, p_key text, p_data jsonb)
returns text language sql immutable as $$
  select coalesce(
    case p_type
      when 'article' then p_data ->> 'title'
      when 'article_category' then p_data ->> 'label'
      when 'location' then p_data ->> 'locationName'
      when 'focus_page' then p_data ->> 'serviceName'
      when 'service_details' then p_data ->> 'serviceName'
      when 'service_page' then p_data ->> 'serviceName'
      when 'redirect' then (p_data ->> 'from') || ' → ' || (p_data ->> 'to')
      else null
    end, p_key);
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'private.validate_service_page(text, jsonb)', 'private.assert_service_page_editor(jsonb, jsonb)',
    'private.service_page_revision_guard()', 'private.service_page_record_guard()',
    'private.service_page_publication_guard()', 'private.record_title(text, text, jsonb)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
