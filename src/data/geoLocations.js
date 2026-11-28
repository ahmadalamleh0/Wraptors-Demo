// Content records below come from the CMS: src/data/generated/ is written by
// scripts/cms-export.mjs from the published content (see docs/cms).
import { LOCATIONS } from './generated/locations.generated.js';
// ══ GEO SYSTEM — single source of truth ══
//
// 18 local landing pages, each with its own keyword targets, hero copy,
// local angle, differentiated service descriptions, FAQs and cross-links —
// not the same paragraph with the area name swapped. GeoPage.jsx renders
// entirely from this data; add/edit/remove a location here only. (Still a
// static site with no CMS/backend — an edit here needs a rebuild + deploy
// to go live, same as everything else. "No rebuilding pages" means no new
// page component to hand-author per location, not a live CMS.)
//
// Shared vs. per-location content, on purpose:
//   - TRUST_COPY and WHY_WRAPTORS_SHARED (3 of the 4 "why us" cards) are
//     brand philosophy, not local SEO content — it's fine for these to
//     repeat, the same way an "About us" footer repeats site-wide. Only
//     each location's trustHeading changes.
//   - Three of the seven FAQs per page (COMMON_FAQS) are genuinely
//     area-independent facts (pricing factors, wrap-vs-PPF, timeline) —
//     repeating a factual answer isn't thin content. The other four are
//     location-specific per page.
//   - Everything else (heroCopy, localAngle, service titles/descriptions,
//     4 area-specific FAQs, relatedAreas) is written per location around
//     that area's actual real-world profile (see each entry's comment).
//
// Field reference — see one full entry (Al Quoz) below for the shape.

export { SITE_URL } from '../lib/siteConfig.js';

export const SERVICE_CATALOG = {
  wraps:     { label: 'Vehicle Wraps',        path: '/services/wraps/' },
  ppf:       { label: 'Paint Protection Film', path: '/services/ppf/' },
  ceramic:   { label: 'Ceramic Coating',       path: '/services/ceramic/' },
  tint:      { label: 'Window Tint',           path: '/services/tint/' },
  starlight: { label: 'Starlight Headliner',   path: '/services/starlight/' },
  'chrome-delete': { label: 'Chrome Delete',     path: '/services/chrome-delete/' },
  'rolls-royce-starlight': { label: 'Rolls-Royce Starlight Headliner', path: '/services/rolls-royce-starlight-headliner/' },
  'porsche-ppf':   { label: 'Porsche PPF',       path: '/services/porsche-ppf/' },
  'urus-ppf':      { label: 'Lamborghini Urus PPF', path: '/services/lamborghini-urus-ppf/' },
  'g-class-wrap':  { label: 'G-Class Wrap',      path: '/services/g-class-wrap/' },
  commercial:{ label: 'Commercial Wrap',       path: '/services/wraps/' },
};

// Category label shown above each service card — constant across every
// page, same as the reference spec ("CAR WRAPPING", "PAINT PROTECTION
// FILM", etc.). Per-location differentiation lives in title/description.
export const SERVICE_CATEGORY_LABEL = {
  wraps:   'Car Wrapping',
  ppf:     'Paint Protection Film',
  ceramic: 'Ceramic Coating',
  tint:    'Window Tint',
  starlight: 'Starlight Headliner',
  commercial: 'Commercial Wraps',
};

// Brand-philosophy copy, not local content — reused across every page.
export const TRUST_COPY = [
  "If you're comparing wrap shops, look beyond colour samples. A premium wrap should follow the vehicle's body lines properly, maintain clean edges, protect the original finish underneath and look intentional from every angle.",
  "Wraptors approaches the vehicle as a complete build, whether you're choosing a subtle satin colour change, a full custom transformation or protection for a car you want to keep factory-clean.",
];

// First 3 "why choose Wraptors" cards — identical everywhere. The 4th card
// is per-location (see whyWraptorsLocal on each entry below).
export const WHY_WRAPTORS_SHARED = [
  {
    title: 'Global Wraptors Standard',
    description: 'The same Wraptors identity and approach carried into the Dubai operation.',
  },
  {
    title: 'Full Vehicle Transformations',
    description: 'Wrap, PPF, coating and tint can be planned as one complete build rather than separate jobs.',
  },
  {
    title: 'Built Around The Car',
    description: 'Colour, finish, protection and details are selected around the actual vehicle rather than forcing every customer into the same package.',
  },
];

// 3 of the 7 FAQs per page — genuinely area-independent facts, so reusing
// the same answer everywhere isn't thin content.
export const COMMON_FAQS = [
  {
    q: 'How much does a full car wrap cost in Dubai?',
    a: "Cost depends on the vehicle's size, the finish (gloss, satin, matte, colour-shift or a custom design) and how much surface is covered. We quote after a short consultation rather than giving a blanket number, since two identical-looking wraps can differ a lot in film and labour depending on the car.",
  },
  {
    q: "What's the difference between vinyl wrap and colour PPF?",
    a: 'Vinyl wrap is a coloured or patterned film designed primarily for finish changes, with paint protection as a side benefit. Colour PPF is a thicker, self-healing protective film in a colour tint — built primarily to protect, with the colour effect as the secondary benefit. Which one is right depends on whether your priority is the look or the protection.',
  },
  {
    q: 'How long does a full vehicle wrap take?',
    a: 'Most full vehicle wraps take 3–5 working days depending on the vehicle and finish. PPF and ceramic coating timelines vary by coverage — we confirm an exact schedule at consultation.',
  },
];

// Per-area onward links, shown as a short "before you book" row on each
// area page: two guides that fit the area's profile, plus specialist
// services (Chrome Delete, Starlight) where they suit the local market.
// Kept apart from LOCATIONS so the main entries stay readable.
export const AREA_LINKS = {
  'dubai':              { guides: ['ppf-vs-ceramic-coating', 'window-tint-laws-dubai'], services: ['chrome-delete'] },
  'al-quoz':            { guides: ['changing-car-colour-dubai', 'ppf-vs-ceramic-coating'], services: ['chrome-delete', 'starlight'] },
  'palm-jumeirah':      { guides: ['how-long-does-ppf-last-dubai', 'ceramic-coating-water-spots-dubai'], services: ['starlight', 'urus-ppf'] },
  'jumeirah':           { guides: ['window-tint-laws-dubai', 'window-tint-dubai-heat'], services: [] },
  'dubai-marina':       { guides: ['car-wrap-dubai-summer-heat', 'matte-satin-gloss-wrap-dubai'], services: ['chrome-delete'] },
  'jbr':                { guides: ['how-long-does-ppf-last-dubai', 'car-wrap-dubai-summer-heat'], services: [] },
  'downtown-dubai':     { guides: ['changing-car-colour-dubai', 'matte-satin-gloss-wrap-dubai'], services: ['chrome-delete', 'g-class-wrap'] },
  'business-bay':       { guides: ['is-ppf-worth-it-dubai', 'window-tint-laws-dubai'], services: [] },
  'difc':               { guides: ['clear-ppf-vs-colour-ppf', 'ceramic-tint-vs-regular-tint'], services: ['chrome-delete'] },
  'dubai-hills-estate': { guides: ['ppf-vs-ceramic-coating', 'how-long-does-window-tint-last-dubai'], services: [] },
  'emirates-hills':     { guides: ['what-ceramic-coating-protects-dubai', 'clear-ppf-vs-colour-ppf'], services: ['chrome-delete', 'rolls-royce-starlight'] },
  'arabian-ranches':    { guides: ['how-long-does-ppf-last-dubai', 'window-tint-dubai-heat'], services: [] },
  'jlt':                { guides: ['is-ppf-worth-it-dubai', 'ceramic-tint-vs-regular-tint'], services: [] },
  'motor-city':         { guides: ['vinyl-wrap-vs-colour-ppf', 'paint-correction-before-ceramic-coating'], services: ['chrome-delete', 'porsche-ppf'] },
  'al-barsha':          { guides: ['dealer-vs-detailer-ceramic-coating-dubai', 'window-tinting-dubai-guide'], services: [] },
  'jvc':                { guides: ['is-ppf-worth-it-dubai', 'how-long-does-window-tint-last-dubai'], services: [] },
  'meydan':             { guides: ['matte-satin-gloss-wrap-dubai', 'clear-ppf-vs-colour-ppf'], services: ['chrome-delete', 'starlight'] },
  'nad-al-sheba':       { guides: ['what-ceramic-coating-protects-dubai', 'ppf-vs-ceramic-coating'], services: ['starlight', 'rolls-royce-starlight'] },
};

export { LOCATIONS };

export function getLocationBySlug(slug) {
  return LOCATIONS.find((loc) => loc.slug === slug);
}

export function getFeaturedLocations() {
  return LOCATIONS
    .filter((loc) => loc.featuredOnHomepage)
    .sort((a, b) => (a.homepageDisplayOrder ?? 999) - (b.homepageDisplayOrder ?? 999));
}
