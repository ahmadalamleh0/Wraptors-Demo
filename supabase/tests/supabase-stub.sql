-- Minimal stand-in for the parts of a Supabase database the CMS migrations rely
-- on, so they can be tested on a plain Postgres (PGlite) with no network:
--   * the anon / authenticated / service_role roles,
--   * auth.jwt(), which reads the verified token claims exactly like Supabase,
--   * storage.buckets / storage.objects with RLS on,
--   * Supabase's default privileges (new public tables and functions are
--     granted to the API roles), so the migrations' revokes are really tested.
-- Never run this against a real Supabase project.

create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;

grant usage on schema public to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  )::jsonb;
$$;
grant execute on function auth.jwt() to anon, authenticated, service_role;
-- Supabase Auth's session table (the columns migration 9 reads). Tests add
-- rows for their Supabase Auth identities; the API roles get no access, as
-- in a real project.
create type auth.aal_level as enum ('aal1', 'aal2', 'aal3');
create table auth.sessions (
  id uuid primary key,
  user_id uuid not null,
  aal auth.aal_level,
  not_after timestamptz,
  created_at timestamptz default now()
);

create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  owner text,
  metadata jsonb,
  created_at timestamptz default now()
);
alter table storage.objects enable row level security;
grant all on storage.objects to anon, authenticated, service_role;
grant select on storage.buckets to anon, authenticated, service_role;

alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
