import { useEffect, useRef, useState } from 'react';
import Navbar from './Navbar';
import Footer from './Footer';
import ServiceHero from './ServiceHero';
import { Lines, SharedSection } from './ServiceSections';
import { visibleSections } from '../lib/servicePageContent';
import styles from './WrapsPage.module.css';
import { useDocumentMeta } from '../lib/useDocumentMeta';
import { useReveal } from '../lib/useReveal';
import { SITE_URL } from '../lib/siteConfig';
import { SERVICE_PAGES } from '../data/servicePages';

// ── Hero media ──────────────────────────────────────────────────────────
import heroVideoSrc from '../../Wraptors Media/AQMO8KUY36WzJZuIMrrq-tMy8Xp0txB138Wh_HiArRceWtYAEVphuhXgnSVU7qGiEPtzYaEXtv1H6lKthvFzjA-GjN-vpr06TXXbT34.mp4';
import heroPoster from '../assets/wraps-hero-poster.jpg';

// Brand statement mark — official Wraptors Dubai coin emblem.

// ── Section photography — real Wraptors builds throughout, no stock.
// Selected Wraps gallery is placeholder-only for now (see below) until
// real wrap-specific builds are supplied. ────────────────────────────
import fullWrapImg from '../../Wraptors Media/Wrappin(2new).jpeg';

// McLaren (LBWK widebody, chrome-orange wrap) — one designed spread, not
// a random four-up. mcLaren1 is the dominant hero shot.
import mcLaren1 from '../../Wraptors Media/754224310_18413486968146462_6476508524846184428_n.jpg';
import mcLaren2 from '../../Wraptors Media/753231508_18413487001146462_554714453099635718_n.jpg';
import mcLaren3 from '../../753255071_18413487040146462_4588834704147054082_n.jpg';
import mcLaren4 from '../../Wraptors Media/753734160_18413487004146462_3239241587169613004_n.jpg';

// Mercedes-AMG G-Wagon, matte bronze wrap — simple two-image pair.
import gWagon1 from '../../Wraptors Media/805936464_18421616794146462_1594286468195409667_n (1).jpg';
import gWagon2 from '../../Wraptors Media/806035800_18421616770146462_851032074252558861_n.jpg';

// Commercial Wraps spread — real fleet/brand-vehicle installs, folded into
// the Wraps page instead of living on a separate Commercial Wraps page.
import cw1 from '../../Wraptors Media/commercial/WhatsApp Image 2026-09-20 at 12.56.19 PM.jpeg';
import cw2 from '../../Wraptors Media/commercial/commercial_wrapping(2).jpeg';
import cw3 from '../../Wraptors Media/commercial/Comercial_wrapping(new3).jpeg';
import cw4 from '../../Wraptors Media/commercial/WhatsApp Image 2026-09-20 at 12.56.20 PM.jpeg';
import cw5 from '../../Wraptors Media/commercial/695705239_18403186552146462_7052859159874241461_n.jpg';
import { PAGE_SEO } from '../data/pageSeo';

const PAGE_KEY = 'wraps';

export default function WrapsPage() {
  useDocumentMeta(
    PAGE_SEO['/services/wraps/'].title,
    PAGE_SEO['/services/wraps/'].description,
    `${SITE_URL}/services/wraps/`
  );
  const page = SERVICE_PAGES[PAGE_KEY];

  const videoRef = useRef(null);
  const [videoReady, setVideoReady] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;

    video.muted = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');

    const onPlaying = () => setVideoReady(true);
    video.addEventListener('playing', onPlaying);

    const tryPlay = () => {
      if (!video.paused) return;
      video.play().catch(() => {
        // Autoplay blocked — the poster underneath stays visible until a
        // first interaction unlocks it.
      });
    };
    tryPlay();

    const retryOnInteraction = () => tryPlay();
    document.addEventListener('touchstart', retryOnInteraction, { once: true, passive: true });
    document.addEventListener('click', retryOnInteraction, { once: true, passive: true });

    return () => {
      video.removeEventListener('playing', onPlaying);
      document.removeEventListener('touchstart', retryOnInteraction);
      document.removeEventListener('click', retryOnInteraction);
    };
  }, []);

  return (
    <>
      <Navbar alwaysVisible />
      <main>

        {/* ── Hero — shared ServiceHero, full-bleed video + glass CTA ── */}
        <ServiceHero
          eyebrow={page.hero.eyebrow}
          headline={page.hero.headline}
          supportingLine={page.hero.supportingLine}
          description={page.hero.description}
          media={
            <>
              <img src={heroPoster} alt="" loading="eager" fetchPriority="high" />
              <video
                ref={videoRef}
                src={heroVideoSrc}
                autoPlay
                muted
                loop
                playsInline
                preload="auto"
                poster={heroPoster}
                style={{ opacity: videoReady ? 1 : 0, transition: 'opacity 0.6s ease' }}
              />
            </>
          }
        />

        {/* Sections in the order set in the CMS (src/data/servicePages.js). */}
        {visibleSections(page).map((s) => {
          const Built = BUILT_IN[s.id];
          return Built
            ? <Built key={s.id} section={s} />
            : <SharedSection key={s.id} section={s} serviceId={PAGE_KEY} learnCategory="vehicle-wraps" />;
        })}

      </main>
      <Footer solid />
    </>
  );
}

const alt = (s, i) => s.imageAlts?.[i] ?? '';

// ── Full photo break — statement sits in the dark space above the roofline,
//    inside the image ──
function PhotoBreak({ section: s }) {
  return (
    <section className={styles.photoBreak}>
      <img src={fullWrapImg} alt={s.imageAlt ?? ''} className={styles.photoBreakImg} loading="lazy" />
      <div className={styles.photoBreakOverlay} aria-hidden="true" />
      {s.text && (
        <div className={styles.photoBreakTop}>
          <span className={styles.photoBreakTitle}><Lines text={s.text} /></span>
        </div>
      )}
    </section>
  );
}

// ── Brand statement — quiet credibility moment, logo as a supporting mark
//    beside the copy rather than a centred hero. ──
function BrandStatement({ section: s }) {
  const [ref, visible] = useReveal(0.2);
  return (
    <section ref={ref} className={`${styles.brandStatement} ${visible ? styles.brandStatementVisible : ''}`}>
      <div className={styles.brandInner}>
        <div className={styles.brandContent}>
          <p className={styles.brandHeadline}>
            <Lines text={s.heading} brClassName={styles.brandBreak} spaced />
          </p>
          {s.text && <p className={styles.brandDesc}>{s.text}</p>}
        </div>
      </div>
    </section>
  );
}

// ── McLaren spread — one designed editorial sequence, not four random cards.
//    Dominant hero + three supporting shots. ──
function McLarenGallery({ section: s }) {
  const [ref, visible] = useReveal(0.15);
  return (
    <section ref={ref} className={`${styles.mcGallery} ${visible ? styles.mcGalleryVisible : ''}`}>
      <div className={`${styles.mcTile} ${styles.mcTile1}`}>
        <img src={mcLaren1} alt={alt(s, 0)} className={styles.mcImg} loading="lazy" />
        <div className={styles.mcOverlay} aria-hidden="true" />
        <div className={styles.mcFooter}>
          {s.eyebrow && <span className={styles.mcFooterEyebrow}>{s.eyebrow}</span>}
          {s.caption && <span className={styles.mcFooterTitle}>{s.caption}</span>}
          {s.detail && <span className={styles.mcFooterDetail}>{s.detail}</span>}
        </div>
      </div>
      <div className={`${styles.mcTile} ${styles.mcTile2}`}>
        <img src={mcLaren2} alt={alt(s, 1)} className={styles.mcImg} loading="lazy" />
      </div>
      <div className={`${styles.mcTile} ${styles.mcTile3}`}>
        <img src={mcLaren3} alt={alt(s, 2)} className={styles.mcImg} loading="lazy" />
      </div>
      <div className={`${styles.mcTile} ${styles.mcTile4}`}>
        <img src={mcLaren4} alt={alt(s, 3)} className={styles.mcImg} loading="lazy" />
      </div>
    </section>
  );
}

// ── Commercial Wraps — a compact, gapless photo grid after the "Your Brand"
//    statement. ──
const COMMERCIAL = [cw1, cw2, cw3, cw4, cw5];
const CW_TILES = ['cwTile1', 'cwTile2', 'cwTile3', 'cwTile4', 'cwTile5'];
function CommercialGallery({ section: s }) {
  const [ref, visible] = useReveal(0.12);
  return (
    <section ref={ref} className={`${styles.cwGallery} ${visible ? styles.cwGalleryVisible : ''}`}>
      {COMMERCIAL.map((src, i) => (
        <div key={i} className={`${styles.cwTile} ${styles[CW_TILES[i]]}`}>
          <img src={src} alt={alt(s, i)} className={styles.cwImg} loading="lazy" />
        </div>
      ))}
    </section>
  );
}

// ── G-Wagon pair — matte bronze AMG build ──
function WagonSpread({ section: s }) {
  const [ref, visible] = useReveal(0.15);
  return (
    <section ref={ref} className={`${styles.wagonSpread} ${visible ? styles.wagonSpreadVisible : ''}`}>
      <div className={styles.wagonTile}>
        <img src={gWagon1} alt={alt(s, 0)} className={styles.wagonImg} loading="lazy" />
      </div>
      <div className={styles.wagonTile}>
        <img src={gWagon2} alt={alt(s, 1)} className={styles.wagonImg} loading="lazy" />
      </div>
      {s.text && <span className={styles.wagonOverlayText}>{s.text}</span>}
    </section>
  );
}

// Built-in sections of this page, by section id. Everything else (statements,
// process, text sections, shared parts) renders through SharedSection.
const BUILT_IN = {
  'photo-break': PhotoBreak,
  brand: BrandStatement,
  mclaren: McLarenGallery,
  commercial: CommercialGallery,
  'g-wagon': WagonSpread,
};
