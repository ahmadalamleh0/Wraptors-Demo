import { useEffect } from 'react';

const DEFAULT_TITLE = 'Wraptors Dubai | Car Wrapping, PPF & Ceramic Coating Studio';
const DEFAULT_DESCRIPTION = 'Car wrapping, PPF, ceramic coating and window tint at the Wraptors Dubai studio in Al Quoz — colour changes, paint protection and custom builds.';

function upsertMeta(selector, attr, value, createAttrs) {
  let el = document.querySelector(selector);
  let created = false;
  if (!el) {
    el = document.createElement('meta');
    Object.entries(createAttrs).forEach(([k, v]) => el.setAttribute(k, v));
    document.head.appendChild(el);
    created = true;
  }
  const prev = el.getAttribute(attr);
  el.setAttribute(attr, value);
  return { el, prev, created };
}

// Sets document.title, <meta name="description">, the canonical <link>,
// and mirrors both into the Open Graph/Twitter tags (so a prerendered GEO
// or article page carries its own OG title/description/url rather than
// the homepage's) — all restored to the site defaults on unmount. This is
// a client-side SPA with no server rendering, so on a live (non-
// prerendered) visit these tags only ever reach a crawler that executes
// JavaScript; the build-time prerender step (scripts/prerender.mjs) is
// what makes the *static* HTML carry the right values too.
// Netlify serves each prerendered route from <route>/index.html and
// 301-redirects the slashless URL to the trailing-slash one, so canonical
// and og:url get the trailing slash — otherwise they point at a redirect.
function withTrailingSlash(url) {
  if (!url) return url;
  const [base, hash = ''] = url.split('#');
  const [path, query] = base.split('?');
  const last = path.split('/').pop();
  if (path.endsWith('/') || last.includes('.')) return url;
  return `${path}/${query !== undefined ? `?${query}` : ''}${hash ? `#${hash}` : ''}`;
}

// `og` (optional): { title, description } for the Open Graph / Twitter tags
// when they should differ from the page's own title and description (CMS
// fields). Without it, both mirror the title and description, as always.
export function useDocumentMeta(title, description, rawCanonicalUrl, imageUrl, og) {
  const canonicalUrl = withTrailingSlash(rawCanonicalUrl);
  const ogTitle = og?.title || title;
  const ogDescription = og?.description || description;
  useEffect(() => {
    const prevTitle = document.title;
    if (title) document.title = title;

    const metaEl = document.querySelector('meta[name="description"]');
    const prevDescription = metaEl?.getAttribute('content');
    if (description && metaEl) metaEl.setAttribute('content', description);

    let canonicalEl = null;
    let createdCanonical = false;
    let prevHref = null;
    if (canonicalUrl) {
      canonicalEl = document.querySelector('link[rel="canonical"]');
      if (!canonicalEl) {
        canonicalEl = document.createElement('link');
        canonicalEl.setAttribute('rel', 'canonical');
        document.head.appendChild(canonicalEl);
        createdCanonical = true;
      } else {
        prevHref = canonicalEl.getAttribute('href');
      }
      canonicalEl.setAttribute('href', canonicalUrl);
    }

    const ogRestores = [];
    if (ogTitle) {
      ogRestores.push(upsertMeta('meta[property="og:title"]', 'content', ogTitle, { property: 'og:title' }));
      ogRestores.push(upsertMeta('meta[name="twitter:title"]', 'content', ogTitle, { name: 'twitter:title' }));
    }
    if (ogDescription) {
      ogRestores.push(upsertMeta('meta[property="og:description"]', 'content', ogDescription, { property: 'og:description' }));
      ogRestores.push(upsertMeta('meta[name="twitter:description"]', 'content', ogDescription, { name: 'twitter:description' }));
    }
    if (canonicalUrl) {
      ogRestores.push(upsertMeta('meta[property="og:url"]', 'content', canonicalUrl, { property: 'og:url' }));
    }
    if (imageUrl) {
      ogRestores.push(upsertMeta('meta[property="og:image"]', 'content', imageUrl, { property: 'og:image' }));
      ogRestores.push(upsertMeta('meta[name="twitter:image"]', 'content', imageUrl, { name: 'twitter:image' }));
      ogRestores.push(upsertMeta('meta[name="twitter:card"]', 'content', 'summary_large_image', { name: 'twitter:card' }));
    }

    return () => {
      document.title = prevTitle || DEFAULT_TITLE;
      if (metaEl) metaEl.setAttribute('content', prevDescription || DEFAULT_DESCRIPTION);
      if (canonicalEl) {
        if (createdCanonical) canonicalEl.remove();
        else if (prevHref) canonicalEl.setAttribute('href', prevHref);
      }
      ogRestores.forEach(({ el, prev, created }) => {
        if (created) el.remove();
        else if (prev !== null) el.setAttribute('content', prev);
      });
    };
  }, [title, description, canonicalUrl, imageUrl, ogTitle, ogDescription]);
}

// Unpublished pages (waiting on photos or approval) stay out of the index
// even in a production build. Restores whatever robots tag was there.
export function useNoindex(active) {
  useEffect(() => {
    if (!active) return undefined;
    let el = document.querySelector('meta[name="robots"]');
    const created = !el;
    const prev = el?.getAttribute('content');
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute('name', 'robots');
      document.head.appendChild(el);
    }
    el.setAttribute('content', 'noindex, follow');
    return () => {
      if (created) el.remove();
      else if (prev !== null) el.setAttribute('content', prev);
    };
  }, [active]);
}
