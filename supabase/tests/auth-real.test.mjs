// Supabase Auth sign-in, tested for real: a real Supabase Auth server issues
// the tokens, real TOTP codes are computed from the enrolled secret, and the
// real migrations (1-9) decide. Runs ONLY against a local Supabase stack
// (Docker, `npx supabase start`); it refuses any other address.
//
// The local stack should mirror the planned project settings: sign-up off,
// TOTP enroll + verify on (config: auth.enable_signup = false,
// auth.mfa.totp.enroll_enabled = verify_enabled = true), migrations 1-9.
//
//   CMS_LOCAL_SUPABASE_URL=http://127.0.0.1:54321 CMS_LOCAL_ANON_KEY=… CMS_LOCAL_SERVICE_KEY=… \
//     node supabase/tests/auth-real.test.mjs            (about 12 minutes: it waits out the
//                                                         real 10-minute fresh-MFA window)
// CMS_AUTH_REAL_QUICK=1 skips the 11-minute wait.
//
// Invite and reset links are made by the real scripts/cms-users.mjs in a
// throwaway copy and read from its cms-link.local; nothing secret is printed.
import { createHmac } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { ROOT, contentToRecords, parseRedirectsFile } from '../../scripts/cms/lib.mjs';
import { ARTICLES, CATEGORIES } from '../../src/data/articles.js';
import { LOCATIONS } from '../../src/data/geoLocations.js';
import { FOCUS_PAGES, SERVICE_DETAILS } from '../../src/data/serviceSeo.js';
import { SERVICE_FAQS } from '../../src/data/serviceFaqs.js';
import { SERVICE_PAGES } from '../../src/data/servicePages.js';
import { PAGE_SEO } from '../../src/data/pageSeo.js';

const URL_ = process.env.CMS_LOCAL_SUPABASE_URL ?? '';
const ANON = process.env.CMS_LOCAL_ANON_KEY ?? '';
const SERVICE = process.env.CMS_LOCAL_SERVICE_KEY ?? '';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(URL_) || !ANON || !SERVICE) {
  console.error('Refusing: set CMS_LOCAL_SUPABASE_URL (http://127.0.0.1:<port>, a LOCAL stack only), CMS_LOCAL_ANON_KEY and CMS_LOCAL_SERVICE_KEY.');
  process.exit(1);
}
const QUICK = process.env.CMS_AUTH_REAL_QUICK === '1';
const run = `${Date.now().toString(36)}`;
const ADMIN_EMAIL = `cms-admin-${run}@example.test`;
const EDITOR_EMAIL = `cms-editor-${run}@example.test`;
const PASSWORD = `Pw-${run}-correct-horse-battery`;
const PASSWORD2 = `Pw2-${run}-staple-lantern-river`;

// ── Helpers ───────────────────────────────────────────────────────────────────
const newClient = () => createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
const claims = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// RFC 6238 TOTP (SHA-1, 6 digits, 30 s), from the base32 secret Supabase returns.
function totp(secret, t = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secret.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(t / 1000 / 30)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}
// A code from a fresh 30-second window, so no code is ever reused.
let lastStep = 0;
async function freshCode(secret) {
  let step = Math.floor(Date.now() / 30000);
  if (step <= lastStep) { await sleep((lastStep + 1) * 30000 - Date.now() + 300); step = Math.floor(Date.now() / 30000); }
  lastStep = step;
  return totp(secret);
}

// The real cms-users script, in a throwaway copy pointed at the local stack.
const WORK = mkdtempSync(join(tmpdir(), 'cms-auth-real-'));
cpSync(join(ROOT, 'scripts'), join(WORK, 'scripts'), { recursive: true });
cpSync(join(ROOT, 'netlify', 'lib'), join(WORK, 'netlify', 'lib'), { recursive: true });
writeFileSync(join(WORK, '.env.cms.local'), `SUPABASE_URL=${URL_}\nSUPABASE_SERVICE_ROLE_KEY=${SERVICE}\n`);
const LINK = join(WORK, 'cms-link.local');
function cmsUsers(...args) {
  const r = spawnSync(process.execPath, [join(WORK, 'scripts', 'cms-users.mjs'), ...args], { cwd: WORK, encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
  const out = `${r.stdout}${r.stderr}`;
  if (existsSync(LINK)) {
    const hash = /token_hash=([^\s&]+)/.exec(readFileSync(LINK, 'utf8'))?.[1];
    if (hash) assert.ok(!out.includes(hash), 'the script printed the link');
  }
  return { status: r.status, out };
}
function takeLink(type) {
  const text = readFileSync(LINK, 'utf8');
  rmSync(LINK);
  const m = /^(http:\/\/localhost:5175\/admin\/sign-in\?type=(invite|recovery)&token_hash=[^\s]+)$/m.exec(text);
  assert.ok(m, 'link file has one sign-in link for the local admin');
  assert.equal(m[2], type);
  return new URL(m[1]).searchParams.get('token_hash');
}

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { failures.push(name); console.log(`  FAIL ${name}\n       ${String(e.message).split('\n').join('\n       ')}`); }
}
const access = async (c) => { const { data, error } = await c.rpc('get_my_cms_access'); if (error) throw error; return data; };
const refused = (r) => { assert.ok(r.error, 'expected a refusal'); assert.equal(r.error.code, '42501', `${r.error.code} ${r.error.message}`); };

// ── Setup: content in the local database (the real import path) ──────────────
const service = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
{
  const { data: exp } = await newClient().rpc('cms_export_published');
  if (!exp?.publicationId) {
    const records = contentToRecords({ ARTICLES, CATEGORIES, LOCATIONS, FOCUS_PAGES, SERVICE_DETAILS, SERVICE_FAQS, SERVICE_PAGES, PAGE_SEO,
      REDIRECTS: parseRedirectsFile(readFileSync(join(ROOT, 'public/_redirects'), 'utf8')) });
    const { data, error } = await service.rpc('cms_seed_import', { p_records: records, p_apply: true });
    if (error) throw error;
    console.log(`Seeded the local stack: ${data.inserted} records.`);
  }
}
const draft = (slug) => ({ ...ARTICLES[1], slug, title: `Auth test ${slug}`, relatedArticles: [] });

console.log('Invitation only');
await test('public sign-up is refused', async () => {
  const { error } = await newClient().auth.signUp({ email: `stranger-${run}@example.test`, password: PASSWORD });
  assert.ok(error, 'sign-up succeeded');
  assert.match(error.message, /signup|sign up|not allowed|disabled/i);
});
let adminId;
const admin = newClient();
let adminSecret;
await test('invite (real cms-users script): account + membership + one-time link in cms-link.local, nothing printed', async () => {
  const dry = cmsUsers('invite', ADMIN_EMAIL, '--role', 'admin', '--label', 'Auth test admin', '--site', 'http://localhost:5175');
  assert.equal(dry.status, 0, dry.out); assert.match(dry.out, /Dry run/); assert.ok(!existsSync(LINK), 'dry run wrote a link');
  const r = cmsUsers('invite', ADMIN_EMAIL, '--role', 'admin', '--label', 'Auth test admin', '--site', 'http://localhost:5175', '--yes');
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /It is not shown here/);
  const { error, data } = await admin.auth.verifyOtp({ token_hash: takeLink('invite'), type: 'invite' });
  if (error) throw error;
  adminId = data.user.id;
  const again = await newClient().auth.verifyOtp({ token_hash: 'x'.repeat(56), type: 'invite' });
  assert.ok(again.error, 'a made-up link was accepted');
});
await test('after the link: password only (aal1) is a member with NO access', async () => {
  const c = claims((await admin.auth.getSession()).data.session.access_token);
  assert.equal(c.aal, 'aal1'); assert.ok(c.session_id, 'session_id claim');
  const a = await access(admin);
  assert.equal(a.member, true); assert.equal(a.mfaOk, false); assert.equal(a.role, null);
  refused(await admin.rpc('cms_create', { p_type: 'article', p_data: draft(`aal1-${run}`) }));
  const { error } = await admin.auth.updateUser({ password: PASSWORD });
  if (error) throw error;
});

console.log('\nAuthenticator (TOTP) and the aal2 claim');
await test('enrol an authenticator; a wrong code is refused; the right code gives aal2 + a totp amr entry', async () => {
  const { data: f, error } = await admin.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'test phone' });
  if (error) throw error;
  adminSecret = f.totp.secret;
  const bad = await admin.auth.mfa.challengeAndVerify({ factorId: f.id, code: totp(adminSecret) === '000000' ? '111111' : '000000' });
  assert.ok(bad.error, 'wrong code accepted');
  const ok = await admin.auth.mfa.challengeAndVerify({ factorId: f.id, code: await freshCode(adminSecret) });
  if (ok.error) throw ok.error;
  const c = claims((await admin.auth.getSession()).data.session.access_token);
  assert.equal(c.aal, 'aal2');
  const t = c.amr.find((m) => m.method === 'totp');
  assert.ok(t && Math.abs(Date.now() / 1000 - t.timestamp) < 60, `amr ${JSON.stringify(c.amr)}`);
});
let t0;
const drafts = {};
await test('aal2: admin access, writes allowed and audited as this user', async () => {
  t0 = Date.now();
  const a = await access(admin);
  assert.equal(a.role, 'admin'); assert.equal(a.mfaOk, true); assert.equal(a.freshMfa, true);
  for (const k of ['early', 'late']) {
    const { data, error } = await admin.rpc('cms_create', { p_type: 'article', p_data: draft(`${k}-${run}`) });
    if (error) throw error;
    drafts[k] = data;
  }
  const { data: log, error } = await admin.rpc('cms_activity', { p_limit: 5 });
  if (error) throw error;
  assert.ok(log.some((x) => x.action === 'create' && x.actor === 'You'), JSON.stringify(log.slice(0, 2)));
});
await test('signing in again needs the code: password alone is aal1 again, no access', async () => {
  const c = newClient();
  const { error } = await c.auth.signInWithPassword({ email: ADMIN_EMAIL, password: PASSWORD });
  if (error) throw error;
  const { data } = await c.auth.mfa.getAuthenticatorAssuranceLevel();
  assert.equal(data.currentLevel, 'aal1'); assert.equal(data.nextLevel, 'aal2');
  assert.equal((await access(c)).role, null);
  await c.auth.signOut({ scope: 'local' });
});

console.log(`\nFresh-MFA rule (10 minutes), real time${QUICK ? ' [QUICK: skipped]' : ''}`);
if (!QUICK) {
  await test('9.5 minutes after the code: still fresh, a destructive action works', async () => {
    await sleep(Math.max(0, t0 + 9.5 * 60000 - Date.now()));
    // Keep the token valid for the database without touching amr: a refresh keeps the same amr.
    const a = await access(admin);
    assert.equal(a.freshMfa, true, JSON.stringify(a));
    const { error } = await admin.rpc('cms_delete', { p_record_id: drafts.early.id, p_expected_revision: drafts.early.revisionId });
    if (error) throw error;
  });
  await test('11 minutes after the code: not fresh; delete refused with "reverify"', async () => {
    await sleep(Math.max(0, t0 + 11 * 60000 + 5000 - Date.now()));
    const a = await access(admin);
    assert.equal(a.role, 'admin'); assert.equal(a.freshMfa, false, JSON.stringify(a));
    const r = await admin.rpc('cms_delete', { p_record_id: drafts.late.id, p_expected_revision: drafts.late.revisionId });
    refused(r);
    assert.equal(r.error.hint, 'reverify');
  });
  await test('a token refresh alone does not make it fresh again', async () => {
    const { error } = await admin.auth.refreshSession();
    if (error) throw error;
    assert.equal((await access(admin)).freshMfa, false);
  });
  await test('re-verifying with a new authenticator code makes it fresh; the delete then works', async () => {
    const [factor] = (await admin.auth.mfa.listFactors()).data.totp;
    const { error } = await admin.auth.mfa.challengeAndVerify({ factorId: factor.id, code: await freshCode(adminSecret) });
    if (error) throw error;
    const c = claims((await admin.auth.getSession()).data.session.access_token);
    assert.ok(Date.now() / 1000 - c.amr.find((m) => m.method === 'totp').timestamp < 60, 'amr totp timestamp was not updated');
    assert.equal((await access(admin)).freshMfa, true);
    const r = await admin.rpc('cms_delete', { p_record_id: drafts.late.id, p_expected_revision: drafts.late.revisionId });
    if (r.error) throw r.error;
  });
}

console.log('\nSEO editor, revocation, sign-out');
const editor = newClient();
let editorSecret;
await test('SEO editor: invited, password, authenticator; editor permissions only', async () => {
  const r = cmsUsers('invite', EDITOR_EMAIL, '--role', 'seo_editor', '--label', 'Auth test editor', '--site', 'http://localhost:5175', '--yes');
  assert.equal(r.status, 0, r.out);
  const v = await editor.auth.verifyOtp({ token_hash: takeLink('invite'), type: 'invite' });
  if (v.error) throw v.error;
  await editor.auth.updateUser({ password: PASSWORD });
  const { data: f } = await editor.auth.mfa.enroll({ factorType: 'totp' });
  editorSecret = f.totp.secret;
  const ok = await editor.auth.mfa.challengeAndVerify({ factorId: f.id, code: await freshCode(editorSecret) });
  if (ok.error) throw ok.error;
  assert.equal((await access(editor)).role, 'seo_editor');
  const { error } = await editor.rpc('cms_create', { p_type: 'article', p_data: draft(`editor-${run}`) });
  if (error) throw error;
  refused(await editor.rpc('cms_create', { p_type: 'location', p_data: { ...LOCATIONS[0], slug: `area-${run}` } }));
});
await test('deactivate (script) cuts access at once, same token; activate restores it', async () => {
  let r = cmsUsers('deactivate', EDITOR_EMAIL, '--yes'); assert.equal(r.status, 0, r.out);
  assert.equal((await access(editor)).role, null);
  r = cmsUsers('activate', EDITOR_EMAIL, '--yes'); assert.equal(r.status, 0, r.out);
  assert.equal((await access(editor)).role, 'seo_editor');
});
await test('list shows Supabase Auth members with email and authenticator status', async () => {
  const r = cmsUsers('list');
  assert.equal(r.status, 0, r.out);
  assert.ok(r.out.includes(EDITOR_EMAIL) && r.out.includes(ADMIN_EMAIL), r.out);
  assert.match(r.out, /authenticator set up \(1\)/);
});
await test('sign-out ends the session: the old access token is refused by the database', async () => {
  const old = (await editor.auth.getSession()).data.session.access_token;
  await editor.auth.signOut({ scope: 'local' });
  const raw = await fetch(`${URL_}/rest/v1/rpc/get_my_cms_access`, { method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${old}`, 'Content-Type': 'application/json' }, body: '{}' });
  const a = await raw.json();
  assert.equal(a.role ?? null, null, JSON.stringify(a));
});

console.log('\nLost authenticator and password reset');
await test('reset-mfa (script) removes the authenticator; next sign-in must enrol a new one', async () => {
  const r = cmsUsers('reset-mfa', EDITOR_EMAIL, '--yes'); assert.equal(r.status, 0, r.out);
  const c = newClient();
  const { error } = await c.auth.signInWithPassword({ email: EDITOR_EMAIL, password: PASSWORD });
  if (error) throw error;
  const { data } = await c.auth.mfa.getAuthenticatorAssuranceLevel();
  assert.equal(data.nextLevel, 'aal1', 'still has a factor');
  assert.equal((await access(c)).role, null);
  const { data: f } = await c.auth.mfa.enroll({ factorType: 'totp' });
  const ok = await c.auth.mfa.challengeAndVerify({ factorId: f.id, code: await freshCode(f.totp.secret) });
  if (ok.error) throw ok.error;
  assert.equal((await access(c)).role, 'seo_editor');
  await c.auth.signOut({ scope: 'local' });
});
await test('reset-password (script): link, then the authenticator code, then a new password', async () => {
  const r = cmsUsers('reset-password', ADMIN_EMAIL, '--site', 'http://localhost:5175', '--yes'); assert.equal(r.status, 0, r.out);
  const c = newClient();
  const v = await c.auth.verifyOtp({ token_hash: takeLink('recovery'), type: 'recovery' });
  if (v.error) throw v.error;
  assert.equal((await access(c)).role, null, 'a reset link alone gives access');
  const early = await c.auth.updateUser({ password: PASSWORD2 });
  console.log(`       (password change before the code: ${early.error ? `refused, "${early.error.message}"` : 'allowed by Supabase'})`);
  const [factor] = (await c.auth.mfa.listFactors()).data.totp;
  const ok = await c.auth.mfa.challengeAndVerify({ factorId: factor.id, code: await freshCode(adminSecret) });
  if (ok.error) throw ok.error;
  const { error } = await c.auth.updateUser({ password: PASSWORD2 });
  if (error) throw error;
  assert.equal((await access(c)).role, 'admin');
  const fresh = newClient();
  assert.ok((await fresh.auth.signInWithPassword({ email: ADMIN_EMAIL, password: PASSWORD2 })).error == null, 'new password does not work');
});
await test('remove (script) ends membership; the last-admin guard still holds', async () => {
  const r = cmsUsers('remove', EDITOR_EMAIL, '--yes'); assert.equal(r.status, 0, r.out);
  assert.ok(!cmsUsers('list').out.includes(EDITOR_EMAIL), 'still listed');
  const { data: members } = await service.rpc('cms_admin_list_users');
  const otherAdmins = members.filter((m) => m.role === 'admin' && m.active && m.clerk_user_id !== adminId);
  for (const m of otherAdmins) { // earlier runs' admins, so this one is the last
    const d = await service.rpc('cms_admin_set_user_active', { p_clerk_user_id: m.clerk_user_id, p_active: false });
    if (d.error) throw d.error;
  }
  const last = cmsUsers('remove', ADMIN_EMAIL, '--yes');
  assert.notEqual(last.status, 0, 'the only admin was removed');
  assert.match(last.out, /last active admin/);
});

rmSync(WORK, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failures.length} failed.`);
process.exit(failures.length ? 1 : 0);
