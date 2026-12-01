// Production guard (netlify/lib/cms-env-guard.mjs): the live site builds and
// publishes only with the one Wraptors CMS Supabase project, and with no Clerk
// key (Supabase Auth) or a Clerk production key; any other project, or a
// Clerk development key, is refused.
// Fake values only; no network.   node supabase/tests/env-guard.test.mjs
import { spawnSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../../scripts/cms/lib.mjs';
import { isLiveSite, liveCmsProblems, CMS_SUPABASE_REF } from '../../netlify/lib/cms-env-guard.mjs';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (claims) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.c2lnbmF0dXJl`;
const clerkKey = (kind, host) => `pk_${kind}_${Buffer.from(`${host}$`).toString('base64')}`;
const PROD_REF = CMS_SUPABASE_REF;
const OTHER_REF = 'zyxwvutsrqponmlkjihg';

const PROD = {
  CMS_SUPABASE_URL: `https://${PROD_REF}.supabase.co`,
  CMS_SUPABASE_ANON_KEY: fakeJwt({ ref: PROD_REF, role: 'anon' }),
  VITE_CMS_SUPABASE_URL: `https://${PROD_REF}.supabase.co`,
  VITE_CMS_SUPABASE_ANON_KEY: fakeJwt({ ref: PROD_REF, role: 'anon' }),
  VITE_CLERK_PUBLISHABLE_KEY: clerkKey('live', 'clerk.wraptorsdubai.com'),
};
// Another Supabase project and a Clerk development key.
const WRONG = {
  CMS_SUPABASE_URL: `https://${OTHER_REF}.supabase.co`,
  CMS_SUPABASE_ANON_KEY: fakeJwt({ ref: OTHER_REF, role: 'anon' }),
  VITE_CMS_SUPABASE_URL: `https://${OTHER_REF}.supabase.co`,
  VITE_CMS_SUPABASE_ANON_KEY: fakeJwt({ ref: OTHER_REF, role: 'anon' }),
  VITE_CLERK_PUBLISHABLE_KEY: clerkKey('test', 'informed-example-1.clerk.accounts.dev'),
};
const problems = (vars, scope) => liveCmsProblems((n) => vars[n], scope);

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const has = (list, text) => list.some((p) => p.includes(text));

console.log('guard rules');
await test('the CMS project + a Clerk production key pass (build and functions)', () => {
  assert(problems(PROD).length === 0, problems(PROD).join(' | '));
  assert(problems(PROD, 'functions').length === 0, 'functions');
});
await test('another project and a Clerk dev key are refused, each named', () => {
  const p = problems(WRONG);
  assert(has(p, 'CMS_SUPABASE_URL is not the Wraptors CMS'), p.join(' | '));
  assert(has(p, 'CMS_SUPABASE_ANON_KEY is not a key of the Wraptors CMS'), 'anon');
  assert(has(p, 'VITE_CMS_SUPABASE_ANON_KEY is not a key of the Wraptors CMS'), 'vite anon');
  assert(has(p, 'not a Clerk PRODUCTION key'), 'clerk');
});
await test('no Clerk key at all (Supabase Auth sign-in) passes', () => {
  const { VITE_CLERK_PUBLISHABLE_KEY: _unused, ...noClerk } = PROD;
  assert(problems(noClerk).length === 0, problems(noClerk).join(' | '));
  assert(problems({ ...noClerk, VITE_CLERK_PUBLISHABLE_KEY: '' }).length === 0, 'empty key');
});
await test('a Clerk development key alone is refused', () => {
  assert(has(problems({ ...PROD, VITE_CLERK_PUBLISHABLE_KEY: WRONG.VITE_CLERK_PUBLISHABLE_KEY }), 'pk_live_'), 'pk_test accepted');
});
await test("a production Clerk key for another domain is refused", () => {
  assert(has(problems({ ...PROD, VITE_CLERK_PUBLISHABLE_KEY: clerkKey('live', 'clerk.example.com') }), 'another domain'), 'accepted');
  assert(has(problems({ ...PROD, VITE_CLERK_PUBLISHABLE_KEY: clerkKey('live', 'clerk.notwraptorsdubai.com') }), 'another domain'), 'suffix trick accepted');
});
await test('only the build URL, or only the admin URL, pointing elsewhere is refused', () => {
  assert(has(problems({ ...PROD, CMS_SUPABASE_URL: WRONG.CMS_SUPABASE_URL }), 'not the Wraptors CMS'), 'build url');
  assert(has(problems({ ...PROD, VITE_CMS_SUPABASE_URL: WRONG.VITE_CMS_SUPABASE_URL }), 'VITE_CMS_SUPABASE_URL differs'), 'admin url');
});
await test('anon key of another project, or a service_role key, is refused', () => {
  assert(has(problems({ ...PROD, CMS_SUPABASE_ANON_KEY: fakeJwt({ ref: OTHER_REF, role: 'anon' }) }), 'not a key of the Wraptors CMS'), 'other project');
  assert(has(problems({ ...PROD, VITE_CMS_SUPABASE_ANON_KEY: fakeJwt({ ref: PROD_REF, role: 'service_role' }) }), 'not an anon key'), 'service_role');
});
await test('missing values and malformed URLs are refused', () => {
  assert(problems({}).length >= 3, 'empty accepted');
  assert(has(problems({ ...PROD, CMS_SUPABASE_URL: `https://${PROD_REF}.supabase.co/rest/v1` }), 'not a https://'), 'path accepted');
});
await test('SITE_NOINDEX=1 and a foreign CMS_SITE_URL are refused on the live site', () => {
  assert(has(problems({ ...PROD, SITE_NOINDEX: '1' }), 'SITE_NOINDEX'), 'noindex');
  assert(has(problems({ ...PROD, CMS_SITE_URL: 'https://example.netlify.app' }), 'CMS_SITE_URL'), 'site url');
  assert(problems({ ...PROD, CMS_SITE_URL: 'https://wraptorsdubai.com' }).length === 0, 'live url refused');
});
await test('live site detection', () => {
  assert(isLiveSite({ siteName: 'wraptorsdubai' }), 'name');
  assert(isLiveSite({ url: 'https://wraptorsdubai.com' }), 'url');
  assert(isLiveSite({ url: 'https://www.wraptorsdubai.com/' }), 'www');
  assert(!isLiveSite({ siteName: 'other', url: 'https://other.netlify.app' }), 'other');
  assert(!isLiveSite({ url: 'https://wraptorsdubai.com.evil.example' }), 'lookalike');
  assert(!isLiveSite({}), 'empty');
});

console.log('build (scripts/cms-export.mjs, first build step)');
const exportRun = (vars) => spawnSync(process.execPath, [join(ROOT, 'scripts/cms-export.mjs')], {
  cwd: ROOT, encoding: 'utf8', timeout: 60000,
  env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NETLIFY: 'true', CONTEXT: 'production', ...vars },
});
await test('live production build with another project + Clerk dev key stops before building', () => {
  const r = exportRun({ SITE_NAME: 'wraptorsdubai', URL: 'https://wraptorsdubai.com', ...WRONG });
  const out = r.stdout + r.stderr;
  assert(r.status === 1, `exit ${r.status}`);
  assert(out.includes('refusing a production build') && out.includes('not the Wraptors CMS') && out.includes('pk_live_'), out.slice(-600));
  assert(out.includes('The live website is unchanged'), 'no unchanged notice');
});
await test('live production build with only a Clerk dev key stops', () => {
  const r = exportRun({ SITE_NAME: 'wraptorsdubai', URL: 'https://wraptorsdubai.com', ...PROD, VITE_CLERK_PUBLISHABLE_KEY: WRONG.VITE_CLERK_PUBLISHABLE_KEY });
  assert(r.status === 1 && (r.stdout + r.stderr).includes('pk_live_'), `exit ${r.status}`);
});
await test('live production build with SITE_NOINDEX=1 is still guarded', () => {
  const r = exportRun({ SITE_NAME: 'wraptorsdubai', URL: 'https://wraptorsdubai.com', ...PROD, SITE_NOINDEX: '1' });
  assert(r.status === 1 && (r.stdout + r.stderr).includes('refusing a production build'), `exit ${r.status}`);
});
await test('a separate SITE_NOINDEX=1 site is not guarded (staging-site safeguard kept)', () => {
  // Unreachable fake project: the export fails at the fetch, after the guard.
  const r = exportRun({ SITE_NAME: 'some-staging', URL: 'https://some-staging.netlify.app', SITE_NOINDEX: '1',
    ...WRONG, CMS_SUPABASE_URL: 'https://aaaaaaaaaaaaaaaaaaaa.invalid' });
  assert(!(r.stdout + r.stderr).includes('refusing a production build'), 'guard ran');
});
await test('production builds of other sites (the local Netlify stand-in) are not guarded', () => {
  const r = exportRun({ SITE_NAME: 'local-standin', URL: 'http://localhost:54998',
    ...WRONG, CMS_SUPABASE_URL: 'https://aaaaaaaaaaaaaaaaaaaa.invalid' });
  assert(!(r.stdout + r.stderr).includes('refusing a production build'), 'guard ran');
});
await test('deploy previews and local builds are not affected', () => {
  const r = exportRun({ CONTEXT: 'deploy-preview', SITE_NAME: 'wraptorsdubai', URL: 'https://wraptorsdubai.com' });
  assert(r.status === 0 && (r.stdout + r.stderr).includes('committed snapshot'), `exit ${r.status}`);
});

console.log('functions');
const realFetch = globalThis.fetch;
let fetched = [];
globalThis.fetch = async (url) => { fetched.push(String(url)); return new Response('{"message":"stub"}', { status: 400 }); };
const setEnv = (vars) => {
  for (const k of [...Object.keys(PROD), 'CMS_SITE_URL', 'CMS_NETLIFY_WEBHOOK_SECRET', 'NETLIFY_BUILD_HOOK_URL']) delete process.env[k];
  Object.assign(process.env, vars);
};
const publish = (await import(pathToFileURL(join(ROOT, 'netlify/functions/cms-publish.mjs')).href)).default;
const deployEvent = (await import(pathToFileURL(join(ROOT, 'netlify/functions/cms-deploy-event.mjs')).href)).default;
const LIVE_CTX = { site: { name: 'wraptorsdubai', url: 'https://wraptorsdubai.com' }, deploy: { context: 'production' } };
const publishReq = () => new Request('https://wraptorsdubai.com/api/cms-publish', {
  method: 'POST', headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' }, body: '{"action":"publish"}' });
function signed(body, secret) {
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const c = b64({ iss: 'netlify', sha256: createHash('sha256').update(body).digest('hex') });
  return `${h}.${c}.${createHmac('sha256', secret).update(`${h}.${c}`).digest('base64url')}`;
}

await test('cms-publish on the live site with another project: 500, database never called', async () => {
  setEnv(WRONG); fetched = [];
  const origError = console.error; console.error = () => {};
  const res = await publish(publishReq(), LIVE_CTX);
  console.error = origError;
  assert(res.status === 500, `status ${res.status}`);
  const body = await res.json();
  assert(!JSON.stringify(body).includes(OTHER_REF), 'response leaks configuration');
  assert(fetched.length === 0, `fetched ${fetched.join(', ')}`);
});
await test('cms-publish on the live site with production values reaches the database', async () => {
  setEnv(PROD); fetched = [];
  await publish(publishReq(), LIVE_CTX);
  assert(fetched.some((u) => u.startsWith(`https://${PROD_REF}.supabase.co/rest/v1/rpc/`)), `fetched ${fetched.join(', ')}`);
});
await test('cms-deploy-event: bad signature still 401; signed event with another project 500', async () => {
  setEnv({ ...WRONG, CMS_NETLIFY_WEBHOOK_SECRET: 'test-secret' }); fetched = [];
  const body = JSON.stringify({ title: 'CMS publish 00000000-0000-0000-0000-000000000000', state: 'ready', context: 'production' });
  const bad = await deployEvent(new Request('https://wraptorsdubai.com/api/cms-deploy-event', { method: 'POST', body, headers: { 'x-webhook-signature': 'x.y.z' } }), LIVE_CTX);
  assert(bad.status === 401, `bad sig ${bad.status}`);
  const origError = console.error; console.error = () => {};
  const res = await deployEvent(new Request('https://wraptorsdubai.com/api/cms-deploy-event', { method: 'POST', body, headers: { 'x-webhook-signature': signed(body, 'test-secret') } }), LIVE_CTX);
  console.error = origError;
  assert(res.status === 500, `status ${res.status}`);
  assert(fetched.length === 0, `fetched ${fetched.join(', ')}`);
});
await test('functions off the live site (local stand-in, no context) are not guarded', async () => {
  setEnv(WRONG); fetched = [];
  await publish(publishReq(), undefined);
  assert(fetched.length > 0, 'guard ran without a live context');
});
globalThis.fetch = realFetch;

console.log(`\n${passed} passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
