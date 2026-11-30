// The draft preview: real public page components, draft data swapped in.
import { Suspense, useEffect, useState } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ArticlePage from '../../components/ArticlePage';
import LearnHub from '../../components/LearnHub';
import GeoPage from '../../components/GeoPage';
import FocusServiceRoute from '../../components/FocusServiceRoute';
import ServiceDetails from '../../components/ServiceDetails';
import ServiceFaqSection from '../../components/ServiceFaqSection';
import ServicePage from '../../components/ServicePage';
import WrapsPage from '../../components/WrapsPage';
import PPFPage from '../../components/PPFPage';
import TintPage from '../../components/TintPage';
import StarlightPage from '../../components/StarlightPage';
import { TEMPLATE_SERVICE_PAGES } from '../../components/servicePageConfig';
import { SERVICE_PAGES } from '../../data/servicePages';
import { ARTICLES, CATEGORIES } from '../../data/articles';
import { LOCATIONS } from '../../data/geoLocations';
import { FOCUS_PAGES, SERVICE_DETAILS } from '../../data/serviceSeo';
import { SERVICE_FAQS } from '../../data/serviceFaqs';

function replaceIn(list, keyField, key, data) {
  const i = list.findIndex((x) => x[keyField] === key);
  if (i >= 0) list.splice(i, 1, data); else list.push(data);
}

// Service pages: the page component that renders /services/<key>/ on the site.
const BESPOKE = { wraps: WrapsPage, ppf: PPFPage, tint: TintPage, starlight: StarlightPage };
function servicePageElement(key) {
  const Page = BESPOKE[key];
  if (Page) return <Page />;
  const config = TEMPLATE_SERVICE_PAGES.find((p) => p.path === `/services/${key}`);
  return config ? <ServicePage {...config} /> : null;
}

function NotFollowed() {
  return <p style={{ padding: '6rem 2rem', textAlign: 'center', color: '#999' }}>Links are not followed in the preview.</p>;
}

function render(type, key, data) {
  switch (type) {
    case 'article':
      replaceIn(ARTICLES, 'slug', key, data);
      return { path: `/learn/${data.slug}/`, routes: <Route path="/learn/:articleSlug/" element={<ArticlePage />} /> };
    case 'article_category':
      replaceIn(CATEGORIES, 'slug', key, data);
      return { path: `/learn/category/${data.slug}/`, routes: <Route path="/learn/category/:categorySlug/" element={<LearnHub />} /> };
    case 'location':
      replaceIn(LOCATIONS, 'slug', key, data);
      return { path: `/areas/${data.slug}/`, routes: <Route path={`/areas/${data.slug}/`} element={<GeoPage location={data} />} /> };
    case 'focus_page':
      replaceIn(FOCUS_PAGES, 'slug', key, data);
      return { path: `/services/${data.slug}/`, routes: <Route path="/services/:slug/" element={<FocusServiceRoute />} /> };
    case 'service_details':
      SERVICE_DETAILS[key] = data;
      return { path: '/', routes: <Route path="/" element={<main className="preview-section"><ServiceDetails service={key} /></main>} /> };
    case 'service_page': {
      // The page plus the FAQs and "in Dubai" section shown on it, as edited.
      SERVICE_PAGES[key] = data.page;
      if (data.details) SERVICE_DETAILS[key] = data.details;
      if (data.faqs) SERVICE_FAQS[key] = data.faqs;
      const path = `/services/${key}/`;
      return { path, routes: <Route path={path} element={servicePageElement(key)} /> };
    }
    case 'service_faqs':
      SERVICE_FAQS[key] = data;
      return { path: '/', routes: <Route path="/" element={<main className="preview-section"><ServiceFaqSection service={key} /></main>} /> };
    default:
      return null;
  }
}

export default function Preview() {
  const [draft, setDraft] = useState(null);
  useEffect(() => {
    const onMessage = (e) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      if (e.data?.source !== 'wraptors-cms') return;
      setDraft({ ...e.data, version: Date.now() });
    };
    window.addEventListener('message', onMessage);
    window.parent.postMessage({ source: 'wraptors-cms-preview', ready: true }, window.location.origin);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  if (!draft) return null;
  const view = render(draft.type, draft.key, draft.data);
  if (!view) return <NotFollowed />;
  return (
    <MemoryRouter key={draft.version} initialEntries={[view.path]}>
      {/* A text section loads its own small chunk the first time. */}
      <Suspense fallback={null}>
        <Routes>
          {view.routes}
          <Route path="*" element={<NotFollowed />} />
        </Routes>
      </Suspense>
    </MemoryRouter>
  );
}
