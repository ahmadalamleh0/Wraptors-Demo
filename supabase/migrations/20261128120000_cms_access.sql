-- ══ Wraptors CMS 1/4: users, roles and the MFA-enforcing access check ══
--
-- Every protected operation in this database ends up calling
-- private.cms_role(). It returns a role only when ALL of these hold:
--   * the request carries a token Supabase has already verified against the
--     configured Clerk instance (Third-Party Auth) with role = authenticated,
--   * the token's `sub` is an ACTIVE row in private.cms_users,
--   * the Clerk session is not `pending` (sts claim; a session that has not
--     finished the forced MFA setup task),
--   * a second factor was verified in this session: Clerk's `fva` claim is
--     [minutes since first factor, minutes since second factor], -1 = never.
-- Anything else gets NULL, which every policy and RPC treats as "no access".
--
-- The private schema is not exposed through the Data API. Its tables have
-- RLS on and no grants; only the helper functions below are executable.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated, service_role;

-- ── CMS users ───────────────────────────────────────────────────────────────
create table if not exists private.cms_users (
  clerk_user_id text primary key check (clerk_user_id ~ '^user_[A-Za-z0-9]+$'),
  label         text not null default '',
  role          text not null check (role in ('admin', 'seo_editor')),
  active        boolean not null default true,
  added_at      timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
alter table private.cms_users enable row level security;
revoke all on table private.cms_users from public, anon, authenticated;

-- ── Settings and secrets ────────────────────────────────────────────────────
create table if not exists private.cms_settings (
  key   text primary key,
  value jsonb not null
);
alter table private.cms_settings enable row level security;
revoke all on table private.cms_settings from public, anon, authenticated;

insert into private.cms_settings (key, value) values
  ('reverify_minutes', '10'),          -- fresh second factor window for destructive admin actions
  ('publish_repeat_seconds', '10')     -- ignore an identical publish click within this window
on conflict (key) do nothing;

-- Shared secret the deploy-event Netlify Function presents. Only its SHA-256
-- is stored; set it with scripts/cms-users.mjs set-deploy-secret.
create table if not exists private.cms_secrets (
  name        text primary key,
  secret_hash text not null,
  updated_at  timestamptz not null default now()
);
alter table private.cms_secrets enable row level security;
revoke all on table private.cms_secrets from public, anon, authenticated;

create or replace function private.setting_int(p_key text, p_default int)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select (value #>> '{}')::int from private.cms_settings where key = p_key), p_default);
$$;

-- ── Token helpers ───────────────────────────────────────────────────────────
create or replace function private.jwt()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt(), '{}'::jsonb);
$$;

-- Minutes since the second factor was verified in this session, -1 if never.
create or replace function private.second_factor_age()
returns int language sql stable security definer set search_path = '' as $$
  select case
    when jsonb_typeof(private.jwt() -> 'fva') = 'array'
     and jsonb_typeof(private.jwt() -> 'fva' -> 1) = 'number'
    then (private.jwt() -> 'fva' ->> 1)::numeric::int
    else -1
  end;
$$;

create or replace function private.cms_role()
returns text language sql stable security definer set search_path = '' as $$
  select u.role
  from private.cms_users u
  where u.clerk_user_id = private.jwt() ->> 'sub'
    and u.active
    and coalesce(private.jwt() ->> 'role', '') = 'authenticated'
    and coalesce(private.jwt() ->> 'sts', 'active') = 'active'
    and private.second_factor_age() >= 0;
$$;

create or replace function private.actor()
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(private.jwt() ->> 'sub', current_user::text);
$$;

-- Raises 42501 unless the caller holds at least p_min ('seo_editor' or 'admin').
create or replace function private.require_role(p_min text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.cms_role();
begin
  if v_role is null then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;
  if p_min = 'admin' and v_role <> 'admin' then
    raise exception 'This action needs an administrator.' using errcode = '42501';
  end if;
  return v_role;
end;
$$;

-- Destructive admin actions also need a second factor verified recently.
create or replace function private.require_fresh_mfa()
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_age int := private.second_factor_age();
begin
  if v_age < 0 or v_age > private.setting_int('reverify_minutes', 10) then
    raise exception 'Please verify your second factor again to continue.'
      using errcode = '42501', hint = 'reverify';
  end if;
end;
$$;

-- ── What the admin UI asks before showing any screen ────────────────────────
-- Never lists other users. A non-member only learns that it is not a member.
create or replace function public.get_my_cms_access()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_sub  text := private.jwt() ->> 'sub';
  v_user private.cms_users;
  v_age  int := private.second_factor_age();
begin
  if v_sub is null then
    return jsonb_build_object('signedIn', false, 'member', false);
  end if;
  select * into v_user from private.cms_users where clerk_user_id = v_sub;
  if not found then
    return jsonb_build_object('signedIn', true, 'member', false);
  end if;
  return jsonb_build_object(
    'signedIn', true,
    'member', true,
    'active', v_user.active,
    'mfaOk', v_age >= 0 and coalesce(private.jwt() ->> 'sts', 'active') = 'active',
    'freshMfa', v_age >= 0 and v_age <= private.setting_int('reverify_minutes', 10),
    'role', private.cms_role(),
    'label', case when private.cms_role() is not null then v_user.label end
  );
end;
$$;

-- ── User management: service role only (scripts/cms-users.mjs) ──────────────
-- Primary protection: EXECUTE on these functions is granted to service_role
-- only (see the grants file). This check is a second layer: an API request
-- always carries a role claim, and only service_role may pass. A direct SQL
-- session (dashboard SQL editor) has no claims and is allowed.
create or replace function private.assert_service_role()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if (private.jwt() ? 'role') and private.jwt() ->> 'role' <> 'service_role' then
    raise exception 'Service role only.' using errcode = '42501';
  end if;
end;
$$;

create or replace function private.active_admin_count()
returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int from private.cms_users where role = 'admin' and active;
$$;

create or replace function public.cms_admin_list_users()
returns table (clerk_user_id text, label text, role text, active boolean, added_at timestamptz, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_service_role();
  return query select u.clerk_user_id, u.label, u.role, u.active, u.added_at, u.updated_at
               from private.cms_users u order by u.added_at;
end;
$$;

create or replace function public.cms_admin_upsert_user(p_clerk_user_id text, p_label text, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_before private.cms_users;
begin
  perform private.assert_service_role();
  if p_clerk_user_id is null or p_clerk_user_id !~ '^user_[A-Za-z0-9]+$' then
    raise exception 'Not a Clerk user id: %', p_clerk_user_id using errcode = '22023';
  end if;
  if p_role not in ('admin', 'seo_editor') then
    raise exception 'Unknown role: %', p_role using errcode = '22023';
  end if;
  select * into v_before from private.cms_users where clerk_user_id = p_clerk_user_id;
  if found and v_before.role = 'admin' and v_before.active and p_role <> 'admin'
     and private.active_admin_count() <= 1 then
    raise exception 'Refusing to remove the last active admin.' using errcode = '42501';
  end if;
  insert into private.cms_users (clerk_user_id, label, role)
  values (p_clerk_user_id, coalesce(p_label, ''), p_role)
  on conflict (clerk_user_id) do update
    set label = excluded.label, role = excluded.role, updated_at = now();
  insert into public.cms_audit_log (actor, action, detail, before, after)
  values ('service_role', 'user_upsert', jsonb_build_object('user', p_clerk_user_id),
          to_jsonb(v_before), (select to_jsonb(u) from private.cms_users u where u.clerk_user_id = p_clerk_user_id));
end;
$$;

create or replace function public.cms_admin_set_user_active(p_clerk_user_id text, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_before private.cms_users;
begin
  perform private.assert_service_role();
  select * into v_before from private.cms_users where clerk_user_id = p_clerk_user_id;
  if not found then
    raise exception 'Not a CMS user: %', p_clerk_user_id using errcode = '22023';
  end if;
  if not p_active and v_before.role = 'admin' and v_before.active and private.active_admin_count() <= 1 then
    raise exception 'Refusing to deactivate the last active admin.' using errcode = '42501';
  end if;
  update private.cms_users set active = p_active, updated_at = now() where clerk_user_id = p_clerk_user_id;
  insert into public.cms_audit_log (actor, action, detail, before, after)
  values ('service_role', case when p_active then 'user_activate' else 'user_deactivate' end,
          jsonb_build_object('user', p_clerk_user_id), to_jsonb(v_before),
          (select to_jsonb(u) from private.cms_users u where u.clerk_user_id = p_clerk_user_id));
end;
$$;

create or replace function public.cms_admin_remove_user(p_clerk_user_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_before private.cms_users;
begin
  perform private.assert_service_role();
  select * into v_before from private.cms_users where clerk_user_id = p_clerk_user_id;
  if not found then
    raise exception 'Not a CMS user: %', p_clerk_user_id using errcode = '22023';
  end if;
  if v_before.role = 'admin' and v_before.active and private.active_admin_count() <= 1 then
    raise exception 'Refusing to remove the last active admin.' using errcode = '42501';
  end if;
  delete from private.cms_users where clerk_user_id = p_clerk_user_id;
  insert into public.cms_audit_log (actor, action, detail, before)
  values ('service_role', 'user_remove', jsonb_build_object('user', p_clerk_user_id), to_jsonb(v_before));
end;
$$;

create or replace function public.cms_admin_set_deploy_secret(p_secret text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_service_role();
  if p_secret is null or length(p_secret) < 32 then
    raise exception 'Use a random secret of at least 32 characters.' using errcode = '22023';
  end if;
  insert into private.cms_secrets (name, secret_hash)
  values ('deploy_event', encode(sha256(convert_to(p_secret, 'UTF8')), 'hex'))
  on conflict (name) do update set secret_hash = excluded.secret_hash, updated_at = now();
  insert into public.cms_audit_log (actor, action, detail)
  values ('service_role', 'deploy_secret_set', '{}'::jsonb);
end;
$$;
