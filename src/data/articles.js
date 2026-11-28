// Content records below come from the CMS: src/data/generated/ is written by
// scripts/cms-export.mjs from the published content (see docs/cms).
import { CATEGORIES, ARTICLES } from './generated/articles.generated.js';
// ══ LEARN / INSIGHTS SYSTEM — single source of truth ══
//
// One reusable template (ArticlePage.jsx) renders every article from the
// data below. Add a new article by adding an entry to ARTICLES; add a new
// category by adding an entry to CATEGORIES — nothing else needs to
// change to support more categories later (Luxury & Exotic Cars, Vehicle
// Care, Colour & Design, Dubai Car Culture, Wrap Care & Maintenance, etc.).
//
// This is a first-pass content batch — structure, search intent and
// internal linking are the priority. No specific prices, warranty terms,
// legal percentages or durability numbers are stated anywhere below that
// weren't actually supplied, on purpose — those get filled in when the
// business confirms them, rather than invented here.
//
// Field reference — see one full entry below for the shape. tableOfContents
// is intentionally NOT a stored field — it's derived from `sections` in
// ArticlePage.jsx, so editing sections can never leave a stale TOC behind.

export { SITE_URL } from '../lib/siteConfig.js';

export { CATEGORIES };

export { ARTICLES };

export function getArticleBySlug(slug) {
  return ARTICLES.find((a) => a.slug === slug);
}

export function getArticlesByCategory(categorySlug) {
  return ARTICLES.filter((a) => a.category === categorySlug);
}

export function getFeaturedArticles(limit = 3) {
  return ARTICLES.filter((a) => a.featured).slice(0, limit);
}

export function getRelatedArticleObjects(article) {
  return (article.relatedArticles || []).map(getArticleBySlug).filter(Boolean);
}

export function getCategoryBySlug(categorySlug) {
  return CATEGORIES.find((c) => c.slug === categorySlug);
}
