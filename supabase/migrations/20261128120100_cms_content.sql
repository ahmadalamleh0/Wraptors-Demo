-- ══ Wraptors CMS 2/4: content, revisions, publications, audit, media ══
--
-- One table holds every editable record. `data` is the record in exactly the
-- shape the website's data modules use (src/data/*.js, camelCase keys), so the
-- build-time export can hand it to the existing components unchanged.
--
-- Working copy vs live:
--   * Saving writes a new immutable revision and moves current_revision_id.
--   * Nothing is live until it is published. A publication is a complete
--     manifest {record_id: revision_id} of everything live; the build exports
--     the newest publication only (cms_export_published). Drafts, archives and
--     deletions therefore reach the website only through a publish.
-- Direct writes are revoked from every API role: all changes go through the
-- RPCs in 3/4, which check the role, validate, and write revision + audit.

-- ── Per-type rules ──────────────────────────────────────────────────────────
create table if not exists public.cms_type_policy (
  content_type          text primary key,
  label                 text not null,
  route_prefix          text,            -- public URL = route_prefix || key || '/'
  key_field             text,            -- data field that must equal record_key (null: key not in data)
  editor_fields         text[],          -- fields seo_editor may change; null = every field except key_field
  editor_can_create     boolean not null default false,
  editor_can_archive    boolean not null default false,
  editor_can_change_key boolean not null default false
);

insert into public.cms_type_policy
  (content_type, label, route_prefix, key_field, editor_fields, editor_can_create, editor_can_archive, editor_can_change_key)
values
  ('article', 'Article', '/learn/', 'slug', null, true, true, true),
  ('article_category', 'Article category', '/learn/category/', 'slug', array['label'], false, false, false),
  ('location', 'Location', '/areas/', 'slug',
    array['locationName','primaryKeyword','secondaryKeywords','seoTitle','metaDescription','h1','eyebrow','heroCopy',
          'localAngleHeading','localAngle','trustHeading','services','whyWraptorsLocal','faqs','relatedAreas',
          'canonicalUrl','ogTitle','ogDescription','noindex'],
    false, false, false),
  ('focus_page', 'Focus service page', '/services/', 'slug',
    array['seoTitle','metaDescription','serviceName','eyebrow','headline','supportingLine','intro','sections',
          'process','faqs','disclaimer','published','canonicalUrl','ogTitle','ogDescription','noindex'],
    false, false, false),
  ('service_details', 'Service "in Dubai" section', null, null,
    array['serviceName','eyebrow','heading','lead','items','links'], false, false, false),
  ('service_faqs', 'Service FAQs', null, null, null, false, false, false),
  ('page_seo', 'Page SEO', null, null, array['title','description'], false, false, false),
  ('redirect', 'Redirect', null, null, array['from','to','status','active'], true, true, false)
on conflict (content_type) do nothing;

-- Top-level fields each type may carry, their JSON types and whether required.
-- Derived from the current content in src/data (2026-11-28) plus the new
-- optional SEO fields approved in the plan. Unknown fields are rejected.
create table if not exists public.cms_field_spec (
  content_type text not null references public.cms_type_policy (content_type),
  field        text not null,
  json_types   text[] not null,
  required     boolean not null,
  primary key (content_type, field)
);

insert into public.cms_field_spec (content_type, field, json_types, required) values
  ('article','title','{string}',true), ('article','slug','{string}',true), ('article','category','{string}',true),
  ('article','relatedService','{string}',true), ('article','seoTitle','{string}',true),
  ('article','metaDescription','{string}',true), ('article','excerpt','{string}',true),
  ('article','heroImageKey','{string}',true), ('article','publishDate','{string}',true),
  ('article','updatedDate','{string}',true), ('article','featured','{boolean}',true), ('article','intro','{string}',true),
  ('article','sections','{array}',true), ('article','faqs','{array}',true), ('article','relatedArticles','{array}',true),
  ('article','relatedGeo','{string}',true), ('article','alsoSee','{array}',false),
  ('article','canonicalUrl','{string}',false), ('article','ogTitle','{string}',false),
  ('article','ogDescription','{string}',false), ('article','ogImageKey','{string}',false),
  ('article','noindex','{boolean}',false), ('article','heroImageAlt','{string}',false),

  ('article_category','slug','{string}',true), ('article_category','label','{string}',true),
  ('article_category','relatedService','{string}',true),

  ('location','locationName','{string}',true), ('location','slug','{string}',true),
  ('location','isPhysicalStudio','{boolean}',true), ('location','primaryKeyword','{string}',true),
  ('location','secondaryKeywords','{array}',true), ('location','seoTitle','{string}',true),
  ('location','metaDescription','{string}',true), ('location','h1','{string}',true), ('location','eyebrow','{string}',true),
  ('location','heroCopy','{array}',true), ('location','localAngleHeading','{string}',true),
  ('location','localAngle','{array}',true), ('location','trustHeading','{string}',true),
  ('location','services','{array}',true), ('location','whyWraptorsLocal','{object}',true), ('location','faqs','{array}',true),
  ('location','relatedAreas','{array}',true), ('location','featuredOnHomepage','{boolean}',true),
  ('location','homepageDisplayOrder','{null,number}',true),
  ('location','canonicalUrl','{string}',false), ('location','ogTitle','{string}',false),
  ('location','ogDescription','{string}',false), ('location','noindex','{boolean}',false),

  ('focus_page','slug','{string}',true), ('focus_page','published','{boolean}',true), ('focus_page','parent','{object}',true),
  ('focus_page','quoteService','{string}',true), ('focus_page','seoTitle','{string}',true),
  ('focus_page','metaDescription','{string}',true), ('focus_page','serviceName','{string}',true),
  ('focus_page','eyebrow','{string}',true), ('focus_page','headline','{string}',true),
  ('focus_page','supportingLine','{string}',true), ('focus_page','intro','{object}',true),
  ('focus_page','sections','{array}',true), ('focus_page','process','{object}',false), ('focus_page','faqs','{array}',true),
  ('focus_page','disclaimer','{string}',false), ('focus_page','heroMedia','{string}',false),
  ('focus_page','canonicalUrl','{string}',false), ('focus_page','ogTitle','{string}',false),
  ('focus_page','ogDescription','{string}',false), ('focus_page','noindex','{boolean}',false),

  ('service_details','serviceName','{string}',true), ('service_details','projects','{array}',false),
  ('service_details','path','{string}',true), ('service_details','eyebrow','{string}',true),
  ('service_details','heading','{string}',true), ('service_details','lead','{string}',true),
  ('service_details','items','{array}',true), ('service_details','links','{array}',true),

  ('page_seo','title','{string}',true), ('page_seo','description','{string}',true),

  ('redirect','from','{string}',true), ('redirect','to','{string}',true), ('redirect','status','{number}',true),
  ('redirect','force','{boolean}',true), ('redirect','active','{boolean}',true), ('redirect','source','{string}',true),
  ('redirect','locked','{boolean}',true)
on conflict do nothing;
-- service_faqs data is an array of {q, a}; validated in private.cms_validate.

-- Public routes that are not CMS records (fixed pages), for redirect-target
-- and link validation. Trailing-slash form, as Netlify serves them.
create table if not exists public.cms_fixed_routes (
  path text primary key check (path ~ '^/([a-z0-9-]+/)*$')
);
insert into public.cms_fixed_routes (path) values
  ('/'), ('/about/'), ('/book/'), ('/franchise/'), ('/learn/'),
  ('/services/wraps/'), ('/services/ceramic/'), ('/services/tint/'), ('/services/starlight/'), ('/services/ppf/'),
  ('/services/custom-builds/'), ('/services/detailing/'), ('/services/custom-interiors/'),
  ('/services/stripes-decals/'), ('/services/caliper-painting/'), ('/services/wheel-painting/')
on conflict do nothing;

-- ── Records ─────────────────────────────────────────────────────────────────
create table if not exists public.cms_records (
  id                    uuid primary key default gen_random_uuid(),
  content_type          text not null references public.cms_type_policy (content_type),
  record_key            text not null,
  data                  jsonb not null,
  state                 text not null default 'draft' check (state in ('draft', 'published', 'archived', 'deleted')),
  sort_order            integer not null default 0,
  current_revision_id   bigint,
  published_revision_id bigint,     -- cache of the newest publication's revision for this record
  created_at            timestamptz not null default now(),
  created_by            text not null default '',
  updated_at            timestamptz not null default now(),
  updated_by            text not null default ''
);
create unique index if not exists cms_records_type_key_live
  on public.cms_records (content_type, record_key) where state <> 'deleted';
create index if not exists cms_records_type_sort on public.cms_records (content_type, sort_order);

-- Immutable history. Every save, restore and seed adds one row.
create table if not exists public.cms_revisions (
  id                  bigserial primary key,
  record_id           uuid not null references public.cms_records (id),
  content_type        text not null,
  record_key          text not null,
  data                jsonb not null,
  sort_order          integer not null default 0,
  kind                text not null check (kind in ('seed', 'create', 'save', 'slug_change', 'reference_update',
                                                     'restore', 'archive', 'unarchive', 'delete')),
  caused_by_record_id uuid,          -- set when this revision was made because another record changed (slug change)
  note                text not null default '',
  created_by          text not null default '',
  created_at          timestamptz not null default now()
);
create index if not exists cms_revisions_record on public.cms_revisions (record_id, id desc);

alter table public.cms_records
  drop constraint if exists cms_records_current_revision_fk,
  add constraint cms_records_current_revision_fk foreign key (current_revision_id) references public.cms_revisions (id);

-- Complete snapshot of what is live after each publish or restore.
create table if not exists public.cms_publications (
  id                           bigserial primary key,
  kind                         text not null check (kind in ('seed', 'publish', 'republish_revision', 'restore_snapshot')),
  manifest                     jsonb not null,   -- { "<record uuid>": <revision id>, ... }
  restored_from_publication_id bigint references public.cms_publications (id),
  publish_request_id           uuid,
  netlify_deploy_id            text,
  live_verified_at             timestamptz,
  note                         text not null default '',
  created_by                   text not null default '',
  created_at                   timestamptz not null default now()
);

create table if not exists public.cms_publish_requests (
  id                uuid primary key default gen_random_uuid(),
  publication_id    bigint not null references public.cms_publications (id),
  status            text not null check (status in ('requested', 'queued', 'building', 'succeeded',
                                                    'verified', 'failed', 'superseded')),
  requested_by      text not null,
  requested_at      timestamptz not null default now(),
  build_started_at  timestamptz,
  finished_at       timestamptz,
  netlify_deploy_id text,
  error             text,
  verified_at       timestamptz
);
create index if not exists cms_publish_requests_status on public.cms_publish_requests (status, requested_at);

-- Append-only audit trail.
create table if not exists public.cms_audit_log (
  id           bigserial primary key,
  at           timestamptz not null default now(),
  actor        text not null,
  action       text not null,
  content_type text,
  record_id    uuid,
  before       jsonb,
  after        jsonb,
  detail       jsonb not null default '{}'::jsonb
);
create index if not exists cms_audit_log_at on public.cms_audit_log (at desc);
create index if not exists cms_audit_log_record on public.cms_audit_log (record_id, at desc);

-- ── Media ───────────────────────────────────────────────────────────────────
-- Uploaded images. Content refers to them by `key` (never by URL); the build
-- downloads published-referenced files into the normal image pipeline.
create table if not exists public.cms_media (
  id                uuid primary key default gen_random_uuid(),
  key               text not null unique check (key ~ '^cms-[a-z0-9]{10}$'),
  storage_path      text not null unique,
  original_filename text not null default '',
  mime              text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  bytes             integer not null check (bytes > 0 and bytes <= 10485760),
  width             integer,
  height            integer,
  alt_text          text not null default '',
  created_by        text not null default '',
  created_at        timestamptz not null default now(),
  deleted_at        timestamptz
);

-- Library alt text for the bundled image keys (src/data/articleImages.js).
create table if not exists public.cms_image_alts (
  image_key  text primary key check (image_key ~ '^[A-Za-z0-9_-]+$'),
  alt_text   text not null default '',
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);

-- ── Row level security: read access for CMS members only ────────────────────
do $$
declare t text;
begin
  foreach t in array array['cms_type_policy','cms_field_spec','cms_fixed_routes','cms_records','cms_revisions',
                           'cms_publications','cms_publish_requests','cms_audit_log','cms_media','cms_image_alts']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_member_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.cms_role() is not null)',
                   t || '_member_select', t);
  end loop;
end $$;

-- User-management audit entries are for admins only.
drop policy if exists cms_audit_log_member_select on public.cms_audit_log;
create policy cms_audit_log_member_select on public.cms_audit_log for select to authenticated
  using (private.cms_role() = 'admin'
         or (private.cms_role() is not null and action not like 'user\_%' and action <> 'deploy_secret_set'));

revoke all on all sequences in schema public from anon, authenticated;
