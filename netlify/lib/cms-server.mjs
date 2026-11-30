// Shared by the CMS Netlify Functions. Server-side only: this is where the
// build hook URL and the shared secrets are read, and none of it ever reaches
// a browser.
//
// Environment (Netlify > Site configuration > Environment variables, scope
// "Functions" for the three secrets):
//   CMS_SUPABASE_URL, CMS_SUPABASE_ANON_KEY  public project values (also used by the build)
//   NETLIFY_BUILD_HOOK_URL                   secret: the build hook
//   CMS_DEPLOY_EVENT_SECRET                  secret: proves deploy events to the database
//   CMS_NETLIFY_WEBHOOK_SECRET               secret: JWS secret of the Netlify deploy notifications
//   CMS_SITE_URL                             optional, default https://wraptorsdubai.com
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { isLiveSite, liveCmsProblems } from './cms-env-guard.mjs';

export const env = (name) => globalThis.Netlify?.env?.get(name) ?? process.env[name];

// On the live site, refuse to act unless the functions use the production
// CMS (cms-env-guard.mjs). Details go to the function log, not the caller.
export function liveMisconfigured(context) {
  if (!isLiveSite({ siteName: context?.site?.name, url: context?.site?.url })) return null;
  const problems = liveCmsProblems(env, 'functions');
  if (!problems.length) return null;
  console.error(`[cms] production guard: ${problems.join(' ')}`);
  return json(500, { message: 'The CMS is not configured correctly for this site. Nothing was published.' });
}

export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
}

// Calls a database function. `token` is the signed-in person's Clerk token
// (the database checks role and MFA itself), or null for the anon key.
export async function rpc(fn, args, token = null) {
  const url = env('CMS_SUPABASE_URL');
  const anon = env('CMS_SUPABASE_ANON_KEY');
  if (!url || !anon) throw Object.assign(new Error('The CMS database is not configured.'), { status: 500 });
  let res;
  try {
    res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: anon, Authorization: `Bearer ${token ?? anon}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args ?? {}),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw Object.assign(new Error('The CMS database could not be reached.'), { status: 502 });
  }
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    throw Object.assign(new Error(body?.message ?? `Database error (${res.status})`), {
      status: res.status === 401 || res.status === 403 ? res.status : 400,
      code: body?.code, hint: body?.hint,
    });
  }
  return body;
}

export const buildTitle = (requestId) => `CMS publish ${requestId}`;
export const requestIdFromTitle = (title) => /CMS publish ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/.exec(title ?? '')?.[1] ?? null;

export async function recordDeployEvent(requestId, event, deployId = null, error = null) {
  return rpc('cms_record_deploy_event', {
    p_secret: env('CMS_DEPLOY_EVENT_SECRET') ?? '', p_request_id: requestId, p_event: event,
    p_deploy_id: deployId, p_error: error,
  });
}

// Starts a production build for one publish request. If the hook cannot be
// called, the request is marked failed straight away (never left "requested").
export async function triggerBuild(requestId) {
  const hook = env('NETLIFY_BUILD_HOOK_URL');
  let problem = null;
  if (!hook) {
    problem = 'The build hook is not configured.';
  } else {
    try {
      const u = new URL(hook);
      u.searchParams.set('trigger_title', buildTitle(requestId));
      const res = await fetch(u, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) problem = `Netlify did not accept the build request (${res.status}).`;
    } catch {
      problem = 'Netlify could not be reached to start the build.';
    }
  }
  if (problem) {
    await recordDeployEvent(requestId, 'failed', null, `Could not start the build: ${problem}`).catch(() => {});
    return { started: false, error: problem };
  }
  return { started: true };
}

// Netlify signs deploy notifications: HS256 JWS in X-Webhook-Signature whose
// claims carry iss "netlify" and the SHA-256 of the raw body.
export function verifyNetlifySignature(token, rawBody, secret) {
  if (!token || !secret) return false;
  const [header, claims, signature] = token.split('.');
  if (!header || !claims || !signature) return false;
  try {
    const head = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    if (head.alg !== 'HS256') return false;
    const expected = createHmac('sha256', secret).update(`${header}.${claims}`).digest('base64url');
    if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return false;
    const { iss, sha256 } = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8'));
    return iss === 'netlify' && sha256 === createHash('sha256').update(rawBody).digest('hex');
  } catch {
    return false;
  }
}

// Reads the live site's /cms-build.json (written by every build) a few times,
// until it shows the publication this request was for, or a newer one.
export async function liveShowsPublication(publicationId, tries = 4, delayMs = 1500) {
  const site = (env('CMS_SITE_URL') ?? 'https://wraptorsdubai.com').replace(/\/$/, '');
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${site}/cms-build.json?check=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const live = await res.json();
        if (Number.isInteger(live.publicationId) && live.publicationId >= publicationId) return { ok: true, live };
      }
    } catch { /* try again */ }
    if (i < tries - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return { ok: false };
}
