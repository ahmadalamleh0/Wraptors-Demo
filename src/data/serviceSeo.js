import { BUSINESS_ID } from '../lib/siteConfig.js';
// Content records below come from the CMS: src/data/generated/ is written by
// scripts/cms-export.mjs from the published content (see docs/cms).
import { FOCUS_PAGES } from './generated/focusPages.generated.js';
import { SERVICE_DETAILS } from './generated/serviceDetails.generated.js';
// ══ SERVICE SEO CONTENT — core-page detail sections + focus pages ══
//
// Two things live here:
//
// 1. SERVICE_DETAILS: the visible "in Dubai" detail section near the end of
//    each core service page (Wraps, PPF, Ceramic, Tint). Plain, useful copy
//    with real H2/H3 headings, so each page carries its search term in
//    readable text rather than in hidden or stuffed blocks.
//
// 2. FOCUS_PAGES: narrower pages rendered by FocusServicePage.jsx: the
//    Chrome Delete service page and four vehicle-specific pages.
//
//    `published: false` means the page builds and can be previewed at its
//    URL, but carries `noindex`, is left out of sitemap.xml and is not
//    linked from any other page. The model pages wait on real Dubai photos
//    from the client (see DUBAI-FINAL-CHECKLIST.md). To publish one: add
//    its photos (src/data/projectGalleries.js) and set `published: true`.
//    Links to it and its sitemap.xml entry (written by the build, see
//    scripts/prerender.mjs) then appear automatically. All four were published on 2026-11-03 with the
//    client's confirmed project photos.
//
// No prices, warranty terms, durability figures or customer projects are
// stated anywhere below. Brand and model names are used descriptively;
// each model page says Wraptors is independent of the manufacturer.

export { FOCUS_PAGES };

export const FOCUS_PAGE_PATH = (slug) => `/services/${slug}/`;

const UNPUBLISHED_PATHS = new Set(
  FOCUS_PAGES.filter((p) => !p.published).map((p) => FOCUS_PAGE_PATH(p.slug))
);

// Drops links to focus pages that aren't published yet, so no live page
// links to a page still waiting on photos or approval.
export function publishedLinks(links = []) {
  return links.filter((l) => !UNPUBLISHED_PATHS.has(l.to));
}

// ── Core service pages ──────────────────────────────────────────────────
export { SERVICE_DETAILS };

// Page-level Service schema points at the one Wraptors Dubai business entity
// (index.html's AutomotiveBusiness JSON-LD) by its @id, rather than repeating
// the business details on every page.
export const PROVIDER = { '@id': BUSINESS_ID };

export function serviceSchema({ name, description, url, siteUrl, crumbs }) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Service',
        name: `${name} in Dubai`,
        serviceType: name,
        description,
        url,
        provider: PROVIDER,
        areaServed: { '@type': 'City', name: 'Dubai' },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: crumbs.map((c, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: c.label,
          item: `${siteUrl}${c.path}`,
        })),
      },
    ],
  };
}
