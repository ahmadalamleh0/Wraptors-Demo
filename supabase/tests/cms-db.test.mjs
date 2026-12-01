// CMS database security and workflow tests.
//
// Runs every migration in supabase/migrations on a fresh in-memory Postgres
// (PGlite, no network, no Docker), seeds it with the real Wraptors content
// from src/data plus the 15 legacy redirects, then checks the role matrix,
// the MFA enforcement, publishing, export, restore and media rules from the
// approved plan (S1-S5) by calling the RPCs as each kind of caller.
//
//   npm run test:cms-db
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

import { ARTICLES, CATEGORIES } from '../../src/data/articles.js';
import { LOCATIONS } from '../../src/data/geoLocations.js';
import { FOCUS_PAGES, SERVICE_DETAILS } from '../../src/data/serviceSeo.js';
import { SERVICE_FAQS } from '../../src/data/serviceFaqs.js';
import { SERVICE_PAGES } from '../../src/data/servicePages.js';
import { SECTION_TYPES, SERVICE_PAGE_DEFS, validateServicePage } from '../../src/data/servicePageSections.js';
import { PAGE_SEO } from '../../src/data/pageSeo.js';
import { contentToRecords, parseRedirectsFile, recordsToContent } from '../../scripts/cms/lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = new PGlite();

// ── Callers ───────────────────────────────────────────────────────────────────
const tok = (sub, fva = [1, 1], extra = {}) => ({ sub, role: 'authenticated', fva, ...extra });
const WHO = {
  anon:        { role: 'anon', claims: { role: 'anon' } },
  service:     { role: 'service_role', claims: { role: 'service_role' } },
  admin:       { role: 'authenticated', claims: tok('user_admin1') },
  adminStale:  { role: 'authenticated', claims: tok('user_admin1', [40, 40]) },
  editor:      { role: 'authenticated', claims: tok('user_editor1', [2, 2]) },
  editorNoMfa: { role: 'authenticated', claims: tok('user_editor1', [2, -1]) },
  editorNoFva: { role: 'authenticated', claims: { sub: 'user_editor1', role: 'authenticated' } },
  pending:     { role: 'authenticated', claims: tok('user_editor1', [2, 2], { sts: 'pending' }) },
  inactive:    { role: 'authenticated', claims: tok('user_former1') },
  stranger:    { role: 'authenticated', claims: tok('user_stranger1') },
  wrongClaim:  { role: 'authenticated', claims: { sub: 'user_editor1', role: 'anon', fva: [1, 1] } },
};

async function as(who, sql, params = []) {
  const w = WHO[who];
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify(w.claims)]);
  await db.exec(`set role ${w.role}`);
  try {
    const r = await db.query(sql, params);
    return { ok: true, rows: r.rows, affected: r.affectedRows };
  } catch (e) {
    return { ok: false, code: e.code, message: e.message };
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claims', '', false)`);
  }
}
const sys = async (sql, params = []) => (await db.query(sql, params)).rows;
const rpc1 = async (who, sql, params) => {
  const r = await as(who, sql, params);
  if (!r.ok) throw new Error(`${who}: ${r.code} ${r.message}`);
  return Object.values(r.rows[0] ?? {})[0];
};

// ── Tiny runner ───────────────────────────────────────────────────────────────
let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { failures.push(name); console.log(`  FAIL ${name}\n       ${e.message.split('\n').join('\n       ')}`); }
}
const denied = (r, code = '42501') => {
  assert.equal(r.ok, false, `expected refusal ${code}, got success`);
  assert.equal(r.code, code, `expected ${code}, got ${r.code}: ${r.message}`);
};
const allowed = (r) => assert.equal(r.ok, true, `expected success, got ${r.code}: ${r.message}`);

// ── Setup ─────────────────────────────────────────────────────────────────────
await db.exec(readFileSync(join(ROOT, 'supabase/tests/supabase-stub.sql'), 'utf8'));
const migrations = readdirSync(join(ROOT, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
for (const file of migrations) {
  try { await db.exec(readFileSync(join(ROOT, 'supabase/migrations', file), 'utf8')); }
  catch (e) { console.error(`Migration ${file} failed: ${e.message}`); process.exit(1); }
}
console.log(`Applied ${migrations.length} migrations.`);

await sys(`insert into private.cms_users (clerk_user_id, label, role, active) values
  ('user_admin1', 'Owner', 'admin', true), ('user_editor1', 'SEO specialist', 'seo_editor', true),
  ('user_former1', 'Former editor', 'seo_editor', false)`);

// Seed the real content through the real import path (cms_seed_import, as the
// service role), exactly as scripts/cms-seed.mjs does.
const SEED_CONTENT = { ARTICLES, CATEGORIES, LOCATIONS, FOCUS_PAGES, SERVICE_DETAILS, SERVICE_FAQS, SERVICE_PAGES, PAGE_SEO,
  REDIRECTS: parseRedirectsFile(readFileSync(join(ROOT, 'public/_redirects'), 'utf8')) };
const SEED_RECORDS = contentToRecords(SEED_CONTENT);
const dryRun = await rpc1('service', `select public.cms_seed_import($1::jsonb, false)`, [JSON.stringify(SEED_RECORDS)]);
const seeded = await rpc1('service', `select public.cms_seed_import($1::jsonb, true)`, [JSON.stringify(SEED_RECORDS)]);
const seedErrors = seeded.errors.map((e) => `${e.type} ${e.key}: ${e.error}`);
console.log(`Seeded ${seeded.inserted} records (${seedErrors.length} rejected; dry run counted ${dryRun.toInsert}).\n`);

const rec = async (type, key) => (await sys(
  `select * from public.cms_records where content_type = $1 and record_key = $2 and state <> 'deleted'`, [type, key]))[0];
const exported = async () => rpc1('anon', `select public.cms_export_published()`);
const exportedData = async (type, key) => (await exported()).records.find((r) => r.type === type && r.key === key)?.data;

const A1 = ARTICLES[0].slug;                         // car-wrap-dubai-summer-heat
const A_REFERENCED = ARTICLES.find((a) => ARTICLES.some((b) => b.relatedArticles.includes(a.slug))).slug;
const A_LEAF = 'test-archive-article';

// ── Tests ─────────────────────────────────────────────────────────────────────
console.log('Seed');
await test('every real record passes database validation', async () => {
  assert.deepEqual(seedErrors, []);
  assert.equal(seeded.inserted, SEED_RECORDS.length);
  assert.equal(dryRun.applied, false);
  assert.equal(dryRun.toInsert, SEED_RECORDS.length);
});
await test('the dry run wrote nothing and the seed is one published snapshot', async () => {
  assert.equal((await sys(`select count(*)::int n from public.cms_publications`))[0].n, 1);
  assert.equal((await sys(`select count(*)::int n from public.cms_records where state = 'published'`))[0].n, SEED_RECORDS.length);
});
await test('seeding again changes nothing; differing content is reported, never overwritten', async () => {
  const again = await rpc1('service', `select public.cms_seed_import($1::jsonb, true)`, [JSON.stringify(SEED_RECORDS)]);
  assert.equal(again.applied, false); assert.equal(again.unchanged, SEED_RECORDS.length); assert.deepEqual(again.conflicts, []);
  const changed = SEED_RECORDS.map((r) => (r.type === 'article' && r.key === ARTICLES[0].slug ? { ...r, data: { ...r.data, title: 'Other' } } : r));
  const conflict = await rpc1('service', `select public.cms_seed_import($1::jsonb, true)`, [JSON.stringify(changed)]);
  assert.equal(conflict.conflicts.length, 1);
  assert.equal((await sys(`select data->>'title' t from public.cms_records where record_key = $1`, [ARTICLES[0].slug]))[0].t, ARTICLES[0].title);
  const bad = await rpc1('service', `select public.cms_seed_import($1::jsonb, true)`,
    [JSON.stringify([...SEED_RECORDS, { type: 'article', key: 'broken', data: { title: 'x' }, sort: 1 }])]);
  assert.equal(bad.applied, false); assert.equal(bad.errors.length, 1);
  denied(await as('admin', `select public.cms_seed_import('[]'::jsonb, true)`));
});
await test('export round trip: published records rebuild the site data modules byte for byte', async () => {
  const ex = await exported();
  assert.equal(ex.records.length, ex.manifestSize);
  const back = recordsToContent(ex.records, SEED_CONTENT);
  for (const k of Object.keys(SEED_CONTENT)) assert.equal(JSON.stringify(back[k]), JSON.stringify(SEED_CONTENT[k]), k);
  assert.equal(ex.minCounts.redirect_legacy, 15);
});
await test('export floors: admin-only, with a fresh second factor', async () => {
  denied(await as('editor', `select public.cms_set_export_floor('article', 0)`));
  denied(await as('adminStale', `select public.cms_set_export_floor('article', 0)`));
  denied(await as('admin', `select public.cms_set_export_floor('nonsense', 1)`), 'CM422');
  allowed(await as('admin', `select public.cms_set_export_floor('article', 1)`));
});
await test('anon export of the seed equals the source modules exactly', async () => {
  const ex = await exported();
  assert.equal(ex.records.filter((r) => r.type === 'article').length, ARTICLES.length);
  for (const a of ARTICLES) assert.deepEqual(ex.records.find((r) => r.type === 'article' && r.key === a.slug).data, a);
  for (const l of LOCATIONS) assert.deepEqual(ex.records.find((r) => r.type === 'location' && r.key === l.slug).data, l);
  for (const f of FOCUS_PAGES) assert.deepEqual(ex.records.find((r) => r.type === 'focus_page' && r.key === f.slug).data, f);
  for (const [k, v] of Object.entries(SERVICE_FAQS)) assert.deepEqual(ex.records.find((r) => r.type === 'service_faqs' && r.key === k).data, v);
  assert.equal(ex.records.filter((r) => r.type === 'redirect' && r.data.source === 'legacy').length, 15);
});

console.log('\nS1 access and MFA');
await test('RLS is on for every CMS table, public and private', async () => {
  const rows = await sys(`select n.nspname || '.' || c.relname t, c.relrowsecurity rls from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and ((n.nspname = 'public' and c.relname like 'cms\\_%') or n.nspname = 'private')`);
  assert.ok(rows.length >= 13);
  assert.deepEqual(rows.filter((r) => !r.rls).map((r) => r.t), []);
});
await test('only the intended functions are executable by anon and authenticated', async () => {
  const rows = await sys(`select n.nspname || '.' || p.proname f,
      has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') authd
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')`);
  const anonOk = new Set(['public.cms_export_published', 'public.cms_record_deploy_event']);
  const authOk = new Set(['public.cms_export_published', 'private.cms_role', 'private.media_purgeable', 'public.get_my_cms_access',
    'public.cms_save', 'public.cms_create', 'public.cms_archive', 'public.cms_unarchive', 'public.cms_delete', 'public.cms_change_slug',
    'public.cms_pending_changes', 'public.cms_request_publish', 'public.cms_restore_revision', 'public.cms_republish_revision',
    'public.cms_restore_publication', 'public.cms_register_media', 'public.cms_set_media_alt', 'public.cms_set_image_alt',
    'public.cms_delete_media', 'public.cms_set_export_floor', 'public.cms_list_records', 'public.cms_get_record',
    'public.cms_record_history', 'public.cms_dashboard', 'public.cms_activity', 'public.cms_list_publications',
    'public.cms_publication_diff', 'public.cms_list_media', 'public.cms_seo_overview', 'public.cms_request_rebuild']);
  assert.deepEqual(rows.filter((r) => r.anon && !anonOk.has(r.f)).map((r) => r.f), []);
  assert.deepEqual(rows.filter((r) => r.authd && !authOk.has(r.f)).map((r) => r.f), []);
});
await test('anon cannot read content tables or call write RPCs', async () => {
  denied(await as('anon', `select * from public.cms_records limit 1`));
  denied(await as('anon', `select public.cms_save(gen_random_uuid(), '{}'::jsonb, 1)`));
  denied(await as('anon', `select * from private.cms_users`));
});
await test('get_my_cms_access reports each caller correctly', async () => {
  const acc = async (w) => rpc1(w, `select public.get_my_cms_access()`);
  assert.equal((await acc('stranger')).member, false);
  assert.equal((await acc('editorNoMfa')).mfaOk, false);
  assert.equal((await acc('editorNoMfa')).role, null);
  assert.equal((await acc('pending')).role, null);
  assert.equal((await acc('inactive')).role, null);
  assert.equal((await acc('editor')).role, 'seo_editor');
  assert.equal((await acc('admin')).freshMfa, true);
  assert.equal((await acc('adminStale')).freshMfa, false);
  assert.equal((await acc('adminStale')).role, 'admin');
});
for (const who of ['stranger', 'editorNoMfa', 'editorNoFva', 'pending', 'inactive', 'wrongClaim']) {
  await test(`${who}: no reads, no writes, no publish, no uploads`, async () => {
    const r = await as(who, `select count(*)::int n from public.cms_records`);
    allowed(r); assert.equal(r.rows[0].n, 0);
    const a = await rec('article', A1);
    denied(await as(who, `select public.cms_save($1, $2::jsonb, $3)`, [a.id, JSON.stringify(a.data), a.current_revision_id]));
    denied(await as(who, `select public.cms_request_publish()`));
    denied(await as(who, `select public.cms_pending_changes()`));
    denied(await as(who, `insert into storage.objects (bucket_id, name) values ('cms-media', '11111111-1111-1111-1111-111111111111/x.jpg')`));
  });
}
await test('private user table is unreachable for signed-in members', async () => {
  denied(await as('admin', `select * from private.cms_users`));
});
await test('user management is service-role only, with a last-admin guard', async () => {
  denied(await as('admin', `select * from public.cms_admin_list_users()`));
  denied(await as('anon', `select public.cms_admin_upsert_user('user_x1', 'x', 'admin')`));
  allowed(await as('service', `select * from public.cms_admin_list_users()`));
  denied(await as('service', `select public.cms_admin_upsert_user('user_admin1', 'Owner', 'seo_editor')`));
  denied(await as('service', `select public.cms_admin_set_user_active('user_admin1', false)`));
  allowed(await as('service', `select public.cms_admin_upsert_user('user_temp1', 'Temp', 'seo_editor')`));
  allowed(await as('service', `select public.cms_admin_remove_user('user_temp1')`));
});

console.log('\nRole matrix');
await test('editor saves an article; a stale revision is refused (CM409)', async () => {
  const a = await rec('article', A1);
  const r = await as('editor', `select public.cms_save($1, $2::jsonb, $3)`,
    [a.id, JSON.stringify({ ...a.data, seoTitle: 'Edited title | Wraptors' }), a.current_revision_id]);
  allowed(r);
  denied(await as('editor', `select public.cms_save($1, $2::jsonb, $3)`,
    [a.id, JSON.stringify({ ...a.data, seoTitle: 'Second edit' }), a.current_revision_id]), 'CM409');
});
await test('editor may edit location SEO but not admin-only location fields', async () => {
  const l = await rec('location', 'jbr');
  allowed(await as('editor', `select public.cms_save($1, $2::jsonb, $3)`,
    [l.id, JSON.stringify({ ...l.data, metaDescription: 'New description for JBR.' }), l.current_revision_id]));
  const l2 = await rec('location', 'jbr');
  denied(await as('editor', `select public.cms_save($1, $2::jsonb, $3)`,
    [l2.id, JSON.stringify({ ...l2.data, isPhysicalStudio: !l2.data.isPhysicalStudio }), l2.current_revision_id]));
  denied(await as('editor', `select public.cms_save($1, $2::jsonb, $3)`,
    [l2.id, JSON.stringify({ ...l2.data, featuredOnHomepage: !l2.data.featuredOnHomepage }), l2.current_revision_id]));
});
await test('editor may not change focus-page parent or hero media; unpublishing needs an admin (migration 10)', async () => {
  const f = await rec('focus_page', 'porsche-ppf');
  denied(await as('editor', `select public.cms_save($1, $2::jsonb, $3)`,
    [f.id, JSON.stringify({ ...f.data, parent: { label: 'X', path: '/services/ppf/' } }), f.current_revision_id]));
  denied(await as('editor', `select public.cms_save($1, $2::jsonb, $3)`,
    [f.id, JSON.stringify({ ...f.data, heroMedia: 'starfield' }), f.current_revision_id]));
  denied(await as('editor', `select public.cms_save($1, $2::jsonb, $3)`,
    [f.id, JSON.stringify({ ...f.data, published: false }), f.current_revision_id]));
  allowed(await as('admin', `select public.cms_save($1, $2::jsonb, $3)`,
    [f.id, JSON.stringify({ ...f.data, published: false }), f.current_revision_id]));
});
await test('editor creates articles but not locations; cannot delete', async () => {
  const draft = { ...ARTICLES[1], slug: 'test-draft-article', title: 'Test draft', relatedArticles: [] };
  allowed(await as('editor', `select public.cms_create('article', $1::jsonb)`, [JSON.stringify(draft)]));
  denied(await as('editor', `select public.cms_create('location', $1::jsonb)`, [JSON.stringify({ ...LOCATIONS[0], slug: 'new-area' })]));
  const a = await rec('article', 'test-draft-article');
  denied(await as('editor', `select public.cms_delete($1, $2)`, [a.id, a.current_revision_id]));
});
await test('archiving refuses records other content still references (CM423)', async () => {
  const a = await rec('article', A_REFERENCED);
  denied(await as('admin', `select public.cms_archive($1, $2)`, [a.id, a.current_revision_id]), 'CM423');
});
await test('validation: unknown field, wrong type, off-site canonical, slug via save, homepage SEO', async () => {
  const a = await rec('article', A1);
  const save = (d) => as('editor', `select public.cms_save($1, $2::jsonb, $3)`, [a.id, JSON.stringify(d), a.current_revision_id]);
  denied(await save({ ...a.data, bogus: 1 }), 'CM422');
  denied(await save({ ...a.data, featured: 'yes' }), 'CM422');
  denied(await save({ ...a.data, canonicalUrl: 'https://example.com/x/' }), 'CM422');
  denied(await save({ ...a.data, slug: 'sneaky-new-slug' }), 'CM422');
  denied(await save({ ...a.data, publishDate: '17/09/2026' }), 'CM422');
  denied(await as('admin', `select public.cms_create('page_seo', '{"title":"x","description":"y"}'::jsonb, '/')`), 'CM422');
  denied(await as('admin', `select public.cms_create('focus_page', $1::jsonb)`,
    [JSON.stringify({ ...FOCUS_PAGES[0], slug: 'wraps' })]), 'CM422');
});
await test('service FAQs: editor edits and adds but cannot remove; admin can', async () => {
  const f = await rec('service_faqs', 'wraps');
  const edited = f.data.map((x, i) => (i === 0 ? { ...x, a: `${x.a} (edited)` } : x));
  allowed(await as('editor', `select public.cms_save($1, $2::jsonb, $3)`, [f.id, JSON.stringify(edited), f.current_revision_id]));
  const f2 = await rec('service_faqs', 'wraps');
  denied(await as('editor', `select public.cms_save($1, $2::jsonb, $3)`, [f2.id, JSON.stringify(edited.slice(1)), f2.current_revision_id]));
  denied(await as('editor', `select public.cms_save($1, $2::jsonb, $3)`,
    [f2.id, JSON.stringify([...edited, { q: '', a: 'x' }]), f2.current_revision_id]), 'CM422');
  allowed(await as('admin', `select public.cms_save($1, $2::jsonb, $3)`, [f2.id, JSON.stringify(edited.slice(1)), f2.current_revision_id]));
});
await test('legacy redirects: editor refused; admin needs a fresh second factor', async () => {
  const r = await rec('redirect', '/blog/');
  const changed = JSON.stringify({ ...r.data, to: '/learn/category/vehicle-wraps/' });
  denied(await as('editor', `select public.cms_save($1, $2::jsonb, $3)`, [r.id, changed, r.current_revision_id]));
  const stale = await as('adminStale', `select public.cms_save($1, $2::jsonb, $3)`, [r.id, changed, r.current_revision_id]);
  denied(stale); assert.match(stale.message, /verify your second factor/);
  allowed(await as('admin', `select public.cms_save($1, $2::jsonb, $3)`, [r.id, JSON.stringify(r.data), r.current_revision_id]));
});
await test('manual redirects: valid one accepted; shadowing, unknown target, chain and duplicate refused', async () => {
  const mk = (from, to) => as('editor', `select public.cms_create('redirect', $1::jsonb)`,
    [JSON.stringify({ from, to, status: 301, force: false, active: true, source: 'legacy', locked: true })]);
  allowed(await mk('/old-tint-page/', '/services/tint/'));
  const created = await rec('redirect', '/old-tint-page/');
  assert.equal(created.data.source, 'manual'); assert.equal(created.data.locked, false);
  denied(await mk(`/learn/${A1}/`, '/services/tint/'), 'CM422');
  denied(await mk('/old-x/', '/no-such-page/'), 'CM422');
  denied(await mk('/old-y/', '/old-tint-page/'), 'CM422');
  denied(await mk('/old-tint-page', '/services/ppf/'), 'CM422');
});
await test('editor cannot change location slugs; admin can', async () => {
  const l = await rec('location', 'jvc');
  denied(await as('editor', `select public.cms_change_slug($1, 'jumeirah-village-circle', $2)`, [l.id, l.current_revision_id]));
  allowed(await as('admin', `select public.cms_change_slug($1, 'jumeirah-village-circle', $2)`, [l.id, l.current_revision_id]));
  const redirect = await rec('redirect', '/areas/jvc/');
  assert.equal(redirect.data.to, '/areas/jumeirah-village-circle/');
});
await test('editor cannot restore or republish', async () => {
  const a = await rec('article', A1);
  denied(await as('editor', `select public.cms_restore_revision($1, $2)`, [a.current_revision_id, a.current_revision_id]));
  denied(await as('editor', `select public.cms_republish_revision($1)`, [a.current_revision_id]));
  denied(await as('editor', `select public.cms_restore_publication(1, true)`));
});

console.log('\nArticle URL change (D3)');
await test('editor renames a live article: 301 created, links and related lists updated, chains flattened', async () => {
  const a = await rec('article', A_REFERENCED);
  const oldPath = `/learn/${A_REFERENCED}/`;
  allowed(await as('editor', `select public.cms_create('redirect', $1::jsonb)`,
    [JSON.stringify({ from: '/older-guide/', to: oldPath, status: 301, force: false, active: true })]));
  allowed(await as('editor', `select public.cms_change_slug($1, $2, $3)`, [a.id, `${A_REFERENCED}-guide`, a.current_revision_id]));
  const newPath = `/learn/${A_REFERENCED}-guide/`;
  assert.equal((await rec('redirect', oldPath)).data.to, newPath);
  assert.equal((await rec('redirect', '/older-guide/')).data.to, newPath, 'chain flattened');
  const referrers = (await sys(`select data from public.cms_records where content_type = 'article' and state <> 'deleted'`))
    .filter((r) => r.data.relatedArticles.includes(A_REFERENCED));
  assert.equal(referrers.length, 0, 'no article still lists the old slug');
  const stillLinked = (await sys(`select record_key from public.cms_records where state <> 'deleted' and content_type <> 'redirect'
    and position($1 in data::text) > 0`, [`"${oldPath}"`]));
  assert.deepEqual(stillLinked, []);
});
await test('renaming back retires the earlier auto redirect instead of looping', async () => {
  const a = await rec('article', `${A_REFERENCED}-guide`);
  allowed(await as('editor', `select public.cms_change_slug($1, $2, $3)`, [a.id, A_REFERENCED, a.current_revision_id]));
  const back = await rec('redirect', `/learn/${A_REFERENCED}/`);
  assert.equal(back.data.active, false);
  assert.equal((await rec('redirect', `/learn/${A_REFERENCED}-guide/`)).data.to, `/learn/${A_REFERENCED}/`);
});

console.log('\nS4/S5 drafts, publishing, export, restore');
await test('saved drafts are not exported until published', async () => {
  assert.equal((await exportedData('article', A1)).seoTitle, ARTICLES[0].seoTitle);
  assert.equal(await exportedData('article', 'test-draft-article'), undefined);
  const pending = await as('editor', `select * from public.cms_pending_changes()`);
  allowed(pending);
  assert.ok(pending.rows.some((p) => p.record_key === A1 && p.change === 'update'));
});
await test('publishing selected records exports them and requests one build', async () => {
  const a = await rec('article', A1);
  const r = await rpc1('editor', `select public.cms_request_publish(array[$1::uuid])`, [a.id]);
  assert.equal(r.status, 'requested'); assert.equal(r.triggerBuild, true);
  assert.equal((await exportedData('article', A1)).seoTitle, 'Edited title | Wraptors');
  assert.equal(await exportedData('article', 'test-draft-article'), undefined, 'unselected draft stays out');
  const again = await rpc1('editor', `select public.cms_request_publish(array[$1::uuid])`, [a.id]);
  assert.equal(again.nothingToPublish, true);
});
await test('a location rename publishes together with its redirect and reference updates', async () => {
  const l = await rec('location', 'jumeirah-village-circle');
  const r = await rpc1('admin', `select public.cms_request_publish(array[$1::uuid])`, [l.id]);
  assert.equal(r.status, 'queued', 'a build is already in flight'); assert.equal(r.triggerBuild, false);
  const ex = await exported();
  assert.ok(ex.records.some((x) => x.type === 'location' && x.key === 'jumeirah-village-circle'));
  assert.ok(!ex.records.some((x) => x.type === 'location' && x.key === 'jvc'));
  assert.equal(ex.records.find((x) => x.type === 'redirect' && x.key === '/areas/jvc/').data.to, '/areas/jumeirah-village-circle/');
  const stale = ex.records.filter((x) => (x.type === 'location' && x.data.relatedAreas.includes('jvc'))
    || (x.type === 'article' && x.data.relatedGeo === 'jvc'));
  assert.deepEqual(stale.map((x) => x.key), []);
});
await test('deploy events: wrong secret refused; queued requests fold into one follow-up', async () => {
  denied(await as('anon', `select public.cms_record_deploy_event('nope', gen_random_uuid(), 'building')`));
  allowed(await as('service', `select public.cms_admin_set_deploy_secret($1)`, ['s'.repeat(40)]));
  const [first] = await sys(`select id from public.cms_publish_requests where status = 'requested'`);
  // Another queued request, which the follow-up supersedes.
  const f = await rec('focus_page', 'porsche-ppf');
  await rpc1('admin', `select public.cms_request_publish(array[$1::uuid])`, [f.id]);
  allowed(await as('anon', `select public.cms_record_deploy_event($1, $2, 'building', 'dep1')`, ['s'.repeat(40), first.id]));
  const done = await rpc1('anon', `select public.cms_record_deploy_event($1, $2, 'succeeded', 'dep1')`, ['s'.repeat(40), first.id]);
  assert.ok(done.followUpRequestId);
  const statuses = (await sys(`select status from public.cms_publish_requests order by requested_at`)).map((r) => r.status);
  assert.deepEqual(statuses, ['succeeded', 'superseded', 'requested']);
});
await test('archived articles leave the export only once the archive is published', async () => {
  // Every real article is linked from another one, so use a new, unlinked article.
  const leaf = { ...ARTICLES[2], slug: A_LEAF, title: 'Archive test', relatedArticles: [] };
  await rpc1('editor', `select public.cms_create('article', $1::jsonb)`, [JSON.stringify(leaf)]);
  const created = await rec('article', A_LEAF);
  await rpc1('editor', `select public.cms_request_publish(array[$1::uuid])`, [created.id]);
  assert.ok(await exportedData('article', A_LEAF), 'published');
  const a = await rec('article', A_LEAF);
  allowed(await as('admin', `select public.cms_archive($1, $2)`, [a.id, a.current_revision_id]));
  assert.ok(await exportedData('article', A_LEAF), 'still live until the archive is published');
  await rpc1('admin', `select public.cms_request_publish(array[$1::uuid])`, [a.id]);
  assert.equal(await exportedData('article', A_LEAF), undefined);
});
await test('republish: one article put back to its seed version, working copy untouched', async () => {
  const a = await rec('article', A1);
  const [seedRev] = await sys(`select id from public.cms_revisions where record_id = $1 and kind = 'seed'`, [a.id]);
  denied(await as('adminStale', `select public.cms_republish_revision($1)`, [seedRev.id]));
  allowed(await as('admin', `select public.cms_republish_revision($1)`, [seedRev.id]));
  assert.equal((await exportedData('article', A1)).seoTitle, ARTICLES[0].seoTitle);
  assert.equal((await rec('article', A1)).data.seoTitle, 'Edited title | Wraptors');
});
await test('restore as draft: an old version becomes the working copy', async () => {
  const a = await rec('article', A1);
  const [seedRev] = await sys(`select id from public.cms_revisions where record_id = $1 and kind = 'seed'`, [a.id]);
  allowed(await as('admin', `select public.cms_restore_revision($1, $2)`, [seedRev.id, a.current_revision_id]));
  assert.deepEqual((await rec('article', A1)).data, ARTICLES[0]);
});
await test('admin delete needs a fresh second factor; deleted record keeps its history', async () => {
  const d = await rec('article', 'test-draft-article');
  denied(await as('adminStale', `select public.cms_delete($1, $2)`, [d.id, d.current_revision_id]));
  allowed(await as('admin', `select public.cms_delete($1, $2)`, [d.id, d.current_revision_id]));
  assert.ok((await sys(`select count(*)::int n from public.cms_revisions where record_id = $1`, [d.id]))[0].n >= 2);
});
await test('full snapshot restore returns the export to the seed exactly', async () => {
  const [seedPub] = await sys(`select id from public.cms_publications where kind = 'seed'`);
  const seedExport = (await sys(`select v.content_type, v.record_key, v.data from public.cms_publications p, jsonb_each_text(p.manifest) m
    join public.cms_revisions v on v.id = m.value::bigint where p.id = $1 order by 1, 2`, [seedPub.id]));
  denied(await as('adminStale', `select public.cms_restore_publication($1, true)`, [seedPub.id]));
  const r = await as('admin', `select public.cms_restore_publication($1, true)`, [seedPub.id]);
  allowed(r);
  const now = (await exported()).records.map((x) => ({ content_type: x.type, record_key: x.key, data: x.data }))
    .sort((x, y) => (x.content_type + x.record_key < y.content_type + y.record_key ? -1 : 1));
  assert.deepEqual(now, seedExport.sort((x, y) => (x.content_type + x.record_key < y.content_type + y.record_key ? -1 : 1)));
  assert.equal(await exportedData('article', A_LEAF), undefined, 'article created after the snapshot is not live');
  assert.ok(await exportedData('location', 'jvc'), 'renamed location is back at its old URL');
  assert.ok(!(await exported()).records.some((x) => x.key === '/areas/jvc/'), 'its later redirect is not live either');
  assert.equal((await exportedData('focus_page', 'porsche-ppf')).published, true, 'visibility change rolled back');
});

console.log('\nMedia and storage');
await test('uploads: only members, only the cms-media bucket, only safe names', async () => {
  allowed(await as('editor', `insert into storage.objects (bucket_id, name) values ('cms-media', '22222222-2222-2222-2222-222222222222/porsche-front.webp')`));
  denied(await as('editor', `insert into storage.objects (bucket_id, name) values ('cms-media', '../../etc/passwd')`));
  await sys(`insert into storage.buckets (id, name) values ('other', 'other') on conflict do nothing`);
  denied(await as('editor', `insert into storage.objects (bucket_id, name) values ('other', '22222222-2222-2222-2222-222222222222/a.jpg')`));
});
await test('media in use cannot be deleted; deleting it later only frees the file when history allows', async () => {
  const m = await rpc1('editor', `select public.cms_register_media($1, 'porsche-front.webp', 'image/webp', 120000, 1440, 960, 'Porsche front')`,
    ['22222222-2222-2222-2222-222222222222/porsche-front.webp']);
  const a = await rec('article', A1);
  allowed(await as('editor', `select public.cms_save($1, $2::jsonb, $3)`,
    [a.id, JSON.stringify({ ...a.data, heroImageKey: m.key }), a.current_revision_id]));
  denied(await as('admin', `select public.cms_delete_media($1)`, [m.id]), 'CM423');
  denied(await as('editor', `select public.cms_delete_media($1)`, [m.id]));
  const a2 = await rec('article', A1);
  allowed(await as('editor', `select public.cms_save($1, $2::jsonb, $3)`,
    [a2.id, JSON.stringify(ARTICLES[0]), a2.current_revision_id]));
  // Still referenced by an old revision only (never published): deletable.
  const del = await rpc1('admin', `select public.cms_delete_media($1)`, [m.id]);
  assert.equal(del.fileRemovable, true);
  const editorDel = await as('editor', `delete from storage.objects where name = $1`, [del.storagePath]);
  allowed(editorDel); assert.equal(editorDel.affected, 0, 'editor delete matches nothing');
  const adminDel = await as('admin', `delete from storage.objects where name = $1`, [del.storagePath]);
  allowed(adminDel); assert.equal(adminDel.affected, 1);
});

console.log('\nAdmin reads');
await test('read functions: members only, MFA enforced, nothing for strangers', async () => {
  for (const sql of [`select public.cms_list_records('article')`, `select public.cms_dashboard()`, `select public.cms_activity()`,
    `select public.cms_list_publications()`, `select public.cms_list_media()`, `select public.cms_seo_overview()`]) {
    allowed(await as('editor', sql));
    denied(await as('stranger', sql));
    denied(await as('editorNoMfa', sql));
    denied(await as('anon', sql));
  }
});
await test('one record: working copy, live version and this caller\'s permissions', async () => {
  const l = await rec('location', 'jbr');
  const asEditor = await rpc1('editor', `select public.cms_get_record($1)`, [l.id]);
  assert.equal(asEditor.policy.allFieldsEditable, false);
  assert.ok(asEditor.policy.editorFields.includes('seoTitle'));
  assert.ok(!asEditor.policy.editorFields.includes('isPhysicalStudio'));
  assert.equal(asEditor.policy.canChangeKey, false);
  assert.equal(asEditor.policy.canDelete, false);
  const asAdmin = await rpc1('admin', `select public.cms_get_record($1)`, [l.id]);
  assert.equal(asAdmin.policy.allFieldsEditable, true);
  assert.equal(asAdmin.policy.canDelete, true);
  const faqs = await rec('service_faqs', 'ppf');
  assert.equal((await rpc1('editor', `select public.cms_get_record($1)`, [faqs.id])).policy.canRemoveListItems, false);
  const history = await rpc1('editor', `select public.cms_record_history($1)`, [l.id]);
  assert.ok(history.length >= 2 && history.some((h) => h.wasPublished));
});
await test('people: an editor sees roles, not other members\' names; an admin sees names', async () => {
  const forEditor = await rpc1('editor', `select public.cms_activity()`);
  const forAdmin = await rpc1('admin', `select public.cms_activity()`);
  assert.ok(!forEditor.some((a) => a.actor === 'Owner'), 'admin name hidden from editor');
  assert.ok(forEditor.some((a) => a.actor === 'Administrator'));
  assert.ok(forEditor.some((a) => a.actor === 'You'));
  assert.ok(forAdmin.some((a) => a.actor === 'SEO specialist'));
  assert.ok(!forEditor.some((a) => /^user_/.test(a.actor)) && !forAdmin.some((a) => /^user_/.test(a.actor)), 'no raw user ids');
});

console.log('\nService pages');
const svcSave = (who, r, data) => as(who, `select public.cms_save($1, $2::jsonb, $3)`, [r.id, JSON.stringify(data), r.current_revision_id]);
const withSection = (data, id, patch) => ({ ...data, sections: data.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
await test('database section rules match the shared model (src/data/servicePageSections.js)', async () => {
  const types = await sys(`select section_type, addable, fields from private.cms_section_types order by section_type`);
  assert.deepEqual(types.map((t) => [t.section_type, t.addable, t.fields]).sort(),
    Object.entries(SECTION_TYPES).map(([k, t]) => [k, Boolean(t.addable), Object.fromEntries(t.fields.map((f) => [f.key, f.kind]))]).sort());
  const builtins = await sys(`select page_key, section_id, section_type, position, fields, counts from private.cms_builtin_sections order by page_key, position`);
  const expected = Object.entries(SERVICE_PAGE_DEFS).flatMap(([p, d]) => d.sections.map((s, i) => [p, s.id, s.type, i + 1, s.fields ?? null,
    { ...(s.alts ? { imageAlts: s.alts.length } : {}), ...(s.counts ?? {}) }]));
  assert.deepEqual(builtins.map((b) => [b.page_key, b.section_id, b.section_type, b.position, b.fields, b.counts]).sort(),
    expected.sort());
});
await test('all 11 service pages are seeded, published and exported exactly as the site renders them', async () => {
  const ex = await exported();
  const pages = ex.records.filter((r) => r.type === 'service_page');
  assert.equal(pages.length, 11);
  for (const [k, v] of Object.entries(SERVICE_PAGES)) assert.deepEqual(pages.find((r) => r.key === k).data, v);
  assert.equal(ex.minCounts.service_page, 11);
});
await test('editor edits hero, headings, copy and alt text, reorders sections, adds and removes a text section', async () => {
  let p = await rec('service_page', 'ceramic');
  const added = { id: 'c-test01', type: 'content', heading: 'Ceramic Coating Prices in Dubai', blocks: [
    { kind: 'paragraph', text: 'What affects the price.' }, { kind: 'subheading', text: 'Paint condition' },
    { kind: 'list', items: ['Correction needed', 'Vehicle size'] },
    { kind: 'image', image: 'ceramic4', alt: 'Maybach after ceramic coating' },
    { kind: 'links', links: [{ label: 'Paint protection film', to: '/services/ppf/' }] }] };
  const sections = [...p.data.sections];
  [sections[0], sections[1]] = [sections[1], sections[0]];          // reorder
  sections.splice(3, 0, added);                                       // add
  const edited = {
    ...p.data,
    hero: { ...p.data.hero, headline: 'Ceramic Coating\nIn Dubai.', description: 'Hand-applied at our Al Quoz studio.', imageAlt: 'Ceramic coated car' },
    sections: sections.map((s) => (s.id === 'intro' ? { ...s, statement: 'Protected.' }
      : s.id === 'gallery' ? { ...s, imageAlts: ['Lamborghini front', 'Detail', 'Rear'] } : s)),
  };
  assert.deepEqual(validateServicePage('ceramic', edited), []);
  allowed(await svcSave('editor', p, edited));
  p = await rec('service_page', 'ceramic');
  assert.equal(p.data.sections[3].id, 'c-test01');
  allowed(await svcSave('editor', p, { ...p.data, sections: p.data.sections.filter((s) => s.id !== 'c-test01') }));
});
await test('editor cannot hide or show sections; an administrator can', async () => {
  const p = await rec('service_page', 'wraps');
  denied(await svcSave('editor', p, withSection(p.data, 'commercial', { hidden: true })));
  allowed(await svcSave('admin', p, withSection(p.data, 'commercial', { hidden: true })));
  const p2 = await rec('service_page', 'wraps');
  denied(await svcSave('editor', p2, withSection(p2.data, 'commercial', { hidden: false })));
  allowed(await svcSave('editor', p2, withSection(p2.data, 'commercial', { imageAlts: ['a', 'b', 'c', 'd', 'e'] })));
  const p3 = await rec('service_page', 'wraps');
  allowed(await svcSave('admin', p3, { ...p3.data, sections: p3.data.sections.map(({ hidden, ...s }) => s) }));
});
await test('the page structure is protected for every role (CM422)', async () => {
  const p = await rec('service_page', 'ppf');
  const bad = [
    { ...p.data, sections: p.data.sections.filter((s) => s.id !== 'layers') },                    // remove a built-in
    withSection(p.data, 'layers', { type: 'content' }),                                           // change a built-in's type
    { ...p.data, sections: [...p.data.sections, { id: 'c-abc123', type: 'cards', eyebrow: 'x', heading: 'x', items: [] }] }, // non-addable type
    { ...p.data, sections: [...p.data.sections, { id: 'gallery-9', type: 'content', heading: 'x', blocks: [] }] },          // unknown built-in id
    { ...p.data, sections: [...p.data.sections, p.data.sections[0]] },                            // duplicate id
    withSection(p.data, 'explainer', { text: 'Not shown by this layout' }),                       // field the layout doesn't use
    withSection(p.data, 'coverage', { zones: p.data.sections.find((s) => s.id === 'coverage').zones.slice(1) }), // fixed list length
    withSection(p.data, 'intro', { kicker: 7 }),                                                   // wrong form
    { ...p.data, hero: { ...p.data.hero, headline: ' ' } },                                       // empty H1
    { ...p.data, hero: { ...p.data.hero, ctaUrl: 'https://example.com' } },                       // unknown hero field
    { ...p.data, sections: [...p.data.sections, { id: 'c-abc124', type: 'content', heading: 'x', blocks: [{ kind: 'script', text: 'x' }] }] },
  ];
  for (const d of bad) {
    denied(await svcSave('admin', p, d), 'CM422');
    assert.ok(validateServicePage('ppf', d).length > 0, `the shared validator should refuse it too: ${JSON.stringify(d).slice(0, 80)}`);
  }
});
await test('service pages cannot be created by editors, archived, deleted or re-addressed', async () => {
  denied(await as('editor', `select public.cms_create('service_page', $1::jsonb, 'ceramic-two')`, [JSON.stringify(SERVICE_PAGES.ceramic)]));
  denied(await as('admin', `select public.cms_create('service_page', $1::jsonb, 'ceramic-two')`, [JSON.stringify(SERVICE_PAGES.ceramic)]), 'CM422');
  const p = await rec('service_page', 'tint');
  denied(await as('editor', `select public.cms_archive($1, $2)`, [p.id, p.current_revision_id]));
  // Refused either because other pages link to it (CM423) or by the service page guard (CM422).
  for (const sql of ['select public.cms_archive($1, $2)', 'select public.cms_delete($1, $2)']) {
    const r = await as('admin', sql, [p.id, p.current_revision_id]);
    assert.ok(!r.ok && ['CM422', 'CM423'].includes(r.code), `expected refusal, got ${r.code} ${r.message}`);
  }
  await sys(`update public.cms_records set state = 'archived' where id = $1`, [p.id]).then(
    () => assert.fail('the guard should refuse archiving'), (e) => assert.match(e.message, /can't be archived or deleted/));
  denied(await as('admin', `select public.cms_change_slug($1, 'tinting', $2)`, [p.id, p.current_revision_id]), 'CM422');
  assert.equal((await rec('service_page', 'tint')).state, 'published');
});
await test('service page drafts stay out of the export until published', async () => {
  const p = await rec('service_page', 'tint');
  allowed(await svcSave('editor', p, withSection(p.data, 'ceramic-tint', { heading: 'What Is Nano-Ceramic Tint?' })));
  assert.equal((await exportedData('service_page', 'tint')).sections.find((s) => s.id === 'ceramic-tint').heading, 'What Is Ceramic Tint?');
  const p2 = await rec('service_page', 'tint');
  await rpc1('admin', `select public.cms_request_publish(array[$1::uuid])`, [p2.id]);
  assert.equal((await exportedData('service_page', 'tint')).sections.find((s) => s.id === 'ceramic-tint').heading, 'What Is Nano-Ceramic Tint?');
});
await test('a full restore to a snapshot from before the service pages is refused', async () => {
  // The guard runs on the restore's publication row (kind restore_snapshot).
  await assert.rejects(sys(`insert into public.cms_publications (kind, manifest, note, created_by)
    values ('restore_snapshot', '{}'::jsonb, 'test', 'test')`), /before the service pages/);
});
console.log('\nSupabase Auth sessions (migration 9, alongside Clerk)');
// Supabase Auth tokens: sub = auth user id, session_id, aal, amr. The
// database checks the claims AND the live session row in auth.sessions.
const SB_ADMIN = 'a0000000-0000-4000-8000-000000000001';
const SB_EDITOR = 'a0000000-0000-4000-8000-000000000002';
const SB_OTHER = 'a0000000-0000-4000-8000-000000000003';
const SESS = { admin: 'b0000000-0000-4000-8000-000000000001', editor: 'b0000000-0000-4000-8000-000000000002',
  aal1: 'b0000000-0000-4000-8000-000000000003', expired: 'b0000000-0000-4000-8000-000000000004' };
const nowS = () => Math.floor(Date.now() / 1000);
const sbTok = (sub, session_id, { aal = 'aal2', totpAgeMin = 1, amr } = {}) => ({
  sub, role: 'authenticated', aud: 'authenticated', session_id, aal,
  amr: amr ?? (aal === 'aal2' ? [{ method: 'totp', timestamp: nowS() - totpAgeMin * 60 }, { method: 'password', timestamp: nowS() - 3600 }]
    : [{ method: 'password', timestamp: nowS() - 60 }]),
});
const sbAs = (claims, sql, params) => { WHO.sb = { role: 'authenticated', claims }; return as('sb', sql, params); };
const sbAccess = async (claims) => { const r = await sbAs(claims, 'select public.get_my_cms_access() a'); allowed(r); return r.rows[0].a; };
await sys(`insert into auth.sessions (id, user_id, aal, not_after) values
  ($1, $4, 'aal2', null), ($2, $5, 'aal2', null), ($3, $5, 'aal1', null), ($6, $5, 'aal2', now() - interval '1 minute')`,
[SESS.admin, SESS.editor, SESS.aal1, SB_ADMIN, SB_EDITOR, SESS.expired]);

await test('members can be Supabase Auth user ids; malformed ids are refused', async () => {
  allowed(await as('service', `select public.cms_admin_upsert_user($1, 'Owner (Supabase Auth)', 'admin')`, [SB_ADMIN]));
  allowed(await as('service', `select public.cms_admin_upsert_user($1, 'SEO specialist (Supabase Auth)', 'seo_editor')`, [SB_EDITOR]));
  denied(await as('service', `select public.cms_admin_upsert_user('not-a-uuid', 'x', 'admin')`), '22023');
  denied(await as('service', `select public.cms_admin_upsert_user('A0000000-0000-4000-8000-00000000000Z', 'x', 'admin')`), '22023');
  await assert.rejects(sys(`insert into private.cms_users (clerk_user_id, role) values ('bogus', 'admin')`), /cms_users_member_id_check/);
});
await test('aal2 session with a verified authenticator code: same roles as Clerk members', async () => {
  const ed = await sbAccess(sbTok(SB_EDITOR, SESS.editor));
  assert.equal(ed.role, 'seo_editor'); assert.equal(ed.mfaOk, true); assert.equal(ed.freshMfa, true);
  assert.equal((await sbAccess(sbTok(SB_ADMIN, SESS.admin))).role, 'admin');
  const draft = { ...ARTICLES[2], slug: 'test-supabase-auth-draft', title: 'Supabase Auth draft', relatedArticles: [] };
  allowed(await sbAs(sbTok(SB_EDITOR, SESS.editor), `select public.cms_create('article', $1::jsonb)`, [JSON.stringify(draft)]));
  denied(await sbAs(sbTok(SB_EDITOR, SESS.editor), `select public.cms_create('location', $1::jsonb)`, [JSON.stringify({ ...LOCATIONS[0], slug: 'sb-area' })]));
  const [log] = await sys(`select actor from public.cms_audit_log where action = 'create' order by id desc limit 1`);
  assert.equal(log.actor, SB_EDITOR, 'audit actor is the Supabase Auth user id');
});
await test('password only (aal1), or aal2 with no authenticator in amr: no access', async () => {
  const a1 = await sbAccess(sbTok(SB_EDITOR, SESS.aal1, { aal: 'aal1' }));
  assert.equal(a1.member, true); assert.equal(a1.mfaOk, false); assert.equal(a1.role, null);
  const a = await rec('article', A1);
  denied(await sbAs(sbTok(SB_EDITOR, SESS.aal1, { aal: 'aal1' }), `select public.cms_save($1, $2::jsonb, $3)`, [a.id, JSON.stringify(a.data), a.current_revision_id]));
  assert.equal((await sbAccess(sbTok(SB_EDITOR, SESS.editor, { amr: [{ method: 'password', timestamp: nowS() }] }))).role, null);
  assert.equal((await sbAccess(sbTok(SB_EDITOR, SESS.editor, { amr: 'totp' }))).role, null);
});
await test('the session must exist, be aal2, unexpired and belong to the token user', async () => {
  assert.equal((await sbAccess(sbTok(SB_EDITOR, 'b0000000-0000-4000-8000-0000000000ff'))).role, null, 'signed out');
  assert.equal((await sbAccess(sbTok(SB_EDITOR, SESS.aal1))).role, null, 'token says aal2, session is aal1');
  assert.equal((await sbAccess(sbTok(SB_EDITOR, SESS.expired))).role, null, 'expired session');
  assert.equal((await sbAccess(sbTok(SB_EDITOR, SESS.admin))).role, null, 'session of another user');
  assert.equal((await sbAccess(sbTok(SB_OTHER, SESS.editor))).member, false, 'non-member');
  await sys(`delete from auth.sessions where id = $1`, [SESS.editor]);
  assert.equal((await sbAccess(sbTok(SB_EDITOR, SESS.editor))).role, null, 'access ends when the session is deleted');
  await sys(`insert into auth.sessions (id, user_id, aal) values ($1, $2, 'aal2')`, [SESS.editor, SB_EDITOR]);
});
await test('Clerk tokens with Supabase-style claims added cannot pass as Supabase sessions', async () => {
  assert.equal((await sbAccess({ ...sbTok('user_editor1', SESS.editor), fva: [1, 1] })).role, null);
  assert.equal((await sbAccess({ ...sbTok(SB_EDITOR, SESS.editor), fva: [1, 1], amr: [] })).role, null, 'fva is not consulted for a Supabase session');
});
await test('fresh-MFA rule: an authenticator code older than 10 minutes blocks destructive actions', async () => {
  const d = await rec('article', 'test-supabase-auth-draft');
  const stale = sbTok(SB_ADMIN, SESS.admin, { totpAgeMin: 11 });
  const acc = await sbAccess(stale);
  assert.equal(acc.role, 'admin'); assert.equal(acc.freshMfa, false);
  const r = await sbAs(stale, `select public.cms_delete($1, $2)`, [d.id, d.current_revision_id]);
  denied(r);
  assert.match(r.message, /verify your second factor again/);
  assert.equal((await sbAccess(sbTok(SB_ADMIN, SESS.admin, { totpAgeMin: 9 }))).freshMfa, true);
  allowed(await sbAs(sbTok(SB_ADMIN, SESS.admin, { totpAgeMin: 0 }), `select public.cms_delete($1, $2)`, [d.id, d.current_revision_id]));
});
await test('revocation is immediate for Supabase Auth members', async () => {
  allowed(await as('service', `select public.cms_admin_set_user_active($1, false)`, [SB_EDITOR]));
  assert.equal((await sbAccess(sbTok(SB_EDITOR, SESS.editor))).role, null);
  allowed(await as('service', `select public.cms_admin_set_user_active($1, true)`, [SB_EDITOR]));
  assert.equal((await sbAccess(sbTok(SB_EDITOR, SESS.editor))).role, 'seo_editor');
  allowed(await as('service', `select public.cms_admin_remove_user($1)`, [SB_EDITOR]));
  assert.equal((await sbAccess(sbTok(SB_EDITOR, SESS.editor))).member, false);
});
await test('Clerk members are unaffected by migration 9', async () => {
  assert.equal((await rpc1('editor', `select public.get_my_cms_access()`)).role, 'seo_editor');
  assert.equal((await rpc1('editorNoMfa', `select public.get_my_cms_access()`)).role, null);
  assert.equal((await rpc1('adminStale', `select public.get_my_cms_access()`)).freshMfa, false);
});
await test('the API roles cannot read auth.sessions', async () => {
  for (const who of ['anon', 'editor']) denied(await as(who, 'select * from auth.sessions'));
});

console.log('\nEditor safeguards (migration 10)');
// Fresh SEO editors so earlier tests don't affect the counts.
await sys(`insert into private.cms_users (clerk_user_id, label, role) values
  ('user_quota1', 'Quota editor', 'seo_editor'), ('user_own1', 'Own-work editor', 'seo_editor')`);
WHO.quota = { role: 'authenticated', claims: tok('user_quota1') };
WHO.own = { role: 'authenticated', claims: tok('user_own1') };
const QUOTA_MSG = "You've used your 2 publishing deployments for today. To help manage our Netlify credits, you can publish again tomorrow.";
const m10Article = async (who, slug) => {
  allowed(await as(who, `select public.cms_create('article', $1::jsonb)`,
    [JSON.stringify({ ...ARTICLES[3], slug, title: `M10 ${slug}`, relatedArticles: [] })]));
  return rec('article', slug);
};
const counts = async () => (await sys(`select (select count(*) from public.cms_publications)::int p, (select count(*) from public.cms_publish_requests)::int q`))[0];
const finishAll = async () => sys(`update public.cms_publish_requests set status = 'succeeded', finished_at = now() where status in ('requested', 'queued', 'building')`);

await test('rebuild is admin-only', async () => {
  denied(await as('editor', `select public.cms_request_rebuild()`));
  denied(await as('quota', `select public.cms_request_rebuild()`));
  allowed(await as('admin', `select public.cms_request_rebuild()`));
  await finishAll();
});
await test('SEO editor: 2 publishes per day; the 3rd is refused with the agreed message and writes nothing', async () => {
  const a1 = await m10Article('quota', 'm10-quota-1');
  const a2 = await m10Article('quota', 'm10-quota-2');
  const a3 = await m10Article('quota', 'm10-quota-3');
  allowed(await as('quota', `select public.cms_request_publish(array[$1::uuid])`, [a1.id]));
  await finishAll();
  allowed(await as('quota', `select public.cms_request_publish(array[$1::uuid])`, [a2.id]));
  await finishAll();
  const before = await counts();
  const r = await as('quota', `select public.cms_request_publish(array[$1::uuid])`, [a3.id]);
  denied(r);
  assert.equal(r.message, QUOTA_MSG);
  assert.deepEqual(await counts(), before, 'a blocked attempt wrote a publication or request');
  assert.equal((await rec('article', 'm10-quota-3')).state, 'draft', 'blocked article must stay unpublished');
});
await test('a failed publish does not count; a new calendar day (Asia/Dubai) resets the limit', async () => {
  const a3 = await rec('article', 'm10-quota-3');
  await sys(`update public.cms_publish_requests set status = 'failed' where id = (
    select id from public.cms_publish_requests where requested_by = 'user_quota1' order by requested_at desc limit 1)`);
  allowed(await as('quota', `select public.cms_request_publish(array[$1::uuid])`, [a3.id]));
  await finishAll();
  const a4 = await m10Article('quota', 'm10-quota-4');
  denied(await as('quota', `select public.cms_request_publish(array[$1::uuid])`, [a4.id]));
  // Yesterday in Dubai: move this editor's requests back 24 hours.
  await sys(`update public.cms_publish_requests set requested_at = requested_at - interval '24 hours' where requested_by = 'user_quota1'`);
  allowed(await as('quota', `select public.cms_request_publish(array[$1::uuid])`, [a4.id]));
  await finishAll();
  const tz = await sys(`select value #>> '{}' as tz from private.cms_settings where key = 'publish_quota_timezone'`);
  assert.equal(tz[0].tz, 'Asia/Dubai');
});
await test('a publish still on its way counts (no third deploy while two are building)', async () => {
  await sys(`update public.cms_publish_requests set requested_at = requested_at - interval '24 hours' where requested_by = 'user_quota1'`);
  const b1 = await m10Article('quota', 'm10-quota-5');
  const b2 = await m10Article('quota', 'm10-quota-6');
  const b3 = await m10Article('quota', 'm10-quota-7');
  allowed(await as('quota', `select public.cms_request_publish(array[$1::uuid])`, [b1.id]));
  allowed(await as('quota', `select public.cms_request_publish(array[$1::uuid])`, [b2.id])); // queued behind the first
  const r = await as('quota', `select public.cms_request_publish(array[$1::uuid])`, [b3.id]);
  denied(r); assert.equal(r.message, QUOTA_MSG);
  await finishAll();
});
await test('administrators are not limited', async () => {
  for (let i = 1; i <= 4; i++) {
    const a = await m10Article('admin', `m10-admin-${i}`);
    allowed(await as('admin', `select public.cms_request_publish(array[$1::uuid])`, [a.id]));
    await finishAll();
  }
});
await test("SEO editor cannot publish someone else's unfinished draft; 'Publish all' publishes only their own", async () => {
  const mine = await m10Article('own', 'm10-own-1');
  const theirs = await m10Article('admin', 'm10-admins-draft');
  const r = await as('own', `select public.cms_request_publish(array[$1::uuid])`, [theirs.id]);
  denied(r); assert.match(r.message, /unpublished work by someone else: M10 m10-admins-draft/);
  const both = await as('own', `select public.cms_request_publish(array[$1::uuid, $2::uuid])`, [mine.id, theirs.id]);
  denied(both);
  const all = await rpc1('own', `select public.cms_request_publish()`);
  assert.ok(all.leftForOthers >= 1, JSON.stringify(all));
  assert.equal((await rec('article', 'm10-own-1')).state, 'published');
  assert.equal((await rec('article', 'm10-admins-draft')).state, 'draft', "the admin's draft must stay unpublished");
  await finishAll();
});
await test("an editor's edit on top of someone else's unpublished change is still not theirs to publish", async () => {
  const a = await rec('article', 'm10-admins-draft');
  allowed(await as('own', `select public.cms_save($1, $2::jsonb, $3)`,
    [a.id, JSON.stringify({ ...a.data, excerpt: 'Edited by the SEO editor' }), a.current_revision_id]));
  denied(await as('own', `select public.cms_request_publish(array[$1::uuid])`, [a.id]));
  allowed(await as('admin', `select public.cms_request_publish(array[$1::uuid])`, [a.id]));
  await finishAll();
});
await test('noindex: editors cannot change it on create or save (articles, locations, focus pages); admins can', async () => {
  denied(await as('own', `select public.cms_create('article', $1::jsonb)`,
    [JSON.stringify({ ...ARTICLES[3], slug: 'm10-noindex', title: 'M10 noindex', relatedArticles: [], noindex: true })]));
  const a = await rec('article', 'm10-own-1');
  const r = await as('own', `select public.cms_save($1, $2::jsonb, $3)`, [a.id, JSON.stringify({ ...a.data, noindex: true }), a.current_revision_id]);
  denied(r); assert.match(r.message, /noindex/);
  allowed(await as('own', `select public.cms_save($1, $2::jsonb, $3)`, [a.id, JSON.stringify({ ...a.data, excerpt: 'SEO tweak' }), a.current_revision_id]));
  const l = await rec('location', LOCATIONS[1].slug);
  denied(await as('own', `select public.cms_save($1, $2::jsonb, $3)`, [l.id, JSON.stringify({ ...l.data, noindex: true }), l.current_revision_id]));
  const f = await rec('focus_page', FOCUS_PAGES[1].slug);
  denied(await as('own', `select public.cms_save($1, $2::jsonb, $3)`, [f.id, JSON.stringify({ ...f.data, noindex: true }), f.current_revision_id]));
  allowed(await as('admin', `select public.cms_save($1, $2::jsonb, $3)`, [l.id, JSON.stringify({ ...l.data, noindex: true }), l.current_revision_id]));
});
await test('focus pages: editors cannot unpublish, may publish an unpublished one; admins can unpublish', async () => {
  const f = await rec('focus_page', FOCUS_PAGES[1].slug);
  const live = { ...f.data, published: true };
  allowed(await as('admin', `select public.cms_save($1, $2::jsonb, $3)`, [f.id, JSON.stringify(live), f.current_revision_id]));
  const f2 = await rec('focus_page', FOCUS_PAGES[1].slug);
  const r = await as('own', `select public.cms_save($1, $2::jsonb, $3)`, [f2.id, JSON.stringify({ ...f2.data, published: false }), f2.current_revision_id]);
  denied(r); assert.match(r.message, /Unpublishing a focus page/);
  allowed(await as('admin', `select public.cms_save($1, $2::jsonb, $3)`, [f2.id, JSON.stringify({ ...f2.data, published: false }), f2.current_revision_id]));
  const f3 = await rec('focus_page', FOCUS_PAGES[1].slug);
  allowed(await as('own', `select public.cms_save($1, $2::jsonb, $3)`, [f3.id, JSON.stringify({ ...f3.data, published: true }), f3.current_revision_id]));
});
await test('archiving articles is admin-only; editors still archive redirects', async () => {
  const a = await rec('article', 'm10-own-1');
  const r = await as('own', `select public.cms_archive($1, $2)`, [a.id, a.current_revision_id]);
  denied(r);
  allowed(await as('own', `select public.cms_create('redirect', $1::jsonb)`, [JSON.stringify({ from: '/m10-old-a/', to: '/services/tint/', status: 301, force: false, active: true })]));
  const rd = await rec('redirect', '/m10-old-a/');
  allowed(await as('own', `select public.cms_archive($1, $2)`, [rd.id, rd.current_revision_id]));
  allowed(await as('admin', `select public.cms_archive($1, $2)`, [a.id, a.current_revision_id]));
});
await test('redirects: editors only to wraptorsdubai.com; admins may point elsewhere', async () => {
  const mk = (who, from, to) => as(who, `select public.cms_create('redirect', $1::jsonb)`, [JSON.stringify({ from, to, status: 301, force: false, active: true })]);
  const ext = await mk('own', '/m10-old-b/', 'https://example.com/');
  denied(ext); assert.match(ext.message, /other websites need an administrator/);
  denied(await mk('own', '/m10-old-c/', 'https://wraptorsdubai.com.evil.example/x/'));
  allowed(await mk('own', '/m10-old-d/', '/services/ppf/'));
  allowed(await mk('own', '/m10-old-e/', 'https://wraptorsdubai.com/services/ppf/'));
  allowed(await mk('admin', '/m10-old-f/', 'https://example.com/'));
  const adminExt = await rec('redirect', '/m10-old-f/');
  denied(await as('own', `select public.cms_save($1, $2::jsonb, $3)`,
    [adminExt.id, JSON.stringify({ ...adminExt.data, active: false }), adminExt.current_revision_id]));
  const internal = await rec('redirect', '/m10-old-d/');
  denied(await as('own', `select public.cms_save($1, $2::jsonb, $3)`,
    [internal.id, JSON.stringify({ ...internal.data, to: 'https://example.com/' }), internal.current_revision_id]));
});
await test('Recent Activity records who published and what', async () => {
  const pubs = await sys(`select actor, detail from public.cms_audit_log where action = 'publish' and actor in ('user_quota1', 'user_own1')`);
  assert.ok(pubs.length >= 4, `publish entries: ${pubs.length}`);
  const act = await rpc1('admin', `select public.cms_activity(null, 200)`);
  assert.ok(act.some((x) => x.action === 'publish' && x.actor === 'Quota editor'), 'admin sees the editor label on publishes');
  const asEditor = await rpc1('own', `select public.cms_activity(null, 200)`);
  assert.ok(asEditor.some((x) => x.action === 'publish' && x.actor === 'You'), 'the editor sees their own publishes as You');
});

console.log('\nAudit trail');
await test('every change is audited and history cannot be rewritten', async () => {
  const actions = new Set((await sys(`select distinct action from public.cms_audit_log`)).map((r) => r.action));
  for (const a of ['save', 'create', 'archive', 'delete', 'slug_change', 'publish', 'republish_revision',
                   'restore_revision', 'restore_snapshot', 'media_upload', 'media_delete', 'deploy_event', 'user_upsert']) {
    assert.ok(actions.has(a), `missing audit action ${a}`);
  }
  denied(await as('admin', `update public.cms_revisions set data = '{}'::jsonb`));
  denied(await as('admin', `delete from public.cms_audit_log`));
  denied(await as('admin', `insert into public.cms_records (content_type, record_key, data) values ('article', 'x', '{}')`));
  const editorView = await as('editor', `select count(*)::int n from public.cms_audit_log where action like 'user\\_%'`);
  allowed(editorView); assert.equal(editorView.rows[0].n, 0);
  const adminView = await as('admin', `select count(*)::int n from public.cms_audit_log where action like 'user\\_%'`);
  assert.ok(adminView.rows[0].n > 0);
});

console.log(`\n${passed} passed, ${failures.length} failed.`);
if (failures.length) process.exit(1);
