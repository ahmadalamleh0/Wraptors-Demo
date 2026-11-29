#!/usr/bin/env node
// Compares two production builds page by page, to prove a change left the
// public website the same:
//
//   node scripts/verify-build.mjs <baseline dist> <new dist>
//
// Asset filenames carry content hashes that change whenever any code changes,
// so they are normalised (name-HASH.ext -> name.ext) before comparing. So is
// the globe's per-render random SVG id. Then:
//   * the file lists must match;
//   * every non-JavaScript file (images, CSS, fonts, video, sitemap.xml,
//     robots.txt, _headers, _redirects, manifest, ...) must be byte-identical
//     (line endings normalised);
//   * every HTML page must be identical after normalisation; if not, each SEO
//     field is compared and reported: title, description, canonical, robots,
//     Open Graph, Twitter, JSON-LD, headings, visible text, links, images and
//     preloaded scripts.
// JavaScript bundles are expected to differ (they contain the changed code)
// and are only counted. Exit code 1 on any difference.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const [baseDir, newDir] = process.argv.slice(2);
if (!baseDir || !newDir) {
  console.error('Usage: node scripts/verify-build.mjs <baseline dist> <new dist>');
  process.exit(2);
}

const list = (dir) => {
  const out = [];
  (function walk(d) {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p); else out.push(relative(dir, p).replace(/\\/g, '/'));
    }
  })(dir);
  return out;
};
const normName = (f) => f
  .replace(/\.srcset-(\d+)-[0-9a-f]{8}\.webp$/, '.srcset-$1.webp')
  .replace(/-[A-Za-z0-9_-]{8}(\.[a-z0-9]+)$/, '$1');
const normText = (s) => s.replace(/\r\n/g, '\n')
  .replace(/\/assets\/([^"'\s()?#,]+?)\.srcset-(\d+)-[0-9a-f]{8}\.webp/g, '/assets/$1.srcset-$2.webp')
  .replace(/\/assets\/([^"'\s()?#,]+?)-[A-Za-z0-9_-]{8}(\.[a-z0-9]+)/g, '/assets/$1$2')
  .replace(/(id="|url\(#)([glsaoc])[a-z0-9]{4}(?=["\)])/g, '$1$2____');
// Two things the prerender captures differently from one run to the next of
// the SAME code (measured by building the unchanged baseline twice): whether
// the workbox-range-requests chunk was requested in time to be preloaded, and
// the inline opacity the homepage's desktop hero video had at the moment of the
// snapshot. Both are normalised on both sides and reported, never hidden.
const FLAKY = /<link rel="modulepreload" crossorigin="" href="\/assets\/workbox-range-requests\.js">/g;
const HERO_OPACITY = /(<video class="_video_[a-z0-9]+_\d+"[^>]*?) style="opacity: [01];"/g;

const problems = [];
const baseFiles = list(baseDir);
const newFiles = list(newDir);
const baseMap = new Map(baseFiles.map((f) => [normName(f), f]));
const newMap = new Map(newFiles.map((f) => [normName(f), f]));
// The bundler keeps one copy of byte-identical assets under one of their
// names, and which name wins can change between builds (stars.avif and
// "stars - Copy.jpeg" are the same bytes). Same bytes under another name is
// the same file: paired up here, reported, and the name mapped in the HTML.
const renamed = [];
const assetRename = new Map();
const missing = [...baseMap.keys()].filter((k) => !newMap.has(k));
// /cms-build.json (which CMS publication a build contains) is also expected.
const EXPECTED_NEW = (k) => k.startsWith('admin/') || k === 'cms-build.json';
const extra = [...newMap.keys()].filter((k) => !baseMap.has(k) && !EXPECTED_NEW(k));
for (const m of missing) {
  const mb = readFileSync(join(baseDir, baseMap.get(m)));
  const twin = extra.find((x) => readFileSync(join(newDir, newMap.get(x))).equals(mb));
  if (twin) {
    renamed.push(`${m} = ${twin} (identical bytes)`);
    assetRename.set(`/${newMap.get(twin)}`.replace(/ /g, '%20'), `/${baseMap.get(m)}`.replace(/ /g, '%20'));
    extra.splice(extra.indexOf(twin), 1);
    newMap.set(m, newMap.get(twin));
    newMap.delete(twin);
  }
}
for (const k of baseMap.keys()) if (!newMap.has(k)) problems.push(`missing in new build: ${k}`);
// The CMS admin (its own app in /admin/) is an expected addition; reported, not compared.
const adminFiles = [...newMap.keys()].filter((k) => k.startsWith('admin/') && !baseMap.has(k));
for (const k of extra) problems.push(`only in new build: ${k}`);
const applyRenames = (s) => { for (const [from, to] of assetRename) s = s.split(from).join(to); return s; };

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
function fields(html) {
  const all = (re) => [...html.matchAll(re)].map((m) => decode(m[1]));
  const attrs = (tag) => Object.fromEntries([...tag.matchAll(/\s([a-z:-]+)="([^"]*)"/g)].map((m) => [m[1], decode(m[2])]));
  const metas = [...html.matchAll(/<meta\b[^>]*>/g)].map((m) => attrs(m[0]));
  const body = html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ');
  return {
    title: all(/<title>([\s\S]*?)<\/title>/g),
    description: metas.filter((m) => m.name === 'description').map((m) => m.content),
    robots: metas.filter((m) => m.name === 'robots').map((m) => m.content),
    canonical: all(/<link rel="canonical" href="([^"]*)"/g),
    openGraph: metas.filter((m) => m.property?.startsWith('og:')).map((m) => `${m.property}=${m.content}`),
    twitter: metas.filter((m) => m.name?.startsWith('twitter:')).map((m) => `${m.name}=${m.content}`),
    jsonLd: all(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g).map((j) => JSON.stringify(JSON.parse(j))),
    headings: [...body.matchAll(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => `${m[1]}: ${decode(m[2].replace(/<[^>]+>/g, ''))}`),
    text: decode(body.replace(/<[^>]+>/g, ' ')).split(/\s+/).filter(Boolean).join(' '),
    links: all(/<a\b[^>]*?\shref="([^"]*)"/g),
    images: [...html.matchAll(/<img\b[^>]*>/g)].map((m) => { const a = attrs(m[0]); return `${a.src} alt=${a.alt ?? '(none)'}`; }),
    preloads: all(/<link rel="modulepreload"[^>]*href="([^"]*)"/g).sort(),
  };
}

let identicalHtml = 0;
let identicalOther = 0;
let jsDiffer = 0;
const flaky = [];
const adminAdditions = [];
for (const [k, bf] of baseMap) {
  const nf = newMap.get(k);
  if (!nf) continue;
  if (k.endsWith('.js')) {
    if (readFileSync(join(baseDir, bf), 'utf8') !== readFileSync(join(newDir, nf), 'utf8')) jsDiffer++;
    continue;
  }
  if (k.endsWith('.html')) {
    let a = normText(readFileSync(join(baseDir, bf), 'utf8'));
    let b = normText(applyRenames(readFileSync(join(newDir, nf), 'utf8')));
    const preloads = (s) => s.match(FLAKY)?.length ?? 0;
    const opacity = (s) => [...s.matchAll(HERO_OPACITY)].map((m) => m[0]).join('|');
    if (preloads(a) !== preloads(b)) flaky.push(`${k}: workbox-range-requests preload`);
    if (opacity(a) !== opacity(b)) flaky.push(`${k}: hero video opacity at snapshot time`);
    a = a.replace(FLAKY, '').replace(HERO_OPACITY, '$1');
    b = b.replace(FLAKY, '').replace(HERO_OPACITY, '$1');
    if (a === b) { identicalHtml++; continue; }
    const fa = fields(a);
    const fb = fields(b);
    const diffs = Object.keys(fa).filter((f) => JSON.stringify(fa[f]) !== JSON.stringify(fb[f]));
    problems.push(`${k}: differs${diffs.length ? ` in ${diffs.join(', ')}` : ' (markup only; every SEO field and the visible text match)'}`);
    for (const f of diffs.slice(0, 4)) {
      const x = [].concat(fa[f]).filter((v) => ![].concat(fb[f]).includes(v)).slice(0, 2);
      const y = [].concat(fb[f]).filter((v) => ![].concat(fa[f]).includes(v)).slice(0, 2);
      problems.push(`    ${f}: baseline ${JSON.stringify(x).slice(0, 240)} | new ${JSON.stringify(y).slice(0, 240)}`);
    }
    continue;
  }
  const textLike = /\.(css|xml|txt|json|webmanifest|svg)$|_headers$|_redirects$/.test(k);
  const a = readFileSync(join(baseDir, bf));
  const b = readFileSync(join(newDir, nf));
  const same = textLike ? normText(a.toString('utf8')) === normText(b.toString('utf8')) : a.equals(b);
  if (same) { identicalOther++; continue; }
  // _headers / _redirects may only GAIN lines for the CMS admin (/admin/*),
  // never lose or change any existing line.
  if (k === '_headers' || k === '_redirects') {
    // New file = old file with ONE block inserted, and that block is about /admin/.
    const baseLines = normText(a.toString('utf8')).split('\n');
    const newLines = normText(b.toString('utf8')).split('\n');
    let p = 0;
    while (p < baseLines.length && baseLines[p] === newLines[p]) p++;
    let s = 0;
    while (s < baseLines.length - p && baseLines[baseLines.length - 1 - s] === newLines[newLines.length - 1 - s]) s++;
    const inserted = newLines.slice(p, newLines.length - s);
    const onlyInserted = p + s === baseLines.length;
    const ours = (l) => /\/admin\/|\/cms-build\.json/.test(l);
    const aboutAdmin = inserted.some(ours)
      && inserted.every((l) => !l.trim() || /^#/.test(l) || ours(l) || /^\s+[A-Za-z-]+: /.test(l));
    if (onlyInserted && aboutAdmin) {
      adminAdditions.push(`${k}: ${inserted.filter((l) => l.trim() && !l.startsWith('#')).length} line(s) inserted for /admin/ and /cms-build.json; every existing line unchanged and in order`);
      identicalOther++;
      continue;
    }
  }
  problems.push(`${k}: content differs`);
}

const htmlCount = [...baseMap.keys()].filter((k) => k.endsWith('.html')).length;
console.log(`files: baseline ${baseFiles.length}, new ${newFiles.length}${adminFiles.length ? ` (${adminFiles.length} of them the CMS admin in /admin/)` : ''}`);
console.log(`HTML pages identical: ${identicalHtml}/${htmlCount}`);
console.log(`other files byte-identical: ${identicalOther}/${[...baseMap.keys()].filter((k) => !k.endsWith('.html') && !k.endsWith('.js')).length}`);
console.log(`JavaScript bundles that differ (expected when code changes): ${jsDiffer}`);
if (flaky.length) {
  console.log('known run-to-run prerender variation (normalised; also seen between two builds of the unchanged baseline):');
  flaky.forEach((f) => console.log(`  ${f}`));
}
if (renamed.length) {
  console.log('same file under another name (bundler kept one of two identical files):');
  renamed.forEach((x) => console.log(`  ${x}`));
}
if (adminAdditions.length) {
  console.log('expected CMS admin additions:');
  adminAdditions.forEach((x) => console.log(`  ${x}`));
}
if (problems.length) {
  console.log(`\n${problems.length} difference(s):`);
  problems.forEach((p) => console.log(`  ${p}`));
  process.exit(1);
}
console.log('\nNo differences: the public website is unchanged.');
