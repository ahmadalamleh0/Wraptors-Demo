// POST /api/cms-publish: publishing actions from the CMS admin.
//
// The caller's Clerk session token is passed to the database, which decides
// (role, two-step verification, freshness for admin actions, one build at a
// time). Only if the database accepts does this function call the build hook,
// which it alone knows. Nothing the browser sends is trusted beyond the action
// name and its arguments, which the database validates again.
import { json, liveMisconfigured, liveShowsPublication, recordDeployEvent, rpc, triggerBuild } from '../lib/cms-server.mjs';

const ACTIONS = {
  publish: (b) => ['cms_request_publish', {
    p_record_ids: Array.isArray(b.recordIds) ? b.recordIds.filter((x) => typeof x === 'string').slice(0, 500) : null,
    p_note: typeof b.note === 'string' ? b.note.slice(0, 500) : '',
  }],
  rebuild: () => ['cms_request_rebuild', {}],
  republish_revision: (b) => ['cms_republish_revision', { p_revision_id: Number(b.revisionId) }],
  restore_publication: (b) => ['cms_restore_publication', {
    p_publication_id: Number(b.publicationId), p_keep_newer_drafts: b.keepNewerDrafts !== false,
  }],
};

export default async (req, context) => {
  if (req.method !== 'POST') return json(405, { message: 'Use POST.' });
  const misconfigured = liveMisconfigured(context);
  if (misconfigured) return misconfigured;
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return json(401, { code: '42501', message: 'Sign in to publish.' });

  const raw = await req.text();
  if (raw.length > 20000) return json(413, { message: 'Request too large.' });
  let body;
  try { body = JSON.parse(raw || '{}'); } catch { return json(400, { message: 'Invalid request.' }); }
  // Re-check the live site for the newest deployed build (the check after a
  // deploy can be early if the CDN is slow). Members only.
  if (body.action === 'check_live') return checkLive(token);
  const action = ACTIONS[body.action ?? 'publish'];
  if (!action) return json(400, { message: 'Unknown action.' });

  const [fn, args] = action(body);
  let result;
  try {
    result = await rpc(fn, args, token);
  } catch (e) {
    return json(e.status ?? 500, { code: e.code ?? null, hint: e.hint ?? null, message: e.message });
  }

  if (result?.triggerBuild && result.requestId) {
    const started = await triggerBuild(result.requestId);
    if (!started.started) {
      return json(502, { ...result, status: 'failed', triggerBuild: false,
        message: `Saved as published, but the build could not start: ${started.error} An administrator can use "Rebuild the site" shortly.` });
    }
    return json(200, { ...result, status: 'requested', triggerBuild: false, buildStarted: true });
  }
  return json(200, result ?? {});
};

async function checkLive(token) {
  let dash;
  try { dash = await rpc('cms_dashboard', {}, token); } catch (e) { return json(e.status ?? 500, { code: e.code ?? null, message: e.message }); }
  const req = (dash.requests ?? []).find((r) => r.status === 'succeeded');
  if (!req) return json(200, { checked: false, message: 'No deployed build is waiting for the live check.' });
  const check = await liveShowsPublication(req.publicationId, 2, 1000);
  if (check.ok) await recordDeployEvent(req.id, 'verified').catch(() => {});
  return json(200, { checked: true, verified: check.ok, requestId: req.id });
}

export const config = { path: '/api/cms-publish' };
