// SEO checks shared by the editor and the dashboard.
//
// Google truncates titles by pixel width (about 580px at 20px Arial) and
// descriptions at roughly 990px (14px Arial, two lines on desktop). These are
// the commonly used approximations; the counters are guidance, not rules.
export const TITLE_PX = 580;
export const DESC_PX = 990;
let canvas;
function textWidth(text, font) {
  if (typeof document === 'undefined') return text.length * 8;
  canvas ??= document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = font;
  return Math.round(ctx.measureText(text).width);
}
export const titleWidth = (t) => textWidth(t, '20px Arial');
export const descWidth = (t) => textWidth(t, '14px Arial');

export function truncate(text, maxPx, measure) {
  if (measure(text) <= maxPx) return text;
  let s = text;
  while (s.length && measure(`${s}…`) > maxPx) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

export function meterTone(len, min, max) {
  if (len === 0) return 'bad';
  if (len < min || len > max) return 'warn';
  return 'good';
}

// All warnings for one record. `others` = every record's SEO (for duplicates).
export function seoWarnings({ type, data, seo, others, selfId }) {
  if (!seo) return [];
  const w = [];
  const title = (data[seo.title] ?? '').trim();
  const desc = (data[seo.description] ?? '').trim();
  if (!title) w.push({ tone: 'bad', text: 'The SEO title is empty.' });
  else if (titleWidth(title) > TITLE_PX) w.push({ tone: 'warn', text: 'The SEO title is probably cut off in search results.' });
  if (!desc) w.push({ tone: 'bad', text: 'The meta description is empty.' });
  else if (desc.length < 70) w.push({ tone: 'warn', text: 'The meta description is short; 120 to 160 characters usually works best.' });
  else if (desc.length > 160) w.push({ tone: 'warn', text: 'The meta description is over 160 characters and may be shortened in search results.' });
  const dupT = others.filter((o) => o.id !== selfId && title && (o.seoTitle ?? '').trim().toLowerCase() === title.toLowerCase());
  const dupD = others.filter((o) => o.id !== selfId && desc && (o.metaDescription ?? '').trim().toLowerCase() === desc.toLowerCase());
  if (dupT.length) w.push({ tone: 'bad', text: `Same SEO title as: ${dupT.map((o) => o.title).join(', ')}.` });
  if (dupD.length) w.push({ tone: 'bad', text: `Same meta description as: ${dupD.map((o) => o.title).join(', ')}.` });
  if (seo.canonical && data[seo.canonical] && !/^https:\/\/wraptorsdubai\.com\/([A-Za-z0-9._~-]+\/)*$/.test(data[seo.canonical])) {
    w.push({ tone: 'bad', text: 'The canonical URL must be a wraptorsdubai.com page address ending in "/".' });
  }
  if (seo.noindex && data[seo.noindex]) w.push({ tone: 'warn', text: 'This page is set to noindex: search engines will drop it.' });
  if (type === 'article') {
    (data.sections ?? []).forEach((s, i) => {
      if (s.image && !s.imageDecorative && !(s.imageAlt ?? '').trim()) {
        w.push({ tone: 'warn', text: `Section ${i + 1} ("${s.heading}") has an image without alt text. Add a description, or mark it decorative.` });
      }
    });
  }
  return w;
}
