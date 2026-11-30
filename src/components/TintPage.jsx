import Navbar from './Navbar';
import Footer from './Footer';
import ServiceHero from './ServiceHero';
import TintCompareSection from './TintCompareSection';
import { Lines, SharedSection } from './ServiceSections';
import { visibleSections } from '../lib/servicePageContent';
import styles from './TintPage.module.css';
import { useDocumentMeta } from '../lib/useDocumentMeta';
import { useReveal } from '../lib/useReveal';
import { SITE_URL } from '../lib/siteConfig';
import { SERVICE_PAGES } from '../data/servicePages';

import heroTint from '../../Wraptors Media/632236695_18389471176146462_2559334672996249216_n.jpg';

// Two-photo showcase, directly after the configurator — "Comfort Meets
// Presence." overlaid across the pair.
import showcase1 from '../../Wraptors Media/tinting/466529101_18332315149146462_3523417888664270468_n.jpg';
import showcase2 from '../../Wraptors Media/730833602_18409686271146462_9492757678333372_n.jpg';

// Matching-car pair (same Infiniti QX80, front + rear) after the quote
// section — no overlay text, side by side on every breakpoint.
import carPairFront from '../../Wraptors Media/636983396_18390307630146462_1142490732151252287_n.jpg';
import carPairRear  from '../../Wraptors Media/637197397_18390307717146462_680395002076213247_n.jpg';
import { PAGE_SEO } from '../data/pageSeo';

const PAGE_KEY = 'tint';

export default function TintPage() {
  useDocumentMeta(
    PAGE_SEO['/services/tint/'].title,
    PAGE_SEO['/services/tint/'].description,
    `${SITE_URL}/services/tint/`
  );
  const page = SERVICE_PAGES[PAGE_KEY];

  return (
    <>
      <Navbar alwaysVisible />

      {/* ── Hero — shared ServiceHero, same family as every service page ── */}
      <ServiceHero
        eyebrow={page.hero.eyebrow}
        headline={page.hero.headline}
        supportingLine={page.hero.supportingLine}
        description={page.hero.description}
        media={<img src={heroTint} alt={page.hero.imageAlt ?? ''} loading="eager" fetchPriority="high" draggable={false} />}
      />

      {/* Sections in the order set in the CMS (src/data/servicePages.js). */}
      {visibleSections(page).map((s) => {
        const Built = BUILT_IN[s.id];
        return Built
          ? <Built key={s.id} section={s} />
          : <SharedSection key={s.id} section={s} serviceId={PAGE_KEY} learnCategory="window-tint" />;
      })}

      <Footer solid />
    </>
  );
}

const alt = (s, i) => s.imageAlts?.[i] ?? '';

// ── Interactive VLT comparison ──
function Compare({ section: s }) {
  return <TintCompareSection eyebrow={s.eyebrow} heading={s.heading} text={s.text} note={s.note} />;
}

// ── What is ceramic tint? — educational, same centered system ──
function CeramicTint({ section: s }) {
  return (
    <section className={styles.introCentered}>
      <div className={styles.container}>
        <h2 className={styles.introTitle}><Lines text={s.heading} /></h2>
        {s.text && <p className={styles.introSub}>{s.text}</p>}
      </div>
    </section>
  );
}

// ── Two-photo showcase — "Comfort Meets Presence." ──
function Showcase({ section: s }) {
  const [ref, visible] = useReveal(0.15);
  return (
    <section ref={ref} className={`${styles.showcase} ${visible ? styles.showcaseVisible : ''}`}>
      <div className={styles.showcaseTile}>
        <img src={showcase1} alt={alt(s, 0)} className={styles.showcaseImg} loading="lazy" />
      </div>
      <div className={styles.showcaseTile}>
        <img src={showcase2} alt={alt(s, 1)} className={styles.showcaseImg} loading="lazy" />
      </div>
      {s.text && <span className={styles.showcaseOverlayText}>{s.text}</span>}
    </section>
  );
}

// ── Matching-car photo pair — no overlay, stands on its own ──
function CarPair({ section: s }) {
  const [ref, visible] = useReveal(0.15);
  return (
    <section ref={ref} className={`${styles.carPair} ${visible ? styles.carPairVisible : ''}`}>
      <div className={styles.carPairTile}>
        <img src={carPairFront} alt={alt(s, 0)} className={styles.carPairImg} loading="lazy" />
      </div>
      <div className={styles.carPairTile}>
        <img src={carPairRear} alt={alt(s, 1)} className={styles.carPairImg} loading="lazy" />
      </div>
    </section>
  );
}

// Built-in sections of this page, by section id. Everything else (statements,
// process, text sections, shared parts) renders through SharedSection.
const BUILT_IN = {
  compare: Compare,
  'ceramic-tint': CeramicTint,
  showcase: Showcase,
  'car-pair': CarPair,
};
