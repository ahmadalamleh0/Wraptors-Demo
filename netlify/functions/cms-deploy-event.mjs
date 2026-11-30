// POST /api/cms-deploy-event: Netlify's deploy notifications (Deploy started,
// Deploy succeeded, Deploy failed) for production builds started by the CMS.
//
// Only accepted with a valid Netlify signature. Records the status in the
// database (with the shared deploy secret), confirms a succeeded build really
// is what the live site serves (/cms-build.json), and starts the one queued
// follow-up build, if publishes arrived while this build ran.
import { json, liveMisconfigured, liveShowsPublication, recordDeployEvent, requestIdFromTitle, triggerBuild, env, verifyNetlifySignature } from '../lib/cms-server.mjs';

const BUILDING = new Set(['new', 'enqueued', 'building', 'uploading', 'uploaded', 'preparing', 'prepared', 'processing', 'processed']);

export default async (req, context) => {
  if (req.method !== 'POST') return json(405, { message: 'Use POST.' });
  const raw = await req.text();
  if (!verifyNetlifySignature(req.headers.get('x-webhook-signature'), raw, env('CMS_NETLIFY_WEBHOOK_SECRET'))) {
    return json(401, { message: 'Invalid signature.' });
  }
  const misconfigured = liveMisconfigured(context);
  if (misconfigured) return misconfigured;
  let deploy;
  try { deploy = JSON.parse(raw); } catch { return json(400, { message: 'Invalid payload.' }); }

  // Only production builds that the CMS started; anything else is not ours.
  const requestId = requestIdFromTitle(deploy.title);
  if (!requestId || (deploy.context && deploy.context !== 'production')) return json(200, { ignored: true });

  let event = null;
  if (deploy.state === 'ready') event = 'succeeded';
  else if (deploy.state === 'error' || deploy.state === 'rejected' || deploy.state === 'cancelled') event = 'failed';
  else if (BUILDING.has(deploy.state)) event = 'building';
  if (!event) return json(200, { ignored: true, state: deploy.state });

  const error = event === 'failed' ? (deploy.error_message || `The build ended with state "${deploy.state}".`) : null;
  let result;
  try {
    result = await recordDeployEvent(requestId, event, deploy.id ?? null, error);
  } catch (e) {
    // Non-2xx makes Netlify retry the notification.
    return json(502, { message: e.message });
  }

  const out = { requestId, event, status: result.status };
  if (event === 'succeeded' && result.publicationId) {
    const check = await liveShowsPublication(result.publicationId);
    if (check.ok) {
      await recordDeployEvent(requestId, 'verified', deploy.id ?? null).catch(() => {});
      out.status = 'verified';
    } else {
      out.liveCheck = 'The live site does not show this publication yet.';
    }
  }
  if (result.followUpRequestId) {
    out.followUp = { requestId: result.followUpRequestId, ...(await triggerBuild(result.followUpRequestId)) };
  }
  return json(200, out);
};

export const config = { path: '/api/cms-deploy-event' };
