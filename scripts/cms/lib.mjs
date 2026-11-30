// Shared by the CMS build scripts (cms-export, cms-seed, cms-postbuild).
// Node only. No dependencies beyond what the project already has.
//
// The CMS stores each record in exactly the shape the website's data modules
// use. These helpers turn the published records into those modules again,
// check them thoroughly before anything is built, and render _redirects.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as espree from 'espree';
import { SERVICE_PAGE_KEYS, validateServicePage } from '../../src/data/servicePageSections.js';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const GENERATED_DIR = join(ROOT, 'src', 'data', 'generated');
const KEY_ORDER = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'key-order.json'), 'utf8'));

// Fixed pages whose SEO the CMS manages (homepage SEO stays in code, D4).
export const PAGE_SEO_ROUTES = [
  '/services/wraps/', '/services/ppf/', '/services/tint/', '/services/starlight/', '/learn/', '/about/', '/book/',
  '/franchise/', '/services/ceramic/', '/services/custom-builds/', '/services/detailing/', '/services/custom-interiors/',
  '/services/stripes-decals/', '/services/caliper-painting/', '/services/wheel-painting/',
];
// Public pages that are not CMS records.
export const FIXED_ROUTES = ['/', '/about/', '/book/', '/franchise/', '/learn/',
  '/services/wraps/', '/services/ceramic/', '/services/tint/', '/services/starlight/', '/services/ppf/',
  '/services/custom-builds/', '/services/detailing/', '/services/custom-interiors/', '/services/stripes-decals/',
  '/services/caliper-painting/', '/services/wheel-painting/'];

// ── Key order ─────────────────────────────────────────────────────────────────
// Postgres jsonb does not keep object key order. The export restores it:
//   1. like the same record in the previous snapshot (the committed generated
//      files), object by object, so existing content keeps its exact order;
//   2. for new objects or new keys, the merged order the site's data files use
//      (key-order.json, captured once from the original files);
//   3. anything else keeps its order, after those.
export function reorder(value, path, template) {
  if (Array.isArray(value)) return value.map((v, i) => reorder(v, `${path}[]`, Array.isArray(template) ? template[i] : undefined));
  if (!value || typeof value !== 'object') return value;
  const fromTemplate = template && typeof template === 'object' && !Array.isArray(template) ? Object.keys(template) : [];
  const known = KEY_ORDER[path] ?? [];
  const keys = [];
  for (const k of [...fromTemplate, ...known, ...Object.keys(value)]) if (k in value && !keys.includes(k)) keys.push(k);
  if (fromTemplate.length) {
    // A key the template lacks goes where the merged order puts it, not last.
    for (const k of keys.filter((x) => !fromTemplate.includes(x) && known.includes(x))) {
      keys.splice(keys.indexOf(k), 1);
      const prev = known.slice(0, known.indexOf(k)).reverse().find((p) => keys.includes(p));
      keys.splice(prev === undefined ? 0 : keys.indexOf(prev) + 1, 0, k);
    }
  }
  return Object.fromEntries(keys.map((k) => [k, reorder(value[k], `${path}.${k}`, template?.[k])]));
}

// Builds a key-order map from example content (used once, from the original
// files): a stable merge that respects every object's own order where possible.
export function captureKeyOrder(rootsByPath) {
  const seqs = {};
  const visit = (value, path) => {
    if (Array.isArray(value)) return value.forEach((v) => visit(v, `${path}[]`));
    if (!value || typeof value !== 'object') return;
    (seqs[path] ??= []).push(Object.keys(value));
    for (const [k, v] of Object.entries(value)) visit(v, `${path}.${k}`);
  };
  for (const [path, values] of Object.entries(rootsByPath)) values.forEach((v) => visit(v, path));
  const order = {};
  for (const [path, list] of Object.entries(seqs)) {
    const firstSeen = [];
    const after = new Map();
    for (const seq of list) {
      seq.forEach((k, i) => {
        if (!firstSeen.includes(k)) firstSeen.push(k);
        if (i > 0) (after.get(k) ?? after.set(k, new Set()).get(k)).add(seq[i - 1]);
      });
    }
    const out = [];
    while (out.length < firstSeen.length) {
      const ready = firstSeen.find((k) => !out.includes(k) && [...(after.get(k) ?? [])].every((p) => out.includes(p)))
        ?? firstSeen.find((k) => !out.includes(k));
      out.push(ready);
    }
    order[path] = out;
  }
  return order;
}

// ── Records ↔ site content ────────────────────────────────────────────────────
const byType = (records, type) => records.filter((r) => r.type === type)
  .sort((a, b) => a.sort - b.sort || (a.key < b.key ? -1 : 1));

// `previous` (optional) is the last snapshot in the same shape; it is only used
// as the key-order template for records that already existed.
export function recordsToContent(records, previous = {}) {
  const prevList = (name, keyField) => new Map((previous[name] ?? []).map((d) => [d[keyField], d]));
  const prevArticles = prevList('ARTICLES', 'slug');
  const prevCategories = prevList('CATEGORIES', 'slug');
  const prevLocations = prevList('LOCATIONS', 'slug');
  const prevFocus = prevList('FOCUS_PAGES', 'slug');
  const prevRedirects = prevList('REDIRECTS', 'from');
  const list = (type, prev) => byType(records, type).map((r) => reorder(r.data, type, prev.get(r.key)));
  const map = (type, name) => Object.fromEntries(byType(records, type).map((r) => [r.key, reorder(r.data, type, previous[name]?.[r.key])]));
  return {
    ARTICLES: list('article', prevArticles),
    CATEGORIES: list('article_category', prevCategories),
    LOCATIONS: list('location', prevLocations),
    FOCUS_PAGES: list('focus_page', prevFocus),
    SERVICE_DETAILS: map('service_details', 'SERVICE_DETAILS'),
    SERVICE_FAQS: map('service_faqs', 'SERVICE_FAQS'),
    SERVICE_PAGES: map('service_page', 'SERVICE_PAGES'),
    PAGE_SEO: map('page_seo', 'PAGE_SEO'),
    REDIRECTS: byType(records, 'redirect').filter((r) => r.data.active)
      .map((r) => reorder(r.data, 'redirect', prevRedirects.get(r.data.from))),
  };
}

// Inverse, for the seed: every record with its type, key and display order.
export function contentToRecords(c) {
  const out = [];
  const push = (type, key, data, i) => out.push({ type, key, data, sort: (i + 1) * 10 });
  c.ARTICLES.forEach((d, i) => push('article', d.slug, d, i));
  c.CATEGORIES.forEach((d, i) => push('article_category', d.slug, d, i));
  c.LOCATIONS.forEach((d, i) => push('location', d.slug, d, i));
  c.FOCUS_PAGES.forEach((d, i) => push('focus_page', d.slug, d, i));
  Object.entries(c.SERVICE_DETAILS).forEach(([k, d], i) => push('service_details', k, d, i));
  Object.entries(c.SERVICE_FAQS).forEach(([k, d], i) => push('service_faqs', k, d, i));
  Object.entries(c.SERVICE_PAGES).forEach(([k, d], i) => push('service_page', k, d, i));
  Object.entries(c.PAGE_SEO).forEach(([k, d], i) => push('page_seo', k, d, i));
  c.REDIRECTS.forEach((d, i) => push('redirect', normPath(d.from), d, i));
  return out;
}

export function normPath(p) {
  if (!p || /^https?:\/\//.test(p) || /[?#]/.test(p) || /\.[A-Za-z0-9]+$/.test(p) || p.endsWith('/')) return p;
  return `${p}/`;
}

// ── Generated modules ─────────────────────────────────────────────────────────
const HEADER = '// GENERATED by scripts/cms-export.mjs from the published CMS content. Do not edit by hand:\n'
  + '// edit the content in the CMS, or for local development run the export again.\n';
const js = (exports) => `${HEADER}${Object.entries(exports).map(([n, v]) => `export const ${n} = ${JSON.stringify(v, null, 2)};\n`).join('\n')}`;

export function contentHash(content) {
  return createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16);
}

export function generatedFiles(content, meta, mediaImports = []) {
  const imageLines = mediaImports.map((m, i) => `import cmsImage${i} from ${JSON.stringify(`./media/${m.file}`)};`).join('\n');
  const imageMap = `export const CMS_IMAGES = {${mediaImports.map((m, i) => `\n  ${JSON.stringify(m.key)}: cmsImage${i},`).join('')}${mediaImports.length ? '\n' : ''}};\n`;
  return {
    'articles.generated.js': js({ ARTICLES: content.ARTICLES, CATEGORIES: content.CATEGORIES }),
    'locations.generated.js': js({ LOCATIONS: content.LOCATIONS }),
    'focusPages.generated.js': js({ FOCUS_PAGES: content.FOCUS_PAGES }),
    'serviceDetails.generated.js': js({ SERVICE_DETAILS: content.SERVICE_DETAILS }),
    'serviceFaqs.generated.js': js({ SERVICE_FAQS: content.SERVICE_FAQS }),
    'servicePages.generated.js': js({ SERVICE_PAGES: content.SERVICE_PAGES }),
    'pageSeo.generated.js': js({ PAGE_SEO: content.PAGE_SEO }),
    'redirects.generated.js': js({ REDIRECTS: content.REDIRECTS }),
    'cmsImages.generated.js': `${HEADER}${imageLines}${imageLines ? '\n\n' : ''}${imageMap}`,
    'meta.generated.json': `${JSON.stringify(meta, null, 2)}\n`,
  };
}

export function writeGenerated(content, meta, mediaImports = []) {
  mkdirSync(GENERATED_DIR, { recursive: true });
  for (const [name, text] of Object.entries(generatedFiles(content, meta, mediaImports))) {
    writeFileSync(join(GENERATED_DIR, name), text);
  }
}

// ── Image keys the site can render (bundled + CMS uploads) ────────────────────
export function bundledImageKeys() {
  const ast = espree.parse(readFileSync(join(ROOT, 'src', 'data', 'articleImages.js'), 'utf8'),
    { ecmaVersion: 'latest', sourceType: 'module' });
  for (const node of ast.body) {
    const decl = node.type === 'ExportNamedDeclaration' ? node.declaration : null;
    const v = decl?.declarations?.find((d) => d.id.name === 'ARTICLE_IMAGES');
    if (v) {
      return v.init.properties.filter((p) => p.type === 'Property').map((p) => p.key.name ?? p.key.value);
    }
  }
  throw new Error('ARTICLE_IMAGES not found in src/data/articleImages.js');
}

// ── Validation: refuse to build anything incomplete or broken ─────────────────
export function validateContent(c, { imageKeys, minCounts = {} }) {
  const errors = [];
  const err = (where, msg) => errors.push(`${where}: ${msg}`);
  const isStr = (v) => typeof v === 'string';
  const nonEmpty = (v) => isStr(v) && v.trim() !== '';
  const strArr = (v) => Array.isArray(v) && v.every(isStr);
  const keysOnly = (o, allowed, where) => Object.keys(o ?? {}).forEach((k) => { if (!allowed.includes(k)) err(where, `unexpected field "${k}"`); });

  const articles = new Set(c.ARTICLES.map((a) => a.slug));
  const categories = new Set(c.CATEGORIES.map((x) => x.slug));
  const locations = new Set(c.LOCATIONS.map((l) => l.slug));
  const routes = new Set([...FIXED_ROUTES, ...[...articles].map((s) => `/learn/${s}/`),
    ...[...categories].map((s) => `/learn/category/${s}/`), ...[...locations].map((s) => `/areas/${s}/`),
    ...c.FOCUS_PAGES.map((f) => `/services/${f.slug}/`)]);
  const linkOk = (to, where) => {
    if (!nonEmpty(to)) return err(where, 'empty link');
    if (/^https:\/\//.test(to)) return;
    const path = to.split('#')[0];
    if (path === '' || !routes.has(normPath(path))) err(where, `links to ${to}, which is not a page on the site`);
  };
  const links = (arr, where) => {
    if (arr === undefined) return;
    if (!Array.isArray(arr)) return err(where, 'must be a list of links');
    arr.forEach((l, i) => { keysOnly(l, ['label', 'to'], `${where}[${i}]`); if (!nonEmpty(l.label)) err(`${where}[${i}]`, 'needs a label'); linkOk(l.to, `${where}[${i}]`); });
  };
  const faqs = (arr, where) => {
    if (!Array.isArray(arr)) return err(where, 'must be a list');
    arr.forEach((f, i) => { keysOnly(f, ['q', 'a'], `${where}[${i}]`); if (!nonEmpty(f.q) || !nonEmpty(f.a)) err(`${where}[${i}]`, 'needs a question and an answer'); });
  };
  const unique = (list, where) => {
    const seen = new Set();
    list.forEach((k) => { if (seen.has(k)) err(where, `"${k}" is used twice`); seen.add(k); });
  };
  const image = (key, where) => { if (!imageKeys.has(key)) err(where, `image "${key}" does not exist`); };
  const canonical = (o, where) => {
    if (o.canonicalUrl !== undefined && !/^https:\/\/wraptorsdubai\.com\/([A-Za-z0-9._~-]+\/)*$/.test(o.canonicalUrl)) err(where, 'canonical URL must be a wraptorsdubai.com page');
  };

  unique(c.ARTICLES.map((a) => a.slug), 'articles');
  unique(c.LOCATIONS.map((l) => l.slug), 'locations');
  unique(c.FOCUS_PAGES.map((f) => f.slug), 'focus pages');
  unique(c.CATEGORIES.map((x) => x.slug), 'categories');

  for (const a of c.ARTICLES) {
    const w = `article ${a.slug}`;
    for (const f of ['title', 'slug', 'category', 'relatedService', 'seoTitle', 'metaDescription', 'excerpt', 'heroImageKey', 'intro', 'relatedGeo']) {
      if (!nonEmpty(a[f])) err(w, `"${f}" is required`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.publishDate) || !/^\d{4}-\d{2}-\d{2}$/.test(a.updatedDate)) err(w, 'dates must be YYYY-MM-DD');
    if (typeof a.featured !== 'boolean') err(w, '"featured" must be true or false');
    if (!categories.has(a.category)) err(w, `category "${a.category}" does not exist`);
    if (!locations.has(a.relatedGeo)) err(w, `related area "${a.relatedGeo}" does not exist`);
    image(a.heroImageKey, w);
    if (a.ogImageKey !== undefined) image(a.ogImageKey, `${w} OG image`);
    if (!Array.isArray(a.sections) || a.sections.length === 0) err(w, 'needs at least one section');
    (a.sections ?? []).forEach((s, i) => {
      const ws = `${w} section ${i + 1}`;
      keysOnly(s, ['heading', 'body', 'image', 'imageAlt', 'imageDecorative'], ws);
      if (!nonEmpty(s.heading)) err(ws, 'needs a heading');
      if (!strArr(s.body) || s.body.length === 0 || !s.body.every(nonEmpty)) err(ws, 'needs at least one paragraph');
      if (s.image !== undefined) image(s.image, ws);
    });
    faqs(a.faqs, `${w} FAQs`);
    if (!strArr(a.relatedArticles)) err(w, 'related articles must be slugs');
    (a.relatedArticles ?? []).forEach((s) => { if (!articles.has(s)) err(w, `related article "${s}" does not exist`); if (s === a.slug) err(w, 'related to itself'); });
    links(a.alsoSee, `${w} also see`);
    canonical(a, w);
  }
  for (const x of c.CATEGORIES) {
    if (!nonEmpty(x.label) || !nonEmpty(x.relatedService)) err(`category ${x.slug}`, 'needs a label and related service');
  }
  for (const l of c.LOCATIONS) {
    const w = `location ${l.slug}`;
    for (const f of ['locationName', 'seoTitle', 'metaDescription', 'h1', 'eyebrow', 'primaryKeyword', 'localAngleHeading', 'trustHeading']) {
      if (!nonEmpty(l[f])) err(w, `"${f}" is required`);
    }
    if (!strArr(l.heroCopy) || !strArr(l.localAngle) || !strArr(l.secondaryKeywords)) err(w, 'hero copy, local angle and keywords must be text lists');
    if (!Array.isArray(l.services) || l.services.length === 0) err(w, 'needs services');
    (l.services ?? []).forEach((s, i) => { if (!nonEmpty(s.id) || !nonEmpty(s.title) || !nonEmpty(s.description)) err(`${w} service ${i + 1}`, 'needs id, title and description'); });
    faqs(l.faqs, `${w} FAQs`);
    (l.relatedAreas ?? []).forEach((s) => { if (!locations.has(s)) err(w, `related area "${s}" does not exist`); });
    canonical(l, w);
  }
  for (const f of c.FOCUS_PAGES) {
    const w = `focus page ${f.slug}`;
    for (const k of ['seoTitle', 'metaDescription', 'serviceName', 'eyebrow', 'headline', 'supportingLine', 'quoteService']) {
      if (!nonEmpty(f[k])) err(w, `"${k}" is required`);
    }
    if (typeof f.published !== 'boolean') err(w, '"published" must be true or false');
    if (!f.parent || !nonEmpty(f.parent.label)) err(w, 'needs a parent service');
    else linkOk(f.parent.path, `${w} parent`);
    if (FIXED_ROUTES.includes(`/services/${f.slug}/`)) err(w, 'slug is a fixed service page');
    (f.sections ?? []).forEach((s, i) => {
      const ws = `${w} section ${i + 1}`;
      keysOnly(s, ['heading', 'body', 'points', 'links'], ws);
      if (!nonEmpty(s.heading) || !strArr(s.body)) err(ws, 'needs a heading and paragraphs');
      if (s.points !== undefined && !strArr(s.points)) err(ws, 'points must be text');
      links(s.links, `${ws} links`);
    });
    if (f.process !== undefined) {
      (f.process.steps ?? []).forEach((s, i) => { if (!nonEmpty(s.n) || !nonEmpty(s.title) || !nonEmpty(s.desc)) err(`${w} step ${i + 1}`, 'needs number, title and text'); });
    }
    faqs(f.faqs, `${w} FAQs`);
    canonical(f, w);
  }
  for (const [k, d] of Object.entries(c.SERVICE_DETAILS)) {
    const w = `service details ${k}`;
    for (const f of ['serviceName', 'eyebrow', 'heading', 'lead']) if (!nonEmpty(d[f])) err(w, `"${f}" is required`);
    linkOk(d.path, `${w} path`);
    (d.items ?? []).forEach((it, i) => { if (!nonEmpty(it.heading) || !nonEmpty(it.body)) err(`${w} item ${i + 1}`, 'needs heading and text'); links(it.links, `${w} item ${i + 1} links`); });
    links(d.links, `${w} links`);
  }
  for (const [k, list] of Object.entries(c.SERVICE_FAQS)) faqs(list, `service FAQs ${k}`);
  // Service pages: every page present, each valid against the shared section model.
  for (const k of SERVICE_PAGE_KEYS) if (!c.SERVICE_PAGES[k]) err(`service page ${k}`, 'is missing');
  for (const [k, d] of Object.entries(c.SERVICE_PAGES)) validateServicePage(k, d, { routes, imageKeys }).forEach((e) => errors.push(e));
  for (const r of PAGE_SEO_ROUTES) {
    const s = c.PAGE_SEO[r];
    if (!s || !nonEmpty(s.title) || !nonEmpty(s.description)) err(`page SEO ${r}`, 'needs a title and a description');
  }
  for (const r of Object.keys(c.PAGE_SEO)) if (!PAGE_SEO_ROUTES.includes(r)) err(`page SEO ${r}`, 'is not a managed page');
  const froms = new Set();
  for (const r of c.REDIRECTS) {
    const w = `redirect ${r.from}`;
    if (!/^\//.test(r.from) || !/^(\/|https:\/\/)/.test(r.to)) err(w, 'needs a path and a target');
    if (![301, 302].includes(r.status)) err(w, 'type must be 301 or 302');
    if (froms.has(normPath(r.from))) err(w, 'duplicate');
    froms.add(normPath(r.from));
    if (routes.has(normPath(r.from))) err(w, 'is a page on the site, so the redirect would never run');
    if (!/^https:/.test(r.to)) linkOk(r.to, `${w} target`);
  }
  for (const r of c.REDIRECTS) if (froms.has(normPath(r.to))) err(`redirect ${r.from}`, `points at ${r.to}, which redirects again (chain)`);

  const counts = {
    article: c.ARTICLES.length, article_category: c.CATEGORIES.length, location: c.LOCATIONS.length,
    focus_page: c.FOCUS_PAGES.length, service_details: Object.keys(c.SERVICE_DETAILS).length,
    service_faqs: Object.keys(c.SERVICE_FAQS).length, service_page: Object.keys(c.SERVICE_PAGES).length,
    page_seo: Object.keys(c.PAGE_SEO).length,
    redirect_legacy: c.REDIRECTS.filter((r) => r.source === 'legacy').length,
  };
  for (const [type, min] of Object.entries(minCounts)) {
    if ((counts[type] ?? 0) < min) err('counts', `${type}: ${counts[type] ?? 0} found, at least ${min} expected`);
  }
  return { errors, counts };
}

// ── _redirects ────────────────────────────────────────────────────────────────
const LEGACY_HEADER = [
  '# Old URLs from a previous site on this domain (Search Console 404 export, Nov 2026).',
  '# Each points at the current page for the same service or topic; Netlify matches',
  '# with and without the trailing slash. Paths with no equivalent are left to 404.',
];
const CMS_HEADER = ['# Redirects managed in the CMS (URL changes and manual redirects).'];
const CATCH_ALL = [
  '',
  '# Every real route the app defines (home, services, GEO areas, Learn hub/',
  '# categories/articles) is prerendered to a real static file by',
  '# scripts/prerender.mjs, and static files always take priority over this',
  '# file on Netlify — so this catch-all only ever fires for a genuinely',
  '# invalid path, which is exactly when it should 404 rather than pretend to',
  '# be the homepage.',
  '/*  /404.html  404',
];

// Netlify rules in order: legacy, then CMS-managed, then site-level rules
// (extraRules, e.g. the admin rewrite), then the 404 catch-all.
export function renderRedirects(redirects, extraRules = []) {
  const legacy = redirects.filter((r) => r.source === 'legacy');
  const managed = redirects.filter((r) => r.source !== 'legacy');
  const fromW = Math.max(57, ...redirects.map((r) => r.from.length + 2));
  const toW = Math.max(41, ...redirects.map((r) => r.to.length + 2));
  const line = (r) => `${r.from.padEnd(fromW)}${r.to.padEnd(toW)}${r.status}${r.force ? '!' : ''}`;
  const out = [...LEGACY_HEADER, ...legacy.map(line)];
  if (managed.length) out.push('', ...CMS_HEADER, ...managed.map(line));
  if (extraRules.length) out.push('', ...extraRules);
  out.push(...CATCH_ALL);
  return `${out.join('\n')}\n`;
}

// Reads the legacy rules from a _redirects file (used once, by the seed).
export function parseRedirectsFile(text) {
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split(/\s+/)).filter(([from]) => from !== '/*')
    .map(([from, to, status]) => ({ from, to, status: Number(status.replace('!', '')), force: status.endsWith('!'),
      active: true, source: 'legacy', locked: true }));
}
