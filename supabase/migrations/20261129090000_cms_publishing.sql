-- ══ Wraptors CMS 7: publishing robustness ══
--
-- * A build that never reports back (cancelled, interrupted, lost webhook)
--   must not block publishing forever: requests still "requested" or
--   "building" after `stale_build_minutes` are marked failed, so a new build
--   can start.
-- * "Rebuild the site": start a new build of what is already published (for
--   example after a failed build), without changing any content.
-- * The deploy-event callback reports which publication a request belongs
--   to, so the live-site check can compare it with /cms-build.json.

insert into private.cms_settings (key, value) values ('stale_build_minutes', '45')
on conflict (key) do nothing;

create or replace function private.expire_stale_requests()
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.cms_publish_requests
     set status = 'failed', finished_at = now(),
         error = format('No result from Netlify after %s minutes (the build was interrupted or its report was lost).',
                        private.setting_int('stale_build_minutes', 45))
   where status in ('requested', 'building')
     and coalesce(build_started_at, requested_at) < now() - make_interval(mins => private.setting_int('stale_build_minutes', 45));
end;
$$;

-- Same as before, but stale requests no longer count as "in flight".
create or replace function private.new_publish_request(p_publication_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_in_flight boolean;
  v_id        uuid;
begin
  perform private.expire_stale_requests();
  select exists (select 1 from public.cms_publish_requests where status in ('requested', 'building')) into v_in_flight;
  if not v_in_flight then
    -- Nothing is building: requests still waiting (left behind by a build that
    -- never reported back) are covered by this newer one.
    update public.cms_publish_requests set status = 'superseded', finished_at = now() where status = 'queued';
  end if;
  insert into public.cms_publish_requests (publication_id, status, requested_by)
  values (p_publication_id, case when v_in_flight then 'queued' else 'requested' end, private.actor())
  returning id into v_id;
  update public.cms_publications set publish_request_id = coalesce(publish_request_id, v_id) where id = p_publication_id;
  return jsonb_build_object('requestId', v_id, 'publicationId', p_publication_id,
                            'status', case when v_in_flight then 'queued' else 'requested' end,
                            'triggerBuild', not v_in_flight);
end;
$$;

-- Build the site again from what is published now. Nothing changes in the
-- content; used after a failed build. If a build is already running, the new
-- one waits for it.
create or replace function public.cms_request_rebuild()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.require_role('seo_editor');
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

-- Deploy events (called by the Netlify function holding the shared secret).
-- Events can arrive late or out of order; a finished request is never moved
-- back to "building", and only a succeeded request can become verified.
create or replace function public.cms_record_deploy_event(
  p_secret text, p_request_id uuid, p_event text, p_deploy_id text default null, p_error text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_req      public.cms_publish_requests;
  v_followup uuid;
  v_pub      bigint;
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
       set status = 'building', build_started_at = coalesce(build_started_at, now()),
           netlify_deploy_id = coalesce(p_deploy_id, netlify_deploy_id)
     where id = v_req.id and status in ('requested', 'queued');
  elsif p_event = 'succeeded' then
    update public.cms_publish_requests
       set status = 'succeeded', finished_at = now(), error = null,
           netlify_deploy_id = coalesce(p_deploy_id, netlify_deploy_id)
     where id = v_req.id and status in ('requested', 'queued', 'building', 'failed');
    update public.cms_publications set netlify_deploy_id = coalesce(p_deploy_id, netlify_deploy_id)
     where id = v_req.publication_id;
  elsif p_event = 'failed' then
    update public.cms_publish_requests
       set status = 'failed', finished_at = now(), error = left(coalesce(p_error, 'The build failed.'), 2000),
           netlify_deploy_id = coalesce(p_deploy_id, netlify_deploy_id)
     where id = v_req.id and status in ('requested', 'queued', 'building');
  elsif p_event = 'verified' then
    update public.cms_publish_requests set status = 'verified', verified_at = now()
     where id = v_req.id and status = 'succeeded';
    update public.cms_publications set live_verified_at = coalesce(live_verified_at, now())
     where id = v_req.publication_id;
  end if;

  if p_event in ('succeeded', 'failed') then
    -- Fold every waiting request into one follow-up build (the newest
    -- publication already contains all earlier ones).
    select id into v_followup from public.cms_publish_requests where status = 'queued'
     order by requested_at desc limit 1;
    if v_followup is not null then
      update public.cms_publish_requests set status = 'superseded', finished_at = now()
       where status = 'queued' and id <> v_followup;
      update public.cms_publish_requests set status = 'requested', requested_at = now() where id = v_followup;
    end if;
  end if;

  select publication_id into v_pub from public.cms_publish_requests where id = v_req.id;
  insert into public.cms_audit_log (actor, action, detail)
  values ('netlify', 'deploy_event', jsonb_build_object('requestId', p_request_id, 'event', p_event,
                                                       'deployId', p_deploy_id, 'followUpRequestId', v_followup,
                                                       'error', left(p_error, 300)));
  return jsonb_build_object('followUpRequestId', v_followup, 'publicationId', v_pub,
                            'status', (select status from public.cms_publish_requests where id = v_req.id));
end;
$$;

revoke all on function private.expire_stale_requests() from public, anon, authenticated;
revoke all on function public.cms_request_rebuild() from public, anon, authenticated;
grant execute on function public.cms_request_rebuild() to authenticated, service_role;
revoke all on function public.cms_record_deploy_event(text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.cms_record_deploy_event(text, uuid, text, text, text) to anon, service_role;

-- Service role only (scripts/cms-users.mjs set-stale-minutes, and the tests):
-- how long a build may stay silent before it counts as interrupted.
create or replace function public.cms_admin_set_stale_build_minutes(p_minutes integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_service_role();
  if p_minutes is null or p_minutes < 0 or p_minutes > 1440 then
    raise exception 'Use 0 to 1440 minutes.' using errcode = '22023';
  end if;
  update private.cms_settings set value = to_jsonb(p_minutes) where key = 'stale_build_minutes';
  insert into public.cms_audit_log (actor, action, detail) values ('service_role', 'setting', jsonb_build_object('stale_build_minutes', p_minutes));
end;
$$;
revoke all on function public.cms_admin_set_stale_build_minutes(integer) from public, anon, authenticated;
grant execute on function public.cms_admin_set_stale_build_minutes(integer) to service_role;
