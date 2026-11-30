import { useMemo } from 'react';
import Navbar from './Navbar';
import Footer from './Footer';
import ServiceHero from './ServiceHero';
import { Lines, SharedSection } from './ServiceSections';
import { visibleSections } from '../lib/servicePageContent';
import { useDocumentMeta } from '../lib/useDocumentMeta';
import { useStructuredData } from '../lib/useStructuredData';
import { useReveal } from '../lib/useReveal';
import { SERVICE_DETAILS, serviceSchema } from '../data/serviceSeo';
import { SERVICE_PAGES } from '../data/servicePages';
import { PAGE_SEO } from '../data/pageSeo';
import { SITE_URL } from '../lib/siteConfig';
import styles from './ServicePage.module.css';

// Template for the service pages configured in ./servicePageConfig.js.
// Text and section order come from the CMS (src/data/servicePages.js);
// photos, layout flags and the Learn category come from the config.
export default function ServicePage({ path, heroHeadlineCompact, heroLowerContent, learnCategory, media = {} }) {
  // Paths are '/services/<id>' and that id matches the service keys used
  // in src/data/aftercareProducts.js, src/data/serviceFaqs.js and the CMS.
  const serviceId = path?.split('/').pop();
  const page = SERVICE_PAGES[serviceId];
  const title = page.serviceName;
  const seo = PAGE_SEO[`${path}/`];

  const metaDescription = seo?.description || `${title} from Wraptors Dubai — premium automotive customization at our Al Quoz studio.`;
  useDocumentMeta(
    seo?.title || `${title} in Dubai | Wraptors`,
    metaDescription,
    path ? `${SITE_URL}${path}` : undefined
  );

  // Service + BreadcrumbList for services without a SERVICE_DETAILS entry
  // (custom builds, detailing, interiors, stripes, calipers, wheels). The
  // five core services get theirs from <ServiceDetails> below, so this stays
  // null for them — never two Service entities on one page.
  const fallbackSchema = useMemo(() => {
    if (!path || SERVICE_DETAILS[serviceId]) return null;
    const pagePathWithSlash = path.endsWith('/') ? path : `${path}/`;
    return serviceSchema({
      name: title,
      description: metaDescription,
      url: `${SITE_URL}${pagePathWithSlash}`,
      siteUrl: SITE_URL,
      crumbs: [
        { label: 'Home', path: '/' },
        { label: title, path: pagePathWithSlash },
      ],
    });
  }, [path, serviceId, title, metaDescription]);
  useStructuredData(fallbackSchema);

  const { hero } = page;
  return (
    <>
      <Navbar alwaysVisible />
      <main>

        {/* ── Hero — shared ServiceHero, same family as every service page ── */}
        <ServiceHero
          eyebrow={hero.eyebrow}
          headline={hero.headline}
          compactHeadline={heroHeadlineCompact}
          lowerContent={heroLowerContent}
          supportingLine={hero.supportingLine}
          description={hero.description}
          media={media.hero ? <img src={media.hero} alt={hero.imageAlt ?? ''} loading="eager" fetchPriority="high" /> : null}
        />

        {visibleSections(page).map((s) => (
          <TemplateSection key={s.id} section={s} media={media[s.id]} title={title}
            serviceId={serviceId} learnCategory={learnCategory} />
        ))}

      </main>
      <Footer solid />
    </>
  );
}

function TemplateSection({ section: s, media, title, serviceId, learnCategory }) {
  switch (s.type) {
    case 'imageBanner':
      // ── Full-bleed image between intro and process ──
      return media ? (
        <div className={styles.introImageBlock}>
          <img src={media} alt={s.imageAlt ?? ''} className={styles.introImage} loading="lazy" />
          {s.text && (
            <div className={styles.introImageOverlay}>
              <span className={styles.introImageText}><Lines text={s.text} /></span>
            </div>
          )}
        </div>
      ) : null;
    case 'benefits':
      // ── Benefits grid — compact 2×2 grid ──
      return (
        <section className={styles.benefits}>
          <p className={styles.benefitsHeading}>{s.heading}</p>
          <div className={styles.benefitsGrid}>
            {s.items.map((b) => (
              <div key={b.num} className={styles.benefitItem}>
                <div className={styles.benefitHeader}>
                  <span className={styles.benefitNum}>{b.num}</span>
                  <span className={styles.benefitTitle}>{b.title}</span>
                </div>
                <p className={styles.benefitDesc}>{b.desc}</p>
              </div>
            ))}
          </div>
        </section>
      );
    case 'gallery':
      return media?.length === 3 ? <Gallery section={s} images={media} title={title} /> : null;
    case 'textBreak':
      // ── Centered text break — separates a mixed-car gallery above from a
      //    single-car featured project below ──
      return (
        <section className={styles.midSection}>
          <h2 className={styles.midSectionTitle}><Lines text={s.heading} /></h2>
          {s.text && <p className={styles.midSectionDesc}>{s.text}</p>}
        </section>
      );
    case 'featuredProject':
      return media?.main && media.details?.length > 0 ? <FeaturedProject section={s} media={media} /> : null;
    case 'imagePair':
      return media?.length === 2 ? <SplitBanner section={s} images={media} /> : null;
    default:
      return <SharedSection section={s} serviceId={serviceId} learnCategory={learnCategory} />;
  }
}

// ── 3-image editorial gallery — hero + two-up pair ──
function Gallery({ section: s, images, title }) {
  const [ref, visible] = useReveal(0.12);
  const alt = (i) => s.imageAlts?.[i] ?? '';
  return (
    <section ref={ref} className={`${styles.svcGallery} ${visible ? styles.svcGalleryVisible : ''}`}>
      {/* Photo 1 — full-width dominant */}
      <div className={`${styles.svcTile} ${styles.svcTile1}`}>
        <img src={images[0]} alt={alt(0)} className={styles.svcImg} loading="lazy" />
        <div className={styles.svcOverlay} aria-hidden="true" />
        <div className={styles.svcFooter}>
          {s.eyebrow && <span className={styles.svcFooterEyebrow}>{s.eyebrow}</span>}
          <span className={styles.svcFooterTitle}>{s.caption || title}</span>
        </div>
      </div>
      {/* Photos 2 + 3 — side by side */}
      <div className={`${styles.svcTile} ${styles.svcTile2}`}>
        <img src={images[1]} alt={alt(1)} className={styles.svcImg} loading="lazy" />
      </div>
      <div className={`${styles.svcTile} ${styles.svcTile3}`}>
        <img src={images[2]} alt={alt(2)} className={styles.svcImg} loading="lazy" />
      </div>
    </section>
  );
}

// ── Featured single-car project — one main image with a caption overlay,
//    then a grid of detail shots (paired, side by side on every breakpoint) ──
function FeaturedProject({ section: s, media }) {
  const [ref, visible] = useReveal(0.12);
  const alt = (i) => s.imageAlts?.[i] ?? '';
  return (
    <section ref={ref} className={`${styles.featuredProject} ${visible ? styles.featuredProjectVisible : ''}`}>
      <div className={styles.featuredMain}>
        <img src={media.main} alt={alt(0)} className={styles.featuredMainImg} loading="lazy" />
        <div className={styles.featuredOverlay} aria-hidden="true" />
        <div className={styles.featuredFooter}>
          <span className={styles.featuredEyebrow}>{s.label || 'Featured Project'}</span>
          <span className={styles.featuredTitle}>{s.title}</span>
        </div>
      </div>
      <div className={styles.featuredGrid}>
        {media.details.map((img, i) => (
          <div key={i} className={styles.featuredGridTile}>
            <img src={img} alt={alt(i + 1)} className={styles.featuredGridImg} loading="lazy" />
          </div>
        ))}
      </div>
    </section>
  );
}

// ── Two-image spread — same system as Built Different section in WrapsPage ──
function SplitBanner({ section: s, images }) {
  const [ref, visible] = useReveal(0.12);
  return (
    <section ref={ref} className={`${styles.splitBanner} ${visible ? styles.splitBannerVisible : ''}`}>
      <div className={styles.splitBannerTile}>
        <img src={images[0]} alt={s.imageAlts?.[0] ?? ''} className={styles.splitBannerImg} loading="lazy" />
      </div>
      <div className={styles.splitBannerTile}>
        <img src={images[1]} alt={s.imageAlts?.[1] ?? ''} className={styles.splitBannerImg} loading="lazy" />
      </div>
      {s.text && <span className={styles.splitBannerOverlayText}>{s.text}</span>}
    </section>
  );
}
