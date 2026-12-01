#!/usr/bin/env node
// First step of every build: turns the published CMS content into the data
// modules the website imports (src/data/generated/), then validates them.
//
// Where the content comes from:
//   * CMS_SUPABASE_URL + CMS_SUPABASE_ANON_KEY set: the newest publication,
//     via the public cms_export_published RPC (no secret needed: it returns
//     only what the live site shows). Uploaded images it uses are downloaded
//     into src/data/generated/media/ so the normal image pipeline handles them.
//   * not set: the committed snapshot already in src/data/generated/ is used
//     as it is (local development, deploy previews).
//
// Fails, so the build fails and the live site is left untouched, when:
//   * it is a Netlify production build and the CMS can't be read, has no
//     publication, or returns fewer records than the publication holds
//     (CMS_USE_SNAPSHOT is ignored there);
//   * CMS_REQUIRE_LIVE=1 and the CMS can't be read;
//   * a local CONTEXT=production build has no CMS settings, unless
//     CMS_USE_SNAPSHOT=1 says to build from the snapshot on purpose;
//   * the content, from either source, fails validation (missing fields,
//     unknown images, links to pages that don't exist, broken redirects,
//     too few records).
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GENERATED_DIR, bundledImageKeys, contentHash, recordsToContent, validateContent, writeGenerated } from './cms/lib.mjs';
import { isLiveSite, liveCmsProblems } from '../netlify/lib/cms-env-guard.mjs';

const env = process.env;
const onNetlifyProduction = env.NETLIFY === 'true' && env.CONTEXT === 'production';
const live = Boolean(env.CMS_SUPABASE_URL && env.CMS_SUPABASE_ANON_KEY);
const strict = onNetlifyProduction || env.CMS_REQUIRE_LIVE === '1'
  || (env.CONTEXT === 'production' && env.CMS_USE_SNAPSHOT !== '1');

const log = (m) => console.log(`[cms-export] ${m}`);
function fail(message) {
  console.error(`[cms-export] FAILED: ${message}`);
  console.error('[cms-export] Nothing was built. The live website is unchanged.');
  process.exit(1);
}
async function loadSnapshot() {
  const v = `?t=${Date.now()}`;
  const imp = async (f) => import(pathToFileURL(join(GENERATED_DIR, f)).href + v);
  const [{ ARTICLES, CATEGORIES }, { LOCATIONS }, { FOCUS_PAGES }, { SERVICE_DETAILS }, { SERVICE_FAQS }, { SERVICE_PAGES }, { PAGE_SEO }, { REDIRECTS }] =
    await Promise.all(['articles', 'locations', 'focusPages', 'serviceDetails', 'serviceFaqs', 'servicePages', 'pageSeo', 'redirects']
      .map((f) => imp(`${f}.generated.js`)));
  return { ARTICLES, CATEGORIES, LOCATIONS, FOCUS_PAGES, SERVICE_DETAILS, SERVICE_FAQS, SERVICE_PAGES, PAGE_SEO, REDIRECTS };
}
function check(content, imageKeys, minCounts) {
  const { errors, counts } = validateContent(content, { imageKeys, minCounts });
  if (errors.length) fail(`content is not valid (${errors.length} problem${errors.length > 1 ? 's' : ''}):\n  - ${errors.join('\n  - ')}`);
  return counts;
}
async function fetchWithRetry(url, options, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { ...options, signal: AbortSignal.timeout(30000) });
      if (res.ok || i >= tries || res.status < 500) return res;
    } catch (e) {
      if (i >= tries) throw e;
    }
    await new Promise((r) => setTimeout(r, 1000 * i));
  }
}

// Production guard: a production Netlify build of the live site (Netlify's
// SITE_NAME / URL) must use the Wraptors CMS project and a Clerk production
// key; anything else stops the build here.
if (onNetlifyProduction && isLiveSite({ siteName: env.SITE_NAME, url: env.URL })) {
  const problems = liveCmsProblems((name) => env[name]);
  if (problems.length) fail(`refusing a production build with these CMS settings:\n  - ${problems.join('\n  - ')}`);
}

const bundled = new Set(bundledImageKeys());

if (!live) {
  if (strict) {
    fail(onNetlifyProduction
      ? 'this is a production build, but CMS_SUPABASE_URL / CMS_SUPABASE_ANON_KEY are not set in Netlify.'
      : 'CONTEXT=production needs the CMS (set CMS_SUPABASE_URL and CMS_SUPABASE_ANON_KEY), or set CMS_USE_SNAPSHOT=1 to build from the committed snapshot on purpose.');
  }
  const counts = check(await loadSnapshot(), bundled, {});
  log(`WARNING: CMS not configured; building from the committed snapshot in src/data/generated/ (${JSON.stringify(counts)}).`);
  process.exit(0);
}
if (onNetlifyProduction && env.CMS_USE_SNAPSHOT === '1') log('CMS_USE_SNAPSHOT is ignored for production builds.');

const base = env.CMS_SUPABASE_URL.replace(/\/$/, '');
let exported;
try {
  const res = await fetchWithRetry(`${base}/rest/v1/rpc/cms_export_published`, {
    method: 'POST',
    headers: { apikey: env.CMS_SUPABASE_ANON_KEY, Authorization: `Bearer ${env.CMS_SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  exported = await res.json();
} catch (e) {
  if (strict) fail(`could not read the CMS (${e.message}).`);
  log(`WARNING: could not read the CMS (${e.message}); building from the committed snapshot.`);
  check(await loadSnapshot(), bundled, {});
  process.exit(0);
}

if (!exported.publicationId) fail('the CMS has no published content yet (run scripts/cms-seed.mjs first).');
if (!Array.isArray(exported.records) || exported.records.length !== exported.manifestSize) {
  fail(`the CMS returned ${exported.records?.length ?? 0} records but publication ${exported.publicationId} holds ${exported.manifestSize}.`);
}

// Uploaded images used by the published content: into the build's image pipeline.
const mediaDir = join(GENERATED_DIR, 'media');
rmSync(mediaDir, { recursive: true, force: true });
const mediaImports = [];
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
for (const m of exported.media ?? []) {
  const ext = EXT[m.mime];
  if (!ext || !/^cms-[a-z0-9]{10}$/.test(m.key)) fail(`unexpected media entry ${JSON.stringify(m)}`);
  const path = m.storagePath.split('/').map(encodeURIComponent).join('/');
  const res = await fetchWithRetry(`${base}/storage/v1/object/public/cms-media/${path}`, {});
  if (!res.ok) fail(`could not download image ${m.key} (HTTP ${res.status}).`);
  const type = res.headers.get('content-type') ?? '';
  if (!type.startsWith(m.mime)) fail(`image ${m.key} is ${type}, expected ${m.mime}.`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length === 0 || bytes.length > 10485760) fail(`image ${m.key} has an unexpected size (${bytes.length} bytes).`);
  mkdirSync(mediaDir, { recursive: true });
  writeFileSync(join(mediaDir, `${m.key}.${ext}`), bytes);
  mediaImports.push({ key: m.key, file: `${m.key}.${ext}` });
}

const content = recordsToContent(exported.records, await loadSnapshot());
const counts = check(content, new Set([...bundled, ...mediaImports.map((m) => m.key)]), exported.minCounts ?? {});
writeGenerated(content, { publicationId: exported.publicationId, source: 'live', contentHash: contentHash(content) }, mediaImports);
log(`publication ${exported.publicationId}: ${exported.records.length} records, ${mediaImports.length} uploaded image(s) ${JSON.stringify(counts)}`);
