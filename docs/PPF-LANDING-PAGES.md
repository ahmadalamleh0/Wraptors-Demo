# PPF landing pages (Google Ads)

Two campaign pages served from this site but built in separate projects. Don't edit their files here by hand: change them in their own project, rebuild, and copy the output over these files.

| URL | Page | Built in |
| --- | --- | --- |
| `/ppf-dubai/` | Quote form (three steps), posted to `/api/lead` | `wraptors-ppf-landing` (Astro): `npm run build:integration`, copy its `integration/` output |
| `/ppf-dubai-whatsapp/` | WhatsApp page on the original Wraptors Dubai design: WhatsApp buttons, and a three-step form that opens WhatsApp with the details written out | `ppf-dubai-whatsapp-premium` (Vite + React): `npm run build:ppf-whatsapp`, copy `dist-ppf-whatsapp/ppf-dubai-whatsapp/` to `public/ppf-dubai-whatsapp/` |

## Files

| Here | What it is |
| --- | --- |
| `public/ppf-dubai/index.html` | The quote page (`noindex, follow`, canonical to the folder address) |
| `public/ppf-assets/`, `public/ppf-media/` | Its script (content-hashed name), photos, fonts and icons |
| `public/ppf-dubai-whatsapp/` | The WhatsApp page and everything it uses (`noindex, follow`, canonical to the folder address) |
| `netlify/functions/ppf-lead.mjs` | The quote page's form endpoint, `POST /api/lead`. Generated, one file. The WhatsApp page doesn't use it |
| `scripts/cms-postbuild.mjs` (`PPF_RULES`) | `/ppf-…/index.html` redirects to `/ppf-…/` |
| `vite.config.js` (`navigateFallbackDenylist`, `globIgnores`) | The service worker never answers these pages with the app shell and doesn't precache them |
| `vite.config.js` (`ViteImageOptimizer` `test`) | Their photos are not re-encoded by this site's build |
| `public/_headers` | Cache rules for `/ppf-assets/`, `/ppf-media/` and `/ppf-dubai-whatsapp/assets/` |

Nothing in the main site's own pages, sitemap or CMS refers to them.

Twelve `public/ppf-media/portfolio/g-class-black-*` files (536 KB) were used only by the earlier Astro version of `/ppf-dubai-whatsapp/` and are no longer referenced. They are kept until their removal is approved.

## Environment variables (Netlify, Production)

Needed only by `/ppf-dubai/`'s form:

| Name | Value |
| --- | --- |
| `LEAD_ALLOWED_ORIGINS` | `https://wraptorsdubai.com` |
| `LEAD_WEBHOOK_URL` | The lead destination (https). Not decided yet |
| `LEAD_WEBHOOK_SECRET` | Shared secret, at least 24 characters, used to sign each lead |

Until `LEAD_WEBHOOK_URL` and `LEAD_WEBHOOK_SECRET` are set, `/ppf-dubai/`'s form answers "Online requests are not switched on yet… Please call or WhatsApp us" and no lead is sent or stored. `/ppf-dubai-whatsapp/` needs none of them: every enquiry there opens WhatsApp (+971 56 727 9727).

## Tracking

No tags load on these pages yet. Both push their events to `window.dataLayer` for a GTM container to pick up. The main site's own GA4 tag (`G-D4KZJ0KB59`, `vite.config.js`) is only added to the app's `index.html`, so it never runs on these pages: GA4 for them has to come from the GTM container, and must not also be added directly, or events count twice. Event list and GTM set-up: `docs/TRACKING.md` in `ppf-dubai-whatsapp-premium`.

- `/ppf-dubai/`: set `PUBLIC_GTM_ID` and `PUBLIC_TRACKING_HOST=wraptorsdubai.com` in the Astro project's `.env`, rebuild, replace the files here.
- `/ppf-dubai-whatsapp/`: build with `VITE_PPF_GTM_ID=GTM-…` in `ppf-dubai-whatsapp-premium`, replace the files here.

## Not connected yet

- **Privacy page** (`/ppf-privacy/`): its wording isn't approved, so it isn't built and no page links to it. Once approved, it is added by the Astro rebuild and copy; `PPF_RULES` already covers it.
- **`/ppf-dubai/` warranty length and reviews:** not approved, so they are left out of that page.
