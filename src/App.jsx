import { Routes, Route, useLocation, useNavigationType } from 'react-router-dom';
import { Suspense, useEffect } from 'react';
import './App.css';

function ScrollToTop() {
  const { pathname } = useLocation();
  const navType = useNavigationType();
  useEffect(() => {
    // PUSH = user clicked a link forward → go to top
    // POP  = browser back/forward → let browser restore previous position
    if (navType !== 'POP') {
      window.scrollTo(0, 0);
    }
  }, [pathname, navType]);
  return null;
}

import OfflinePresentationMode from './components/OfflinePresentationMode';

// Home page sections
import Navbar from './components/Navbar';
import Hero from './components/Hero';
import HeroVideo from './components/HeroVideo';
import Statement from './components/Statement';
import ServicesIntro from './components/ServicesIntro';
import Services from './components/Services';
// Restored services section from the Dubai coming-soon landing page
// (see components/original-services). Switch HOME_SERVICES back to
// 'tiles' to return to the image-tile Services section above.
import OriginalServicesSection from './components/original-services/ServicesSection';
const HOME_SERVICES = 'original'; // 'original' | 'tiles'
import SignatureBuilds from './components/SignatureBuilds';
// Vehicle selector and quote form preserved but disabled for this deploy —
// see src/features/vehicle-selector/README.md and
// src/features/quote-form-draft/README.md to restore either one.
import VisitUs from './components/VisitUs';
import TrustedBrands from './components/TrustedBrands';
import GlobalLocations from './components/GlobalLocations';
import QuoteSection from './components/QuoteSection';
import ClientReviews from './components/ClientReviews';
import ServiceAreas from './components/ServiceAreas';
// Contact section temporarily taken off the live site — component
// untouched at src/components/ContactSection.jsx, restore by re-adding
// this import and <ContactSection /> below ClientReviews.
import Icons from './components/Icons';
import YoutubeReel from './components/YoutubeReel';
// Reviews ("Proof in every finish") and BookingCTA ("Ready when you are.
// Book your Wraptors visit.") temporarily taken off the home page —
// components untouched, restore by re-adding these imports and
// <Reviews /> <BookingCTA /> below <YoutubeReel />.
// Academy ("Learn the craft behind the transformation") temporarily taken
// off the live site — component untouched at src/components/Academy.jsx,
// restore by re-adding this import and <Academy /> below Reviews.
import Footer from './components/Footer';
import FloatingWhatsApp from './components/FloatingWhatsApp';
import MobileQuoteCta from './components/MobileQuoteCta';

// Every page other than the homepage is code-split (src/routeTable.js):
// service pages, GEO area pages (rendered from src/data/geoLocations.js),
// the Learn hub/articles (src/data/articles.js), About/Book/Franchise, 404.
import {
  ServicePage, StarlightPage, PPFPage, WrapsPage, TintPage, FocusServiceRoute,
  GeoPage, LearnHub, ArticlePage, AboutPage, BookingPage, FranchisePage,
  NotFoundPage, setRouteList,
} from './routeTable';
import { LOCATIONS } from './data/geoLocations';

// Media and layout of the service pages that share the ServicePage template;
// their text comes from the CMS (src/data/servicePages.js).
import { TEMPLATE_SERVICE_PAGES } from './components/servicePageConfig';

function HomePage() {
  return (
    <>
      <Navbar />
      <main>
        <Hero />
        <HeroVideo />
        <ServicesIntro />
        {HOME_SERVICES === 'original' ? (
          // id keeps the /#services links working; the wrapper has no styling.
          <div id="services"><OriginalServicesSection /></div>
        ) : (
          <Services />
        )}
        <Statement />
        <SignatureBuilds />
        {/* Where the studio is, who it serves (brands banner after it, as before), the wider network, then the quote form. */}
        <VisitUs />
        <ServiceAreas />
        <TrustedBrands />
        <GlobalLocations />
        <QuoteSection id="cta" />
        <ClientReviews />
        <Icons />
        <YoutubeReel />
      </main>
      <Footer />
    </>
  );
}

// One list drives both the <Routes> below and main.jsx's preload of the
// current page's chunk. Static /services/* paths outrank /services/:slug.
const ROUTE_LIST = [
  { path: '/', page: HomePage },
  { path: '/services/wraps', page: WrapsPage },
  { path: '/services/starlight', page: StarlightPage },
  { path: '/services/ppf', page: PPFPage },
  { path: '/services/tint', page: TintPage },
  ...TEMPLATE_SERVICE_PAGES.map((svc) => ({ path: svc.path, page: ServicePage, props: svc })),
  // Chrome Delete + vehicle pages (data in src/data/serviceSeo.js).
  { path: '/services/:slug', page: FocusServiceRoute },
  ...LOCATIONS.map((loc) => ({ path: `/areas/${loc.slug}`, page: GeoPage, props: { location: loc } })),
  { path: '/learn', page: LearnHub },
  { path: '/learn/category/:categorySlug', page: LearnHub },
  { path: '/learn/:articleSlug', page: ArticlePage },
  { path: '/about', page: AboutPage },
  { path: '/book', page: BookingPage },
  { path: '/franchise', page: FranchisePage },
  { path: '*', page: NotFoundPage },
];
setRouteList(ROUTE_LIST);

export default function App() {
  return (
    <>
    <ScrollToTop />
    <OfflinePresentationMode />
    {/* The opened page's chunk is preloaded before the first render
        (main.jsx) and navigations run in a transition, so this fallback
        never replaces a visible page. */}
    <Suspense fallback={null}>
      <Routes>
        {ROUTE_LIST.map(({ path, page: Page, props }) => (
          <Route key={path} path={path} element={<Page {...props} />} />
        ))}
      </Routes>
    </Suspense>
    {/* Mobile-only floating Get a Quote link, site-wide. */}
    <MobileQuoteCta />
    {/* Site-wide floating WhatsApp button (every route), opposite the
        mobile Get a Quote pill. */}
    <FloatingWhatsApp />
    </>
  );
}
