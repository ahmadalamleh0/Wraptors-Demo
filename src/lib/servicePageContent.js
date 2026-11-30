import { lazyRoute } from './lazyRoute';
import { SERVICE_PAGES } from '../data/servicePages';

// Helpers for the CMS-driven service pages (content: src/data/servicePages.js,
// model: src/data/servicePageSections.js).

export const visibleSections = (page) => (page?.sections ?? []).filter((s) => !s.hidden);

// The "Text section" lives in its own chunk, loaded only when a service page
// uses one, so pages without added sections download exactly what they did.
export const ServiceContentSection = lazyRoute(() => import('../components/ServiceContentSection'));

// Called by the service page route loaders (src/routeTable.js), so a page with
// a text section renders it on the first frame together with the rest.
export function preloadServiceSections() {
  const used = Object.values(SERVICE_PAGES).some((p) => visibleSections(p).some((s) => s.type === 'content'));
  return used ? ServiceContentSection.preload() : Promise.resolve();
}
