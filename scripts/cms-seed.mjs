#!/usr/bin/env node
// One-time import of the website's current content into the Wraptors CMS
// database, as the first published snapshot.
//
//   node scripts/cms-seed.mjs          dry run: validates everything, reports what would happen
//   node scripts/cms-seed.mjs --yes    imports
//
// Source of truth: the content the website builds from today (src/data,
// through the same modules the pages import) and the legacy redirects in
// public/_redirects. Every record is validated by the database first; if any
// fails, nothing is written. Safe to run again: records already in the CMS
// with the same content are skipped, and a record whose CMS content differs
// is reported and never overwritten.
//
// Needs .env.cms.local with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, contentToRecords, parseRedirectsFile, validateContent, bundledImageKeys } from './cms/lib.mjs';

const ENV_FILE = join(ROOT, '.env.cms.local');
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. Put them in .env.cms.local (see .env.example).');
  process.exit(1);
}
const apply = process.argv.includes('--yes');

const { ARTICLES, CATEGORIES } = await import('../src/data/articles.js');
const { LOCATIONS } = await import('../src/data/geoLocations.js');
const { FOCUS_PAGES, SERVICE_DETAILS } = await import('../src/data/serviceSeo.js');
const { SERVICE_FAQS } = await import('../src/data/serviceFaqs.js');
const { PAGE_SEO } = await import('../src/data/pageSeo.js');
// The 15 legacy rules exactly as public/_redirects has them (D5).
const REDIRECTS = parseRedirectsFile(readFileSync(join(ROOT, 'public', '_redirects'), 'utf8'));
const { REDIRECTS: SNAPSHOT_REDIRECTS } = await import('../src/data/generated/redirects.generated.js');
if (JSON.stringify(REDIRECTS) !== JSON.stringify(SNAPSHOT_REDIRECTS)) {
  console.error('public/_redirects and src/data/generated/redirects.generated.js disagree; resolve that first.');
  process.exit(1);
}

const content = { ARTICLES, CATEGORIES, LOCATIONS, FOCUS_PAGES, SERVICE_DETAILS, SERVICE_FAQS, PAGE_SEO, REDIRECTS };
const { errors, counts } = validateContent(content, { imageKeys: new Set(bundledImageKeys()) });
if (errors.length) {
  console.error(`The current content fails validation (${errors.length}):`);
  errors.forEach((e) => console.error(`  - ${e}`));
  process.exit(1);
}
const records = contentToRecords(content);
console.log(`Source: ${records.length} records`, counts);

const res = await fetch(`${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/rpc/cms_seed_import`, {
  method: 'POST',
  headers: {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ p_records: records, p_apply: apply }),
});
const text = await res.text();
if (!res.ok) {
  console.error(`Refused by the database: ${text}`);
  process.exit(1);
}
const r = JSON.parse(text);
if (r.errors?.length) {
  console.error('The database rejected these records (nothing was written):');
  r.errors.forEach((e) => console.error(`  - ${e.type} ${e.key}: ${e.error}`));
  process.exit(1);
}
if (r.conflicts?.length) {
  console.log(`Already in the CMS with different content (left untouched): ${r.conflicts.length}`);
  r.conflicts.forEach((c) => console.log(`  - ${c.type} ${c.key} (${c.state})`));
}
if (r.applied) {
  console.log(`Imported ${r.inserted} records as publication ${r.publicationId}; ${r.unchanged} already present.`);
} else {
  console.log(`${r.toInsert ?? 0} to import, ${r.unchanged} already present.`);
  if (!apply) console.log('Dry run. Nothing changed. Re-run with --yes to import.');
}
