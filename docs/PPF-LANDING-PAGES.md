# PPF WhatsApp landing page (Google Ads)

`/ppf-dubai-whatsapp/` is a campaign page served from this site but built in a separate project. Don't edit its files here by hand: change it in its own project, rebuild, and copy the output over these files.

| URL | Page | Built in |
| --- | --- | --- |
| `/ppf-dubai-whatsapp/` | PPF page on the original Wraptors Dubai design. Every enquiry opens WhatsApp (+971 56 727 9727) with the chosen car (make, model, optional year) written into the message; no form, no lead endpoint | `ppf-dubai-whatsapp-premium` (Vite + React): `npm run build:ppf-whatsapp`, copy `dist-ppf-whatsapp/ppf-dubai-whatsapp/` to `public/ppf-dubai-whatsapp/` |

`/ppf-dubai/` (the three-step form page built in `wraptors-ppf-landing`) is **parked** (client, 2026-12-28): it isn't part of this integration. It was on this branch in 9be4883 and can be brought back from there, together with its `/api/lead` function and the lead environment variables it needs.

## Files

| Here | What it is |
| --- | --- |
| `public/ppf-dubai-whatsapp/` | The page and everything it uses (`noindex, follow`, canonical `https://wraptorsdubai.com/ppf-dubai-whatsapp/`) |
| `scripts/cms-postbuild.mjs` (`PPF_RULES`) | `/ppf-dubai-whatsapp/index.html` redirects to `/ppf-dubai-whatsapp/` |
| `vite.config.js` (`navigateFallbackDenylist`, `globIgnores`) | The service worker never answers the page with the app shell and doesn't precache it |
| `vite.config.js` (`ViteImageOptimizer` `test`) | Its photos are not re-encoded by this site's build |
| `public/_headers` | Long cache for `/ppf-dubai-whatsapp/assets/` (content-hashed names) |

Nothing in the main site's own pages, sitemap or CMS refers to it. No environment variables are needed.

## Tracking

- **GA4:** the main site's property, `G-D4KZJ0KB59`, so the page's traffic shows in the Wraptors Dubai Analytics. The page loads it itself, the same way this site's `vite.config.js` does (only on `wraptorsdubai.com`, one `page_view`, `gtag.js` fetched when the page is idle or on first interaction), and sends its events to it (`whatsapp_click`, `car_selected`, `model_selected`, `year_selected`, `offer_select`, `faq_open`, …). It never sends `generate_lead`: an opened WhatsApp chat isn't a confirmed lead. Like the main site, it asks for no consent.
- **GTM and Meta:** not connected yet. Build with `VITE_PPF_GTM_ID=GTM-…` in `ppf-dubai-whatsapp-premium` and replace the files here. In that container, **don't add a GA4 Google tag for this page** (GA4 is already on it; a second one counts every visit twice). Use GTM for Meta and Google Ads only.

Event list and GTM set-up: `docs/TRACKING.md` in `ppf-dubai-whatsapp-premium`.
