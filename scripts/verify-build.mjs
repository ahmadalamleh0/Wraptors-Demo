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
for (const k of baseMap.keys()) if (!newMap.has(k)) problems.push(`missing in new build: ${k}`);
for (const k of newMap.keys()) if (!baseMap.has(k)) problems.push(`only in new build: ${k}`);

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
for (const [k, bf] of baseMap) {
  const nf = newMap.get(k);
  if (!nf) continue;
  if (k.endsWith('.js')) {
    if (readFileSync(join(baseDir, bf), 'utf8') !== readFileSync(join(newDir, nf), 'utf8')) jsDiffer++;
    continue;
  }
  if (k.endsWith('.html')) {
    let a = normText(readFileSync(join(baseDir, bf), 'utf8'));
    let b = normText(readFileSync(join(newDir, nf), 'utf8'));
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
  if (same) identicalOther++; else problems.push(`${k}: content differs`);
}

const htmlCount = [...baseMap.keys()].filter((k) => k.endsWith('.html')).length;
console.log(`files: baseline ${baseFiles.length}, new ${newFiles.length}`);
console.log(`HTML pages identical: ${identicalHtml}/${htmlCount}`);
console.log(`other files byte-identical: ${identicalOther}/${[...baseMap.keys()].filter((k) => !k.endsWith('.html') && !k.endsWith('.js')).length}`);
console.log(`JavaScript bundles that differ (expected when code changes): ${jsDiffer}`);
if (flaky.length) {
  console.log('known run-to-run prerender variation (normalised; also seen between two builds of the unchanged baseline):');
  flaky.forEach((f) => console.log(`  ${f}`));
}
if (problems.length) {
  console.log(`\n${problems.length} difference(s):`);
  problems.forEach((p) => console.log(`  ${p}`));
  process.exit(1);
}
console.log('\nNo differences: the public website is unchanged.');
