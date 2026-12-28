#!/usr/bin/env node
// Last build step, after the prerender:
//   1. writes dist/_redirects from the CMS redirects (legacy rules first, then
//      CMS rules, then the 404 catch-all), replacing the copy Vite made of
//      public/_redirects;
//   2. checks every internal link in every built page: a link to a page that
//      doesn't exist fails the build; a link that only works through a
//      redirect is reported.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT, normPath, renderRedirects } from './cms/lib.mjs';
import { REDIRECTS } from '../src/data/generated/redirects.generated.js';

const DIST = join(ROOT, 'dist');
const log = (m) => console.log(`[cms-postbuild] ${m}`);
if (!existsSync(join(DIST, 'index.html'))) {
  console.error('[cms-postbuild] dist/ has no build to finish.');
  process.exit(1);
}

// ── 1. _redirects ─────────────────────────────────────────────────────────────
// The CMS admin is its own app: every /admin/ address loads its page.
const ADMIN_RULES = existsSync(join(DIST, 'admin', 'index.html')) ? ['/admin/*  /admin/index.html  200'] : [];
// The PPF landing pages (public/ppf-*, docs/PPF-LANDING-PAGES.md) answer only at
// their folder address: /ppf-dubai/index.html redirects to /ppf-dubai/.
// Forced (!), because the file exists; before the 404 catch-all.
const PPF_RULES = ['ppf-dubai', 'ppf-dubai-whatsapp', 'ppf-privacy']
  .filter((page) => existsSync(join(DIST, page, 'index.html')))
  .map((page) => `/${page}/index.html  /${page}/  301!`);
const redirectsText = renderRedirects(REDIRECTS, [...ADMIN_RULES, ...PPF_RULES]);
writeFileSync(join(DIST, '_redirects'), redirectsText);
log(`_redirects: ${REDIRECTS.length} rules${ADMIN_RULES.length ? ' + admin rewrite' : ''}${PPF_RULES.length ? ` + ${PPF_RULES.length} PPF page rules` : ''} + 404 catch-all`);

// ── 1b. /cms-build.json: which publication this build contains, so the CMS
// can confirm a publish really is what the live site serves.
const meta = JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'generated', 'meta.generated.json'), 'utf8'));
writeFileSync(join(DIST, 'cms-build.json'), `${JSON.stringify({ publicationId: meta.publicationId, contentHash: meta.contentHash, source: meta.source })}
`);
log(`cms-build.json: publication ${meta.publicationId ?? '(snapshot)'}`);

// ── 2. Internal links ─────────────────────────────────────────────────────────
const htmlFiles = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.html')) htmlFiles.push(p);
  }
})(DIST);

const redirectSources = new Set(REDIRECTS.map((r) => normPath(r.from)));
const pageExists = (path) => existsSync(join(DIST, path, 'index.html')) || (path === '/' && existsSync(join(DIST, 'index.html')));
const fileExists = (path) => existsSync(join(DIST, path)) && statSync(join(DIST, path)).isFile();
const broken = [];
const viaRedirect = [];
for (const file of htmlFiles) {
  const page = `/${relative(DIST, file).replace(/\\/g, '/').replace(/index\.html$/, '')}`;
  const html = readFileSync(file, 'utf8');
  for (const [, raw] of html.matchAll(/<a\b[^>]*?\shref="([^"]*)"/g)) {
    const href = raw.replace(/&amp;/g, '&');
    if (!href.startsWith('/') || href.startsWith('//')) continue;
    const path = decodeURI(href.split(/[?#]/)[0]);
    if (path === '') continue;
    if (fileExists(path) || pageExists(normPath(path))) {
      if (!path.endsWith('/') && !fileExists(path)) viaRedirect.push(`${page} -> ${href} (missing trailing slash)`);
      continue;
    }
    if (redirectSources.has(normPath(path))) viaRedirect.push(`${page} -> ${href} (redirect)`);
    else broken.push(`${page} -> ${href}`);
  }
}
log(`links: ${htmlFiles.length} pages checked, ${broken.length} broken, ${viaRedirect.length} via a redirect`);
[...new Set(viaRedirect)].slice(0, 20).forEach((l) => log(`  note: ${l}`));
if (broken.length) {
  console.error('[cms-postbuild] FAILED: links to pages that do not exist:');
  [...new Set(broken)].forEach((l) => console.error(`  - ${l}`));
  process.exit(1);
}
