import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { ViteImageOptimizer } from 'vite-plugin-image-optimizer'
import { fileURLToPath, URL } from 'node:url'
import { VIDEOS_CACHE_NAME } from './src/lib/pwaCacheNames.js'
import { STUDIO_EMAIL, STUDIO_PHONE } from './src/lib/studioContact.js'
import { createReadStream, existsSync } from 'node:fs'
import { basename, extname, resolve } from 'node:path'
import sharp from 'sharp'
import { createHash } from 'node:crypto'

// LOCAL DEV ONLY — Neuropol X for the restored original services section
// (components/original-services). The font is licensed under a Typodermic
// *Desktop* EULA, which does not cover web embedding, so it is never copied
// into this repo or a build: this plugin only runs on the dev server
// (apply: 'serve') and streams the file read-only from the landing page
// folder if it exists. Production falls back to the original stack's next
// font (Cinzel, self-hosted).
const NEUROPOL_DEV_FONT = resolve('../../Wraptors landing page/src/assets/fonts/NeuropolX-Regular.otf')
const devOnlyNeuropolFont = {
  name: 'dev-only-neuropol-font',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/__dev-fonts/NeuropolX-Regular.otf', (req, res, next) => {
      if (!existsSync(NEUROPOL_DEV_FONT)) return next()
      res.setHeader('Content-Type', 'font/otf')
      createReadStream(NEUROPOL_DEV_FONT).pipe(res)
    })
  },
  transformIndexHtml() {
    if (!existsSync(NEUROPOL_DEV_FONT)) return []
    return [{
      tag: 'style',
      injectTo: 'head',
      children: "@font-face{font-family:'Neuropol X';src:url('/__dev-fonts/NeuropolX-Regular.otf') format('opentype');font-weight:400;font-style:normal;font-display:swap}",
    }]
  },
}

// workbox-core (a transitive dep of workbox-range-requests) assumes a
// browser/service-worker global `self` exists — true once this plugin runs
// inside the generated service worker, but not while Node evaluates this
// config file. `vite build`'s config loader tolerates the import fine, but
// `vite dev`'s crashes with "self is not defined" without this polyfill.
if (typeof globalThis.self === 'undefined') {
  globalThis.self = globalThis
}
const { RangeRequestsPlugin } = await import('workbox-range-requests')

// Broadcasts every stage of a video fetch handled by the service worker to
// all open tabs via postMessage, so it's visible from the page itself (not
// just the SW's own DevTools console context, which is easy to miss).
// Each callback body is self-contained (no references to outer closures)
// because workbox-build's generateSW serializes these functions by taking
// their source text verbatim and inlining it into the generated sw.js —
// anything defined outside the function body would be undefined at runtime.
const videoFetchDiagnosticsPlugin = {
  cacheKeyWillBeUsed: async ({ request }) => {
    self.clients.matchAll({ includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        client.postMessage({
          source: 'wraptors-sw',
          type: 'video-fetch-intercepted',
          url: request.url,
          range: request.headers.get('range') || null,
        });
      }
    });
    return request;
  },
  cachedResponseWillBeUsed: async ({ request, cachedResponse }) => {
    const hit = !!cachedResponse;
    console.log(hit ? '[SW] offline cache hit for video' : '[SW] offline cache miss for video');
    self.clients.matchAll({ includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        client.postMessage({
          source: 'wraptors-sw',
          type: 'video-cache-lookup',
          url: request.url,
          hit,
        });
      }
    });
    return cachedResponse;
  },
  handlerDidRespond: async ({ request, response }) => {
    if (response) {
      self.clients.matchAll({ includeUncontrolled: true }).then((clients) => {
        for (const client of clients) {
          client.postMessage({
            source: 'wraptors-sw',
            type: 'video-response',
            url: request.url,
            status: response.status,
            contentRange: response.headers.get('content-range') || null,
            contentLength: response.headers.get('content-length') || null,
            acceptRanges: response.headers.get('accept-ranges') || null,
            contentType: response.headers.get('content-type') || null,
          });
        }
      });
    }
    return response;
  },
}

// Netlify sets CONTEXT to 'production' only for the actual production
// branch deploy — 'deploy-preview', 'branch-deploy', and (crucially) an
// unset CONTEXT such as a local build all fall through to the noindex
// branch below. That direction is deliberate: if this check is ever
// skipped or misconfigured, the safe failure is "a real deploy accidentally
// stays out of the index" (annoying, fixable) rather than "a preview
// accidentally gets indexed" (much harder to undo). This is injected into
// the same index.html that scripts/prerender.mjs snapshots per route, so
// it reaches every prerendered page, not just the SPA shell.
// Responsive photos without another dependency (sharp is already used by
// the image optimizer). `import x from './photo.jpg?srcset'` gives a srcset
// string of WebP copies at 480/720/960/1280px plus the full width (never
// upscaled), so each browser downloads the smallest copy that is still
// sharp at its size and pixel density. In dev it's just the original file.
const SRCSET_WIDTHS = [480, 720, 960, 1280]
let isBuild = false
// Also used by the CMS admin build (vite.admin.config.js) so its preview can
// render the real page components, which import photos with ?srcset.
export const responsiveSrcset = {
  name: 'responsive-srcset',
  enforce: 'pre',
  configResolved(config) {
    isBuild = config.command === 'build'
  },
  async load(id) {
    const [file, query] = id.split('?')
    if (!/\.(jpe?g|png|webp)$/i.test(file)) return null
    // `?responsive` gives { src, srcset }: the original file (bundled and
    // optimised as before) as the fallback src, plus the same WebP srcset.
    if (query === 'responsive') {
      const srcsetExpr = isBuild ? `srcset from ${JSON.stringify(`${file}?srcset`)}` : null
      return isBuild
        ? `import src from ${JSON.stringify(file)}; import ${srcsetExpr}; export default { src, srcset };`
        : `import src from ${JSON.stringify(file)}; export default { src, srcset: undefined };`
    }
    if (query !== 'srcset') return null
    if (!isBuild) {
      return `import src from ${JSON.stringify(file)}; export default src;`
    }
    const meta = await sharp(file).metadata()
    const width = meta.orientation >= 5 ? meta.height : meta.width // EXIF-rotated
    const widths = [...SRCSET_WIDTHS.filter((w) => w < width), width]
    const stem = basename(file, extname(file))
    const parts = await Promise.all(widths.map(async (w) => {
      const source = await sharp(file).rotate().resize({ width: w }).webp({ quality: 80 }).toBuffer()
      // Fixed, content-hashed name + root-relative URL: the prerender bakes
      // these into static HTML, so they must not depend on the build host.
      const hash = createHash('sha256').update(source).digest('hex').slice(0, 8)
      const fileName = `assets/${stem}.srcset-${w}-${hash}.webp`
      this.emitFile({ type: 'asset', fileName, source })
      return `/${encodeURI(fileName)} ${w}w`
    }))
    return `export default ${JSON.stringify(parts.join(', '))};`
  },
}

// index.html's static structured data takes the phone number and email from
// the same shared file as the rest of the site (src/lib/studioContact.js).
const studioContactHtml = {
  name: 'studio-contact-html',
  transformIndexHtml: (html) => html.replaceAll('%STUDIO_PHONE%', STUDIO_PHONE).replaceAll('%STUDIO_EMAIL%', STUDIO_EMAIL),
}

// SITE_NOINDEX=1 marks a production-context build that must stay out of
// search and analytics (the separate CMS staging site): it gets the same
// noindex meta and no GA4, exactly like a deploy preview. Unset (the live
// site), nothing changes.
const IS_PRODUCTION_CONTEXT = process.env.CONTEXT === 'production' && process.env.SITE_NOINDEX !== '1'

// Google Analytics 4 — the official Google tag (gtag.js), added to the shared
// template so every prerendered page has it exactly once. Production builds
// only (deploy previews and local builds never get it), and it only reports on
// wraptorsdubai.com itself, so drafts or local copies of a production build
// never send data. Page views on in-app navigation come from GA4's enhanced
// measurement ("page changes based on browser history events", on by default
// for the web stream), so no manual page_view is sent here — that would
// count each page twice. The build-time prerender blocks Google's requests
// (scripts/prerender.mjs), so building the site never records visits.
//
// gtag.js itself (~545 KB of script) is loaded only after the page has loaded
// and the browser is idle — or at the visitor's first interaction, if sooner —
// so it never competes with the site's own start-up. Everything it needs is
// queued in dataLayer meanwhile and sent when it arrives:
//  - the landing page view, queued straight away with the landing page's own
//    URL and title (config's automatic page view is off, so it's sent once);
//  - any in-app navigation made before gtag.js has started, queued with that
//    page's URL and title (read once the app has set it). From the moment
//    gtag.js is running, enhanced measurement counts navigations itself and
//    this stops, so nothing is counted twice.
// The snippet sits at the end of <head> so the page title is already set.
const GA_MEASUREMENT_ID = 'G-D4KZJ0KB59'
const googleAnalyticsPlugin = {
  name: 'google-analytics',
  transformIndexHtml(html) {
    if (!IS_PRODUCTION_CONTEXT) return html
    const tag = `
    <!-- Google tag (gtag.js), loaded after the page is interactive -->
    <script>
      window.dataLayer = window.dataLayer || [];
      function gtag(){dataLayer.push(arguments);}
      gtag('js', new Date());
      if (/(^|\\.)wraptorsdubai\\.com$/.test(location.hostname)) {
        gtag('config', '${GA_MEASUREMENT_ID}', { send_page_view: false });
        gtag('event', 'page_view', { page_location: location.href, page_title: document.title });
        (function () {
          // In-app navigations before gtag.js has started (it replaces dataLayer.push once running).
          var last = location.href;
          function gtagRunning() { return window.dataLayer.push !== Array.prototype.push; }
          function onNavigate() {
            var url = location.href;
            if (url === last || gtagRunning()) return;
            last = url;
            var sent = false, observer = null;
            function send() {
              if (sent) return;
              sent = true;
              if (observer) observer.disconnect();
              gtag('event', 'page_view', { page_location: url, page_title: document.title });
            }
            var title = document.querySelector('title');
            if (title && window.MutationObserver) {
              observer = new MutationObserver(send);
              observer.observe(title, { childList: true, characterData: true, subtree: true });
            }
            setTimeout(send, 1500);
          }
          var pushState = history.pushState;
          history.pushState = function () { var r = pushState.apply(this, arguments); onNavigate(); return r; };
          addEventListener('popstate', onNavigate);
        })();
        (function () {
          var loaded = false;
          var events = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
          function load() {
            if (loaded) return;
            loaded = true;
            events.forEach(function (e) { removeEventListener(e, load, true); });
            var s = document.createElement('script');
            s.async = true;
            s.src = 'https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}';
            document.head.appendChild(s);
          }
          function whenIdle() {
            if ('requestIdleCallback' in window) requestIdleCallback(load, { timeout: 2000 });
            else setTimeout(load, 1000);
          }
          events.forEach(function (e) { addEventListener(e, load, { capture: true, passive: true }); });
          if (document.readyState === 'complete') whenIdle();
          else addEventListener('load', whenIdle, { once: true });
        })();
      }
    </script>`
    return html.replace('</head>', `${tag}\n  </head>`)
  },
}

const robotsMetaPlugin = {
  name: 'inject-preview-robots-meta',
  transformIndexHtml(html) {
    if (IS_PRODUCTION_CONTEXT) return html
    return html.replace(
      '<meta charset="UTF-8" />',
      '<meta charset="UTF-8" />\n    <meta name="robots" content="noindex, nofollow" />'
    )
  },
}

export default defineConfig({
  plugins: [
    responsiveSrcset,
    studioContactHtml,
    react(),
    robotsMetaPlugin,
    googleAnalyticsPlugin,
    devOnlyNeuropolFont,
    // Build-time only — re-encodes every bundled raster asset at a lossy-
    // but-visually-transparent quality instead of the ~100% source photos
    // came in at. Same dimensions/crop/design, meaningfully smaller files.
    ViteImageOptimizer({
      // SVGs excluded: svgo isn't installed, and the site's SVGs (brand
      // logos, icons) are already small — raster photos are the real
      // payload here.
      // The PPF WhatsApp landing page's photos (public/ppf-dubai-whatsapp/,
      // docs/PPF-LANDING-PAGES.md) are already encoded by its own build;
      // re-encoding them would only lose quality. `test` sees the path,
      // `exclude` only the file name, so that folder is skipped here.
      test: /^(?!(?:.*[\\/])?ppf-dubai-whatsapp[\\/]).*\.(jpe?g|png|webp)$/i,
      // srcset copies are already encoded once by responsiveSrcset above.
      exclude: /\.srcset-\d+-/,
      jpg: { quality: 78, mozjpeg: true },
      jpeg: { quality: 78, mozjpeg: true },
      png: { quality: 78 },
      webp: { lossless: false, quality: 78 },
    }),
    VitePWA({
      registerType: 'autoUpdate',
      // Deferred so registering the service worker never blocks first paint.
      injectRegister: 'script-defer',
      includeAssets: [
        'favicon.ico',
        'favicon-32x32.png',
        'apple-touch-icon-180x180.png',
      ],
      manifest: {
        name: "WRAPTORS — Dubai's Destination for Premium Wraps & Styling",
        short_name: 'Wraptors',
        description: "Dubai's destination for premium wraps, tint, and automotive styling.",
        theme_color: '#0a0a0a',
        background_color: '#0a0a0a',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // A new service worker takes over as soon as it is installed, so a
        // returning visitor gets each deploy on their next page load. The
        // plugin's 'autoUpdate' only sets these itself when injectRegister is
        // 'auto'; with 'script-defer' a new worker would wait until every tab
        // of the site was closed (the old one kept serving the old app shell,
        // and /admin/ showed the public 404 page).
        skipWaiting: true,
        clientsClaim: true,
        // App shell only: JS/CSS/HTML + local font files. Images are cached at
        // runtime (below) instead of precached, since the media library is
        // large and shouldn't block the initial SW install.
        // .ttf/.otf are only fallbacks behind the .woff2 fonts now — every
        // browser with service-worker support uses the .woff2.
        globPatterns: ['**/*.{js,css,html,ico,woff,woff2}'],
        navigateFallback: '/index.html',
        // Real files opened directly (sitemap.xml, robots.txt, any other
        // /name.ext) must come from the network, not the app shell —
        // otherwise a returning visitor sees the React 404 page for them.
        // The CMS admin (/admin, its own build) always comes from the network,
        // never from this public app shell.
        // The PPF WhatsApp landing page (built separately: docs/PPF-LANDING-PAGES.md)
        // always comes from the network too...
        navigateFallbackDenylist: [/\/[^/?#]+\.[a-z0-9]+$/i, /^\/admin(\/|$)/, /^\/ppf-dubai-whatsapp(\/|$)/],
        // ...and isn't precached, so visitors of the main site don't download it.
        globIgnores: ['**/node_modules/**/*', 'ppf-dubai-whatsapp/**'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.destination === 'image',
            handler: 'CacheFirst',
            options: {
              cacheName: 'images-cache',
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: ({ request }) => request.destination === 'font',
            handler: 'CacheFirst',
            options: {
              cacheName: 'fonts-cache',
              expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Cinematic hero/masterpiece videos. NetworkFirst (not
            // CacheFirst): a video already in Cache Storage must never
            // silently shadow the network online — CacheFirst meant that
            // once *any* entry existed under this URL, every future load
            // (even with a perfectly good connection) got served from that
            // cache entry forever, with no way to notice or recover from a
            // stale/bad one short of manually clearing storage. NetworkFirst
            // always prefers a live network response when one is available
            // (matching normal online playback exactly) and only falls back
            // to the cached copy when the network genuinely fails — which is
            // the actual offline case this is meant to cover. The 5s
            // network timeout is generous enough not to fight a slow-but-
            // working connection while still failing over promptly offline.
            // RangeRequestsPlugin lets the cached fallback still slice the
            // single cached full response to satisfy <video>'s Range: byte
            // requests (needed for seeking/scrubbing). The cache only gets
            // populated by an explicit, full (non-range) fetch — see
            // OfflinePresentationMode.jsx — since a 206 response can never
            // be cached directly (CacheableResponsePlugin only allows 0/200).
            urlPattern: ({ request }) => request.destination === 'video',
            handler: 'NetworkFirst',
            options: {
              cacheName: VIDEOS_CACHE_NAME,
              networkTimeoutSeconds: 5,
              matchOptions: { ignoreVary: true },
              expiration: {
                maxEntries: 6,
                maxAgeSeconds: 60 * 60 * 24 * 30,
                purgeOnQuotaError: true,
              },
              cacheableResponse: { statuses: [0, 200] },
              // No shorthand exists for range-request support, so these are
              // passed as real plugin objects; workbox-build serializes them
              // into the generated sw.js. Diagnostics plugin runs first so
              // it reports on the original full cached entry before
              // RangeRequestsPlugin slices it into a 206.
              plugins: [videoFetchDiagnosticsPlugin, new RangeRequestsPlugin()],
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  resolve: {
    alias: {
      // Stub Framer-only APIs so TacticalGlobe.tsx compiles in plain Vite/React
      'framer': fileURLToPath(new URL('./src/lib/framer-shim.js', import.meta.url)),
    },
  },
})
