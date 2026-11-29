# How the CMS content reaches the website (Phase 3)

The public website never talks to the CMS. Every page is still prerendered
static HTML. The CMS only changes where the editable content comes from at
build time.

```
npm run build
  1. node scripts/cms-export.mjs     published CMS content -> src/data/generated/*.generated.js
  2. vite build                      unchanged
  3. node scripts/prerender.mjs      unchanged
  4. node scripts/cms-postbuild.mjs  dist/_redirects from the CMS redirects + internal link check
```

## What is CMS-managed

| Website data | Generated file | Imported through |
|---|---|---|
| 17 articles, 4 categories | `articles.generated.js` | `src/data/articles.js` |
| 18 locations | `locations.generated.js` | `src/data/geoLocations.js` |
| 5 focus service pages | `focusPages.generated.js` | `src/data/serviceSeo.js` |
| 5 service "in Dubai" sections | `serviceDetails.generated.js` | `src/data/serviceSeo.js` |
| 11 service FAQ lists | `serviceFaqs.generated.js` | `src/data/serviceFaqs.js` |
| SEO title + description of 15 fixed pages | `pageSeo.generated.js` | `src/data/pageSeo.js` |
| 15 legacy redirects (+ CMS redirects later) | `redirects.generated.js` | `scripts/cms-postbuild.mjs` |
| Uploaded images used by published content | `cmsImages.generated.js` + `media/` | `src/data/articleImages.js` |

Everything else (homepage SEO, shared location copy, service page body copy,
galleries, ...) stays in code, as approved.

The files in `src/data/generated/` are committed: they are the snapshot that
local and preview builds use. A build with CMS settings rewrites them from
the newest publication before Vite runs. Never edit them by hand.

## Where the content comes from

| Build | CMS settings | Result |
|---|---|---|
| Netlify production | set | newest publication; **fails** if the CMS can't be read, is empty, returns fewer records than the publication holds, or the content is invalid |
| Netlify production | missing | **fails** (`CMS_USE_SNAPSHOT` is ignored here) |
| Netlify deploy preview / branch | set or missing | newest publication if readable, otherwise the committed snapshot (with a warning) |
| Local, `CONTEXT=production` | missing | **fails**, unless `CMS_USE_SNAPSHOT=1` asks for the snapshot on purpose |
| Local dev | missing | committed snapshot (with a warning) |

`CMS_REQUIRE_LIVE=1` makes any build strict. A failed build never replaces
the live website on Netlify.

Validation (both sources) refuses to build when, for example, a required
field is empty, an article's category, related article or area doesn't exist,
an image key doesn't exist, a link points at a page that doesn't exist, a
redirect would chain or shadow a real page, one of the 15 page-SEO entries is
missing, or fewer than the minimum records are present (all 15 legacy
redirects must be there).

## Netlify settings (per site; not yet)

Build environment variables (scope: Builds + Functions), each site with its
**own** environment's values (staging site → staging project, production
site → production project; see `setup.md` and `publishing.md`):

- `CMS_SUPABASE_URL` = that environment's project URL
- `CMS_SUPABASE_ANON_KEY` = that environment's legacy anon key

No secret is needed: the export calls `cms_export_published`, which returns
only what the live site shows. Until these are set, **production builds of
this branch fail on purpose**. Don't deploy it before that environment's
database is seeded.

## Seeding the CMS (once per environment, after setup.md)

Staging and production are separate databases, each seeded from the same
original content:

```
node scripts/cms-seed.mjs --target staging          # dry run: validates and reports
node scripts/cms-seed.mjs --target staging --yes    # imports the current content as publication 1
```

Use `--target production` for production, right before go-live, from the
commit being deployed. Running it again imports nothing that is already
there; a record whose CMS content differs is reported and never overwritten.

## Checking a build against a baseline

```
node scripts/verify-build.mjs <baseline dist> <new dist>
```

Normalises content-hashed asset names, then requires the same files, every
non-JavaScript file byte-identical and every page identical; any difference
in title, description, canonical, robots, Open Graph, Twitter, JSON-LD,
headings, visible text, links, images or preloads is listed. Two things the
prerender captures differently between two builds of the same code (a
`workbox-range-requests` preload and the homepage hero video's inline opacity
at snapshot time) are normalised and reported.

## Database tests

`npm run test:cms-db` (no network): 43 checks, including seeding through the
real import path and the export rebuilding the data modules byte for byte.
