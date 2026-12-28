# PPF landing pages (Google Ads)

Two campaign pages served from this site but built in a separate project, `wraptors-ppf-landing` (Astro). Don't edit their files here by hand: change them in that project, run `npm run build:integration` there, and copy its `integration/` output over these files.

| URL | Page |
| --- | --- |
| `/ppf-dubai/` | Quote form (three steps), posted to `/api/lead` |
| `/ppf-dubai-whatsapp/` | Every enquiry button opens WhatsApp |

## Files

| Here | What it is |
| --- | --- |
| `public/ppf-dubai/index.html`, `public/ppf-dubai-whatsapp/index.html` | The two pages (`noindex, follow`, canonical to the folder address) |
| `public/ppf-assets/` | Their script (content-hashed name) |
| `public/ppf-media/` | Their photos, fonts and icons |
| `netlify/functions/ppf-lead.mjs` | The form endpoint, `POST /api/lead`. Generated, one file |
| `scripts/cms-postbuild.mjs` (`PPF_RULES`) | `/ppf-…/index.html` redirects to `/ppf-…/` |
| `vite.config.js` (`navigateFallbackDenylist`, `globIgnores`) | The service worker never answers these pages with the app shell and doesn't precache them |
| `public/_headers` | Cache rules for `/ppf-assets/` and `/ppf-media/` |

Nothing in the main site's own pages, sitemap or CMS refers to them.

## Environment variables (Netlify, Production)

| Name | Value |
| --- | --- |
| `LEAD_ALLOWED_ORIGINS` | `https://wraptorsdubai.com` |
| `LEAD_WEBHOOK_URL` | The lead destination (https). Not decided yet |
| `LEAD_WEBHOOK_SECRET` | Shared secret, at least 24 characters, used to sign each lead |

Until `LEAD_WEBHOOK_URL` and `LEAD_WEBHOOK_SECRET` are set, the form answers "Online requests are not switched on yet… Please call or WhatsApp us" and no lead is sent or stored. The WhatsApp buttons on both pages work without them.

## Not connected yet

- **Tracking:** no tag container is set, so no tags load on these pages. When the new Wraptors GTM container exists, set `PUBLIC_GTM_ID` and `PUBLIC_TRACKING_HOST=wraptorsdubai.com` in the Astro project's `.env`, rebuild and replace the files here.
- **Privacy page** (`/ppf-privacy/`): its wording isn't approved, so it isn't built and no page links to it. Once approved, it is added by the same rebuild and copy; `PPF_RULES` already covers it.
- **Warranty length and reviews:** not approved, so they are left out of the pages.
