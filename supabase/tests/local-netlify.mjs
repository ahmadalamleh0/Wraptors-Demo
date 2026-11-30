#!/usr/bin/env node
// LOCAL TESTING ONLY: a stand-in for the parts of Netlify the CMS publishing
// uses, so publishing can be tested end to end before (or without) a real
// site. Needs npm run cms:local (the database stand-in) running.
//
//   npm run cms:netlify           -> http://localhost:54998
//
// * /api/cms-publish and /api/cms-deploy-event run the REAL functions in
//   netlify/functions with local settings.
// * POST /__hook/<secret> is the build hook. Builds run one at a time, like
//   Netlify's queue. Each build runs the REAL export (scripts/cms-export.mjs,
//   strict production mode) from the local database in an isolated copy of
//   the scripts and data, so this repository's snapshot is never touched.
// * A build "goes live" only when it succeeds: the live /__live/cms-build.json
//   and the exported content in /__live/content are replaced atomically, as
//   Netlify publishes only successful deploys. A failed build leaves them.
// * Every state change is reported to the deploy-event function as a signed
//   deploy notification (HS256 JWS, X-Webhook-Signature), like Netlify.
// * POST /__sim {"next": "fail-build" | "db-down" | "hook-down" | "interrupt" | "slow"}
//   makes the next build (or hook call) misbehave; GET /__state shows builds.
import http from 'node:http';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../../scripts/cms/lib.mjs';

const PORT = Number(process.env.CMS_NETLIFY_PORT ?? 54998);
const BASE = `http://localhost:${PORT}`;
const HOOK_SECRET = randomUUID();
const WEBHOOK_JWS_SECRET = 'local-webhook-jws-secret';
Object.assign(process.env, {
  CMS_SUPABASE_URL: process.env.CMS_SUPABASE_URL ?? 'http://localhost:54999',
  CMS_SUPABASE_ANON_KEY: process.env.CMS_SUPABASE_ANON_KEY ?? 'test-anon-key',
  NETLIFY_BUILD_HOOK_URL: `${BASE}/__hook/${HOOK_SECRET}`,
  CMS_DEPLOY_EVENT_SECRET: 'local-test-deploy-secret-0123456789abcdef', // set by local-api.mjs
  CMS_NETLIFY_WEBHOOK_SECRET: WEBHOOK_JWS_SECRET,
  CMS_SITE_URL: `${BASE}/__live`,
});
const functions = {
  '/api/cms-publish': (await import(pathToFileURL(join(ROOT, 'netlify/functions/cms-publish.mjs')).href)).default,
  '/api/cms-deploy-event': (await import(pathToFileURL(join(ROOT, 'netlify/functions/cms-deploy-event.mjs')).href)).default,
};

// Isolated workspace for the export: scripts + data, node_modules linked.
const WORK = mkdtempSync(join(tmpdir(), 'cms-local-build-'));
cpSync(join(ROOT, 'scripts'), join(WORK, 'scripts'), { recursive: true });
cpSync(join(ROOT, 'netlify', 'lib'), join(WORK, 'netlify', 'lib'), { recursive: true }); // the export's production guard
cpSync(join(ROOT, 'src', 'data'), join(WORK, 'src', 'data'), { recursive: true });
symlinkSync(join(ROOT, 'node_modules'), join(WORK, 'node_modules'), 'junction');
// Each successful build gets its own folder; going live switches which one is
// served (like Netlify switching deploys). A failed build never becomes live.
let LIVE = join(WORK, 'deploy-0');
mkdirSync(join(LIVE, 'content'), { recursive: true });
// The site before any CMS build: the committed snapshot.
writeFileSync(join(LIVE, 'cms-build.json'), JSON.stringify({ publicationId: null, source: 'snapshot' }));

const builds = [];
let sim = null;
let queue = Promise.resolve();

function sign(body) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const claims = b64({ iss: 'netlify', sha256: createHash('sha256').update(body).digest('hex') });
  return `${head}.${claims}.${createHmac('sha256', WEBHOOK_JWS_SECRET).update(`${head}.${claims}`).digest('base64url')}`;
}
async function notify(deploy) {
  const body = JSON.stringify({ context: 'production', ...deploy });
  const res = await fetch(`${BASE}/api/cms-deploy-event`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Webhook-Signature': sign(body) }, body,
  });
  deploy.events = [...(deploy.events ?? []), `${deploy.state}:${res.status}`];
}
function runExport(envOverrides) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [join(WORK, 'scripts', 'cms-export.mjs')], {
      cwd: WORK, env: { ...process.env, NETLIFY: 'true', CONTEXT: 'production', ...envOverrides }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out }));
  });
}
async function build(title, mode) {
  const deploy = { id: `deploy-${builds.length + 1}`, title, state: 'building', mode, log: '' };
  builds.push(deploy);
  await notify(deploy);
  if (mode === 'interrupt') { deploy.final = 'interrupted'; return; }
  if (mode === 'slow') await new Promise((r) => setTimeout(r, 2500));
  // Fresh copy of the committed snapshot, then the real export over it.
  rmSync(join(WORK, 'src', 'data', 'generated'), { recursive: true, force: true });
  cpSync(join(ROOT, 'src', 'data', 'generated'), join(WORK, 'src', 'data', 'generated'), { recursive: true });
  const { code, out } = await runExport(mode === 'db-down' ? { CMS_SUPABASE_URL: 'http://localhost:1' } : {});
  deploy.log = out.trim().split('\n').slice(-3).join(' | ');
  if (code !== 0 || mode === 'fail-build') {
    deploy.state = 'error';
    deploy.error_message = code !== 0 ? `Build script returned non-zero exit code: ${code}` : 'Build script returned non-zero exit code: 2 (simulated)';
    deploy.final = 'failed';
    await notify(deploy);
    return;
  }
  // Success: prepare this deploy's folder, then switch to it in one step.
  const meta = JSON.parse(readFileSync(join(WORK, 'src', 'data', 'generated', 'meta.generated.json'), 'utf8'));
  const next = join(WORK, deploy.id);
  cpSync(join(WORK, 'src', 'data', 'generated'), join(next, 'content'), { recursive: true });
  writeFileSync(join(next, 'cms-build.json'), JSON.stringify({ publicationId: meta.publicationId, contentHash: meta.contentHash, source: meta.source }));
  LIVE = next;
  deploy.state = 'ready';
  deploy.publicationId = meta.publicationId;
  deploy.final = 'ready';
  await notify(deploy);
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}
const send = (res, status, body, type = 'application/json') => {
  res.writeHead(status, { 'Content-Type': type });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, BASE);
  const body = await readBody(req);
  try {
    if (functions[url.pathname]) {
      const r = await functions[url.pathname](new Request(url, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : body }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    if (url.pathname.startsWith('/__hook/')) {
      if (url.pathname !== `/__hook/${HOOK_SECRET}` || req.method !== 'POST') return send(res, 404, { message: 'Not found' });
      if (sim === 'hook-down') { sim = null; return send(res, 503, { message: 'Service unavailable' }); }
      const mode = sim; sim = null;
      const title = url.searchParams.get('trigger_title') ?? 'Deploy triggered by hook';
      queue = queue.then(() => build(title, mode)).catch((e) => console.error('[cms-netlify] build error', e));
      return send(res, 200, {});
    }
    if (url.pathname.startsWith('/__live/')) {
      const f = join(LIVE, url.pathname.slice('/__live/'.length));
      return existsSync(f) ? send(res, 200, readFileSync(f, 'utf8')) : send(res, 404, { message: 'Not found' });
    }
    if (url.pathname === '/__shutdown' && req.method === 'POST') { send(res, 200, { ok: true }); setTimeout(cleanup, 50); return undefined; }
    if (url.pathname === '/__sim' && req.method === 'POST') { sim = JSON.parse(body.toString() || '{}').next ?? null; return send(res, 200, { next: sim }); }
    if (url.pathname === '/__state') {
      await Promise.race([queue, new Promise((r) => setTimeout(r, Number(url.searchParams.get('wait') ?? 0)))]);
      return send(res, 200, { builds: builds.map(({ id, title, state, final, mode, events, publicationId, error_message, log }) => ({ id, title, state, final, mode, events, publicationId, error_message, log })), live: JSON.parse(readFileSync(join(LIVE, 'cms-build.json'), 'utf8')) });
    }
    return send(res, 404, { message: 'Not found' });
  } catch (e) {
    return send(res, 500, { message: e.message });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`[cms-netlify] Netlify stand-in on ${BASE} (functions, build hook, simulated builds)`));

// Remove the node_modules LINK first (never its target), and delete the
// workspace only once the link is confirmed gone.
const cleanup = () => {
  const link = join(WORK, 'node_modules');
  try { rmdirSync(link); } catch { try { unlinkSync(link); } catch { /* already gone */ } }
  if (!existsSync(link)) {
    try { rmSync(WORK, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  process.exit(0);
};
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
