// End-to-end tests of CMS publishing: the real Netlify functions, the real
// database rules and the real build export, with Netlify and Supabase
// replaced by the local stand-ins (started fresh by this test).
//
//   npm run test:cms-publish
import { spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const API = 'http://localhost:54999';
const NET = 'http://localhost:54998';

// ── Stand-ins ─────────────────────────────────────────────────────────────────
const children = [];
function start(script, ready) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [join(ROOT, script)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(p);
    let out = '';
    const onData = (d) => { out += d; if (out.includes(ready)) resolve(p); };
    p.stdout.on('data', onData);
    p.stderr.on('data', onData);
    p.on('exit', (code) => reject(new Error(`${script} exited (${code}): ${out.slice(-400)}`)));
  });
}
async function stop() {
  await fetch(`${NET}/__shutdown`, { method: 'POST' }).catch(() => {});
  await new Promise((r) => setTimeout(r, 300));
  for (const c of children) { try { c.kill(); } catch { /* gone */ } }
}

// ── Helpers ───────────────────────────────────────────────────────────────────
const token = (sub, fva = [1, 1]) => `test.${Buffer.from(JSON.stringify({ sub, role: 'authenticated', fva })).toString('base64').replace(/=+$/, '')}`;
const T = {
  admin: token('user_testadmin1'), editor: token('user_testeditor1'),
  noMfa: token('user_testeditor1', [1, -1]), stranger: token('user_teststranger1'),
};
async function rpc(fn, args = {}, auth = T.editor, key = 'test-anon-key') {
  const res = await fetch(`${API}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: { apikey: key, Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(body?.message), { status: res.status, code: body?.code });
  return body;
}
const service = (fn, args) => rpc(fn, args, 'test-service-key', 'test-service-key');
async function act(body, auth = T.admin, method = 'POST') {
  const res = await fetch(`${NET}/api/cms-publish`, {
    method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const state = async (wait = 0) => (await fetch(`${NET}/__state?wait=${wait}`)).json();
const sim = (next) => fetch(`${NET}/__sim`, { method: 'POST', body: JSON.stringify({ next }) });
const requests = async () => (await rpc('cms_dashboard', {}, T.admin)).requests;
async function until(check, what, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}
const statusOf = async (id) => (await requests()).find((r) => r.id === id)?.status;
async function editArticle(slug, field, value, auth = T.editor) {
  const list = await rpc('cms_list_records', { p_type: 'article' }, auth);
  const row = list.find((r) => r.key === slug);
  const rec = await rpc('cms_get_record', { p_id: row.id }, auth);
  await rpc('cms_save', { p_record_id: rec.id, p_data: { ...rec.data, [field]: value }, p_expected_revision: rec.revisionId }, auth);
  return rec.id;
}
const liveContent = async (file) => (await fetch(`${NET}/__live/content/${file}`)).text();

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { failures.push(name); console.log(`  FAIL ${name}\n       ${e.message}`); }
}

// ── Run ───────────────────────────────────────────────────────────────────────
try {
  await start('supabase/tests/local-api.mjs', 'Supabase stand-in on');
  await start('supabase/tests/local-netlify.mjs', 'Netlify stand-in on');
  const { ARTICLES } = await import('../../src/data/articles.js');
  const A = ARTICLES.map((a) => a.slug);

  console.log('Endpoint security');
  await test('no token 401, non-member 403, no MFA 403; nothing built', async () => {
    assert.equal((await act({ action: 'publish' }, null)).status, 401);
    assert.equal((await act({ action: 'publish' }, T.stranger)).status, 403);
    assert.equal((await act({ action: 'publish' }, T.noMfa)).status, 403);
    assert.equal((await act({ action: 'rebuild' }, T.noMfa)).status, 403);
    assert.equal((await act({}, T.editor, 'GET')).status, 405);
    assert.equal((await act({ action: 'drop_tables' })).status, 400);
    assert.equal((await state()).builds.length, 0);
  });
  await test('editors cannot run admin-only restores through the endpoint', async () => {
    const r = await act({ action: 'restore_publication', publicationId: 1 }, T.editor);
    assert.equal(r.status, 403);
    assert.equal((await act({ action: 'republish_revision', revisionId: 1 }, T.editor)).status, 403);
  });
  await test('deploy events need Netlify\'s signature; unrelated deploys are ignored', async () => {
    const body = JSON.stringify({ title: 'CMS publish 00000000-0000-0000-0000-000000000000', state: 'ready', context: 'production' });
    const none = await fetch(`${NET}/api/cms-deploy-event`, { method: 'POST', body });
    assert.equal(none.status, 401);
    const forged = await fetch(`${NET}/api/cms-deploy-event`, { method: 'POST', body, headers: { 'X-Webhook-Signature': 'a.b.c' } });
    assert.equal(forged.status, 401);
    // Correct signature but wrong secret.
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const h = b64({ alg: 'HS256' }); const c = b64({ iss: 'netlify', sha256: createHash('sha256').update(body).digest('hex') });
    const wrong = `${h}.${c}.${createHmac('sha256', 'not-the-secret').update(`${h}.${c}`).digest('base64url')}`;
    assert.equal((await fetch(`${NET}/api/cms-deploy-event`, { method: 'POST', body, headers: { 'X-Webhook-Signature': wrong } })).status, 401);
  });

  console.log('\nPublishing');
  let firstPub;
  await test('publish selected: one build, only published content in it, verified live', async () => {
    const published = await editArticle(A[0], 'seoTitle', 'Published Change | Wraptors');
    await editArticle(A[1], 'seoTitle', 'Unpublished Draft | Wraptors');
    const r = await act({ action: 'publish', recordIds: [published] });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.buildStarted, true);
    await until(async () => (await statusOf(r.body.requestId)) === 'verified', 'verified');
    const s = await state(20000);
    assert.equal(s.builds.length, 1);
    assert.equal(s.live.publicationId, r.body.publicationId);
    firstPub = r.body.publicationId;
    const content = await liveContent('articles.generated.js');
    assert.ok(content.includes('Published Change | Wraptors'), 'published edit is in the build');
    assert.ok(!content.includes('Unpublished Draft | Wraptors'), 'the unpublished draft is not');
  });
  await test('a second click publishes nothing and starts no build', async () => {
    const before = (await state()).builds.length;
    const list = await rpc('cms_list_records', { p_type: 'article' });
    const r = await act({ action: 'publish', recordIds: [list.find((x) => x.key === A[0]).id] });
    assert.equal(r.body.nothingToPublish, true);
    assert.equal((await state(500)).builds.length, before);
  });
  await test('concurrent publishes: one build at a time, one follow-up, newest content wins', async () => {
    const before = (await state()).builds.length;
    await sim('slow');
    const id1 = await editArticle(A[2], 'excerpt', 'Concurrent one.');
    const id2 = await editArticle(A[3], 'excerpt', 'Concurrent two.');
    const id3 = await editArticle(A[4], 'excerpt', 'Concurrent three.');
    const [r1, r2, r3] = await Promise.all([
      act({ action: 'publish', recordIds: [id1] }), act({ action: 'publish', recordIds: [id2] }), act({ action: 'publish', recordIds: [id3] }),
    ]);
    const statuses = [r1, r2, r3].map((r) => r.body.status).sort();
    assert.deepEqual(statuses, ['queued', 'queued', 'requested'], JSON.stringify([r1.body, r2.body, r3.body]));
    await until(async () => (await state()).builds.length === before + 2 && (await state()).builds.every((b) => b.final), 'two builds', 45000);
    // "verified" follows the build's success once the live check has run, so
    // wait for every request to reach a final status before comparing.
    const mineNow = async () => (await requests()).filter((q) => [r1, r2, r3].some((r) => r.body.requestId === q.id)).map((q) => q.status).sort();
    await until(async () => (await mineNow()).every((st) => ['verified', 'failed', 'superseded'].includes(st)), 'final statuses', 15000);
    const mine = await mineNow();
    assert.deepEqual(mine, ['superseded', 'verified', 'verified']);
    const content = await liveContent('articles.generated.js');
    for (const t of ['Concurrent one.', 'Concurrent two.', 'Concurrent three.']) assert.ok(content.includes(t), t);
    assert.equal((await state(5000)).builds.length, before + 2, 'no third build');
  });

  console.log('\nFailures and recovery');
  await test('a failed build leaves the live site exactly as it was, and says so', async () => {
    const liveBefore = (await state()).live;
    const contentBefore = await liveContent('articles.generated.js');
    await sim('fail-build');
    const id = await editArticle(A[5], 'excerpt', 'This build will fail.');
    const r = await act({ action: 'publish', recordIds: [id] });
    await until(async () => (await statusOf(r.body.requestId)) === 'failed', 'failed');
    const after = await state(5000);
    assert.deepEqual(after.live, liveBefore);
    assert.equal(await liveContent('articles.generated.js'), contentBefore);
    assert.match((await requests()).find((q) => q.id === r.body.requestId).error, /non-zero exit code/);
  });
  await test('rebuild after the failure: the same content goes live', async () => {
    const r = await act({ action: 'rebuild' });
    assert.equal(r.status, 200); assert.equal(r.body.buildStarted, true);
    await until(async () => (await statusOf(r.body.requestId)) === 'verified', 'verified');
    assert.ok((await liveContent('articles.generated.js')).includes('This build will fail.'));
  });
  await test('CMS unreachable during the build: build fails safely, site unchanged', async () => {
    const liveBefore = (await state()).live;
    await sim('db-down');
    const id = await editArticle(A[6], 'excerpt', 'Database down during build.');
    const r = await act({ action: 'publish', recordIds: [id] });
    await until(async () => (await statusOf(r.body.requestId)) === 'failed', 'failed');
    const s = await state(5000);
    assert.deepEqual(s.live, liveBefore);
    assert.match(s.builds.at(-1).log, /could not read the CMS|FAILED/);
  });
  await test('build hook unreachable: reported as failed at once, not left waiting', async () => {
    const before = (await state()).builds.length;
    await sim('hook-down');
    const r = await act({ action: 'rebuild' });
    assert.equal(r.status, 502);
    assert.match(r.body.message, /build could not start/);
    assert.equal(await statusOf(r.body.requestId), 'failed');
    assert.equal((await state(500)).builds.length, before);
  });
  await test('interrupted build (never reports back) stops blocking after the timeout', async () => {
    await sim('interrupt');
    const r = await act({ action: 'rebuild' });
    await until(async () => (await statusOf(r.body.requestId)) === 'building', 'building');
    // While it hangs, a new publish just waits.
    const id = await editArticle(A[7], 'excerpt', 'After an interrupted build.');
    const waiting = await act({ action: 'publish', recordIds: [id] });
    assert.equal(waiting.body.status, 'queued');
    // The silent build times out (0 minutes here), so the next request runs.
    await service('cms_admin_set_stale_build_minutes', { p_minutes: 0 });
    const again = await act({ action: 'rebuild' });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.buildStarted, true);
    await until(async () => (await statusOf(again.body.requestId)) === 'verified', 'verified');
    await service('cms_admin_set_stale_build_minutes', { p_minutes: 45 });
    assert.equal(await statusOf(r.body.requestId), 'failed');
    assert.equal(await statusOf(waiting.body.requestId), 'superseded');
    assert.ok((await liveContent('articles.generated.js')).includes('After an interrupted build.'));
  });
  await test('late or repeated events cannot move a finished build backwards', async () => {
    const last = (await requests()).find((q) => q.status === 'verified');
    const body = JSON.stringify({ title: `CMS publish ${last.id}`, state: 'building', context: 'production' });
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const h = b64({ alg: 'HS256' }); const c = b64({ iss: 'netlify', sha256: createHash('sha256').update(body).digest('hex') });
    const sig = `${h}.${c}.${createHmac('sha256', 'local-webhook-jws-secret').update(`${h}.${c}`).digest('base64url')}`;
    const res = await fetch(`${NET}/api/cms-deploy-event`, { method: 'POST', body, headers: { 'X-Webhook-Signature': sig } });
    assert.equal(res.status, 200);
    assert.equal(await statusOf(last.id), 'verified');
  });

  console.log('\nRestores through the endpoint');
  await test('admin restores the first publication: build runs, live site shows it', async () => {
    const r = await act({ action: 'restore_publication', publicationId: firstPub, keepNewerDrafts: true }, T.admin);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await until(async () => (await statusOf(r.body.requestId)) === 'verified', 'verified');
    const content = await liveContent('articles.generated.js');
    assert.ok(content.includes('Published Change | Wraptors'));
    assert.ok(!content.includes('Concurrent one.'), 'later publishes are gone from the live site');
  });
  await test('admin with an old second factor is asked again (no build until verified)', async () => {
    const before = (await state()).builds.length;
    const r = await act({ action: 'restore_publication', publicationId: firstPub }, token('user_testadmin1', [1, 30]));
    assert.equal(r.status, 403); assert.equal(r.body.hint, 'reverify');
    assert.equal((await state(500)).builds.length, before);
  });
  await test('check the live site again on request', async () => {
    const r = await act({ action: 'check_live' });
    assert.equal(r.status, 200);
  });

  console.log('\nSEO editor safeguards through the endpoint (migration 10)');
  const QUOTA_MSG = "You've used your 2 publishing deployments for today. To help manage our Netlify credits, you can publish again tomorrow.";
  const idle = () => until(async () => !(await requests()).some((q) => ['requested', 'queued', 'building'].includes(q.status)), 'no build on its way', 60000);
  await test('an SEO editor cannot rebuild; no build starts', async () => {
    await idle();
    const before = (await state(20000)).builds.length;
    const r = await act({ action: 'rebuild' }, T.editor);
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal((await state(500)).builds.length, before);
  });
  await test("an SEO editor cannot publish someone else's unfinished draft; no build starts", async () => {
    const before = (await state(20000)).builds.length;
    const id = await editArticle(A[5], 'seoTitle', 'Admin draft | Wraptors', T.admin);
    const r = await act({ action: 'publish', recordIds: [id] }, T.editor);
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.match(r.body.message, /unpublished work by someone else/);
    assert.equal((await state(500)).builds.length, before);
  });
  await test('a failed build does not count; after 2 successful publishes the 3rd is refused with the agreed message and no build', async () => {
    await idle();
    // 1. A publish whose build fails: does not count.
    await sim('fail-build');
    const f0 = await editArticle(A[6], 'excerpt', 'Editor attempt that fails');
    const r0 = await act({ action: 'publish', recordIds: [f0] }, T.editor);
    assert.equal(r0.status, 200, JSON.stringify(r0.body));
    await until(async () => (await statusOf(r0.body.requestId)) === 'failed', 'failed');
    // 2 and 3. Two successful publishes.
    for (const [i, slug] of [[1, A[7]], [2, A[8]]]) {
      const id = await editArticle(slug, 'seoTitle', `Editor publish ${i} | Wraptors`);
      const r = await act({ action: 'publish', recordIds: [id] }, T.editor);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      await until(async () => ['succeeded', 'verified'].includes(await statusOf(r.body.requestId)), `publish ${i} built`);
    }
    // 4. The third successful attempt of the day: refused before anything happens.
    await idle();
    const before = (await state(20000)).builds.length;
    const pubsBefore = (await rpc('cms_list_publications', {}, T.admin)).length;
    const id3 = await editArticle(A[9], 'seoTitle', 'Editor publish 3 | Wraptors');
    const r3 = await act({ action: 'publish', recordIds: [id3] }, T.editor);
    assert.equal(r3.status, 403, JSON.stringify(r3.body));
    assert.equal(r3.body.message, QUOTA_MSG);
    assert.equal(r3.body.hint, 'quota');
    assert.equal((await state(1500)).builds.length, before, 'no build for the blocked attempt');
    assert.equal((await rpc('cms_list_publications', {}, T.admin)).length, pubsBefore, 'no publication for the blocked attempt');
    assert.ok(!(await liveContent('articles.generated.js')).includes('Editor publish 3'), 'blocked content is not live');
    // The admin can still publish it.
    const ra = await act({ action: 'publish', recordIds: [id3] }, T.admin);
    assert.equal(ra.status, 200, JSON.stringify(ra.body));
    await until(async () => ['succeeded', 'verified'].includes(await statusOf(ra.body.requestId)), 'admin publish built');
  });
} finally {
  await stop();
}

console.log(`\n${passed} passed, ${failures.length} failed.`);
process.exit(failures.length ? 1 : 0);
