-- ══ Wraptors CMS 9: Supabase Auth sign-in, alongside Clerk ══
--
-- Additive. Clerk sessions keep working exactly as before (migration 1).
-- This adds Supabase Auth's own sessions (email + password, then an
-- authenticator app, TOTP) as a second way in, with the same rules: an active
-- member, a verified second factor, and a recent one for destructive actions.
-- Nothing is deleted or rewritten: no data changes, no roles change, the
-- audit history stays as it is.
--
-- A token is treated as a Supabase Auth session when it has a `session_id`
-- claim (Supabase's own tokens always do; Clerk's use `sid`). Such a token
-- only counts when ALL of these hold, checked here, on the server:
--   * aal = 'aal2': Supabase only issues it after the authenticator code was
--     verified in this session;
--   * the session still exists in auth.sessions, belongs to the token's user,
--     is at aal2 and hasn't expired: signing out (or an administrator ending
--     the session) cuts access at once, not only when the token expires.
--     This also means extra claims added to a Clerk token can't pass as a
--     Supabase session: Clerk user ids never match an auth.sessions row;
--   * the token's amr claim has a `totp` entry; its timestamp is when the
--     code was last entered, which drives the 10-minute fresh-MFA rule.
-- Anything else is "no second factor" (-1), which every policy and RPC
-- treats as no access.

-- Members are now Clerk ids (user_…) or Supabase Auth user ids (uuid). The
-- column keeps its name (clerk_user_id) so nothing that uses it changes.
alter table private.cms_users drop constraint if exists cms_users_clerk_user_id_check;
alter table private.cms_users drop constraint if exists cms_users_member_id_check;
alter table private.cms_users add constraint cms_users_member_id_check check (
  clerk_user_id ~ '^user_[A-Za-z0-9]+$'
  or clerk_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
);

-- Minutes since the second factor was verified in this session, -1 if never.
create or replace function private.second_factor_age()
returns int language plpgsql stable security definer set search_path = '' as $$
declare
  v_jwt jsonb := private.jwt();
  v_at  numeric;
begin
  if v_jwt ? 'session_id' then
    -- Supabase Auth session.
    if coalesce(v_jwt ->> 'aal', '') <> 'aal2' then
      return -1;
    end if;
    if not exists (
      select 1 from auth.sessions s
      where s.id::text = v_jwt ->> 'session_id'
        and s.user_id::text = v_jwt ->> 'sub'
        and s.aal::text = 'aal2'
        and (s.not_after is null or s.not_after > now())
    ) then
      return -1;
    end if;
    select max((e ->> 'timestamp')::numeric) into v_at
    from jsonb_array_elements(case when jsonb_typeof(v_jwt -> 'amr') = 'array' then v_jwt -> 'amr' else '[]'::jsonb end) e
    where e ->> 'method' = 'totp' and jsonb_typeof(e -> 'timestamp') = 'number';
    if v_at is null then
      return -1;
    end if;
    return greatest(0, floor((extract(epoch from now()) - v_at) / 60))::int;
  end if;
  -- Clerk session (unchanged): fva = [minutes since first factor, minutes
  -- since second factor], -1 = never.
  if jsonb_typeof(v_jwt -> 'fva') = 'array' and jsonb_typeof(v_jwt -> 'fva' -> 1) = 'number' then
    return (v_jwt -> 'fva' ->> 1)::numeric::int;
  end if;
  return -1;
end;
$$;

-- Same as migration 1, except that it also accepts Supabase Auth user ids.
create or replace function public.cms_admin_upsert_user(p_clerk_user_id text, p_label text, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_before private.cms_users;
begin
  perform private.assert_service_role();
  if p_clerk_user_id is null or not (
       p_clerk_user_id ~ '^user_[A-Za-z0-9]+$'
       or p_clerk_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'Not a Clerk or Supabase Auth user id: %', p_clerk_user_id using errcode = '22023';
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
