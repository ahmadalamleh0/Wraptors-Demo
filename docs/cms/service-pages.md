# Service pages in the CMS

Every service page at `/services/<key>/` is one CMS record (content type
`service_page`): Wraps, Starlight, PPF, Tint, Ceramic, Custom Builds,
Detailing, Custom Interiors, Stripes & Decals, Caliper Painting, Wheel
Painting. (Chrome Delete and the four vehicle pages are focus pages, edited
under "Focus pages".)

## What was hardcoded before (audit, 2026-11-30)

| Page(s) | Before | Now |
|---|---|---|
| Ceramic, Custom Builds, Detailing, Interiors, Stripes, Calipers, Wheels | All copy in `src/App.jsx` (`SERVICE_PAGES`) | CMS; photos and layout in `src/components/servicePageConfig.js` |
| Wraps, Starlight, PPF, Tint | All copy inside the page components | CMS; photos, masks, icons and interactions stay in the components |
| Aftercare, FAQ, Related articles, Tint comparison headings | Fixed text in shared components | Editable per page (defaults unchanged) |
| FAQs, "in Dubai" section, SEO title/description | Already in the CMS, separate screens | Same records, now also edited on the service page screen |

Still in code on purpose: photos and their crops (changing a photo is a
design change), the PPF coverage masks and hotspots, the starlight
simulator, product cards in the aftercare section, quote-form steps, which
Learn category a page shows.

## The record

```
{ serviceName, hero: { eyebrow, headline, supportingLine, description?, imageAlt? },
  sections: [ { id, type, hidden?, ...fields } ] }
```

The page renders `sections` in order. The section types and each page's
built-in sections are defined once in `src/data/servicePageSections.js`,
used by the pages, the admin, the build validation and the tests; the
database holds the same rules (migration 8) and a test checks they match.

- **Built-in sections** (the page's designed sections): text editable,
  movable; an administrator can hide one. They can't be removed.
- **Added sections** (ids `c-…`): Text section (H2, paragraphs, H3
  sub-headings, bullet lists, images from the media library with alt text,
  internal or external links), Statement, Process steps. Anyone who edits
  the page can add, move and remove them.
- Lists tied to photos or icons (PPF zones, film layers, benefit cards,
  gallery captions, photo alt texts) keep their length.

## Safety

- Saving creates a draft revision; nothing reaches the website until it is
  published. Preview renders the real page component with the draft (page,
  FAQs and "in Dubai" section together).
- The editor checks the page before saving (empty headings, broken internal
  links, missing alt text, images that don't exist); the database refuses
  any invalid structure; the build validates everything again and refuses
  to build if anything is wrong, leaving the live site as it was.
- Service pages can't be archived, deleted or given another address.
- The build requires all 11 service pages (export floor `service_page: 11`).

## Proof the move changed nothing

The production build after the move was compared with the build before it
(`scripts/verify-build.mjs` plus a stricter check of markup and CSS): all 61
public pages have identical markup, headings, text, links, images, metadata
and structured data, and identical CSS rules. Only JavaScript chunking
differs.
