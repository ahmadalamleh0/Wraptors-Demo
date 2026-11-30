import { useState, useEffect, useRef } from 'react';
import Navbar from './Navbar';
import Footer from './Footer';
import ServiceHero from './ServiceHero';
import ServiceIntroSection from './ServiceIntroSection';
import { Lines, SharedSection } from './ServiceSections';
import { visibleSections } from '../lib/servicePageContent';
import styles from './PPFPage.module.css';
import { useDocumentMeta } from '../lib/useDocumentMeta';
import { SITE_URL } from '../lib/siteConfig';
import { STUDIO_EMAIL } from '../lib/studioContact';

import heroImg  from '../../WhatsApp Image 2026-06-15 at 10.04.28 AM.jpeg';
import ppfDescImg from '../../PPF(description).png';
import astonMartin4 from '../../Signture Section/Aston_Martin(4).jpeg';
import gallery1 from '../../PPF(1New).jpeg';
import gallery2 from '../../PPF(2New).jpeg';
import gallery3 from '../../PPF(3New).jpeg';


import ppfFullCar            from '../../PPF/full_car.jpeg';

import ppfHood               from '../../PPF/Hood.jpeg';
import ppfHoodMask           from '../../PPF/Hood_mask.png';
import ppfFrontBumper        from '../../PPF/front_bumper.jpeg';
import ppfFrontBumperMask    from '../../PPF/front_bumper_mask.png';
import ppfFenderMirror       from '../../PPF/fender& mirror.jpeg';
import ppfFenderMirrorMask   from '../../PPF/fender& mirror_mask.png';
import ppfBackFenderDoor     from '../../PPF/back_fender & door.jpeg';
import ppfBackFenderDoorMask from '../../PPF/back_fender & door_mask.png';
import ppfBackBumper         from '../../PPF/back_bumper.jpeg';
import ppfBackBumperMask     from '../../PPF/back_bumper_mask.png';

// Prepared mobile screenshots — used instead of the mask/overlay system on phones
import mobileHood           from '../../mobile assests/hood.png';
import mobileFrontBumper    from '../../mobile assests/front_bumber_new.png';
import mobileFendersMirrors from '../../mobile assests/ChatGPT Image Jun 15, 2026, 12_38_30 PM.png';
import mobileDoorsRear      from '../../mobile assests/ChatGPT Image Jun 15, 2026, 12_36_02 PM.png';
import mobileRearBumper     from '../../mobile assests/Rear.png';
import { PAGE_SEO } from '../data/pageSeo';
import { SERVICE_PAGES } from '../data/servicePages';

// ── Data ──────────────────────────────────────────────────────────────────────
// Media, masks, icons and callout positions stay here; every visible text
// (zone labels/titles/descriptions, layer names, card copy, captions) comes
// from the CMS (src/data/servicePages.js), matched by position.

// callout.from = where the line originates (on the highlighted zone), as % of image
// callout.to   = where the text label lives, as % of image (top-left corner of box)
const ZONES = [
  {
    id: 'full-car',
    photo: ppfFullCar,
    mask: null,
    overlay: null,
    callout: null,
  },
  {
    id: 'hood',
    photo: ppfHood,
    mask: ppfHoodMask,
    overlay: null,
    callout: { from: { x: 47, y: 38 }, to: { x: 63, y: 7 } },
  },
  {
    id: 'front-bumper',
    photo: ppfFrontBumper,
    mask: ppfFrontBumperMask,
    overlay: null,
    photoPosition: 'center 65%',
    callout: { from: { x: 50, y: 78 }, to: { x: 4, y: 7 } },
  },
  {
    id: 'fenders-mirrors',
    photo: ppfFenderMirror,
    mask: ppfFenderMirrorMask,
    overlay: null,
    photoPosition: 'center 35%',
    callout: { from: { x: 30, y: 30 }, to: { x: 4, y: 7 } },
  },
  {
    id: 'doors-rear-fender',
    photo: ppfBackFenderDoor,
    mask: ppfBackFenderDoorMask,
    overlay: null,
    callout: { from: { x: 55, y: 46 }, to: { x: 4, y: 7 } },
  },
  {
    id: 'rear-bumper',
    photo: ppfBackBumper,
    mask: ppfBackBumperMask,
    overlay: null,
    callout: { from: { x: 50, y: 60 }, to: { x: 63, y: 7 } },
  },
];

// Hotspot positions on the full_car overview image (% of container width/height)
const HOTSPOTS = [
  { id: 'hs-hood',         targetId: 'hood',              label: 'Hood',         x: 52, y: 38 },
  { id: 'hs-front-bumper', targetId: 'front-bumper',      label: 'Front Bumper', x: 37, y: 50 },
  { id: 'hs-fender',       targetId: 'fenders-mirrors',   label: 'Fender',       x: 26, y: 62 },
  { id: 'hs-mirror',       targetId: 'fenders-mirrors',   label: 'Mirror',       x: 57, y: 27 },
  { id: 'hs-rear',         targetId: 'doors-rear-fender', label: 'Rear Panel',   x: 82, y: 50 },
];

// Icons of the four "What the Film Does" cards, in card order.
const BENEFIT_ICONS = [
  (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M16 3L29 8V16C29 23 23 28.5 16 31C9 28.5 3 23 3 16V8L16 3Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M11 16C11 13.24 13.24 11 16 11C18.76 11 21 13.24 21 16" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M21 16L19 13.5M21 16L23.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  (
    <svg viewBox="0 0 32 28" fill="none" aria-hidden="true">
      <path d="M2 14C2 14 6.5 4 16 4C25.5 4 30 14 30 14C30 14 25.5 24 16 24C6.5 24 2 14 2 14Z" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="16" cy="14" r="4.5" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="16" cy="14" r="1.5" fill="currentColor" />
    </svg>
  ),
  (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M16 3L28 10V22L16 29L4 22V10L16 3Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M10 16L14.5 20.5L22 12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <circle cx="16" cy="16" r="13" stroke="currentColor" strokeWidth="1.4" />
      <path d="M16 8V16L21 20" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
];

// mobileFocus only applies on mobile, where the gallery crops to a fixed
// 4:3 frame — it keeps each photo's key detail in view under that crop.
// Desktop shows the photos at their natural aspect ratio, uncropped.
const GALLERY = [
  { img: gallery1, mobileFocus: 'center 22%' },
  { img: gallery2, mobileFocus: 'center 30%' },
  { img: gallery3, mobileFocus: 'center 42%' },
  { img: astonMartin4, mobileFocus: 'center 38%' },
];

// Layer ids pick each film's CSS treatment (styles.f_<id>), in layer order.
const LAYER_IDS = ['topcoat', 'tpu', 'adhesive', 'liner'];

// Maps each zone id to its prepared mobile screenshot
const MOBILE_IMAGES = {
  'full-car':          ppfFullCar,
  'hood':              mobileHood,
  'front-bumper':      mobileFrontBumper,
  'fenders-mirrors':   mobileFendersMirrors,
  'doors-rear-fender': mobileDoorsRear,
  'rear-bumper':       mobileRearBumper,
};

// ── Coverage Explorer ─────────────────────────────────────────────────────────

function CoverageExplorer({ section: s }) {
  const zones = ZONES.map((z, i) => ({ ...z, label: '', title: '', desc: '', ...s.zones?.[i] }));
  const [activeId, setActiveId] = useState('full-car');
  const activeZone = zones.find(z => z.id === activeId);

  const select = (id) => {
    if (id !== activeId) setActiveId(id);
  };

  return (
    <section className={styles.explorerSection}>
      <div className={styles.container}>

        <div className={styles.explorerHead}>
          <span className={styles.eyebrow}>{s.eyebrow}</span>
          <h2 className={styles.explorerTitle}>{s.heading}</h2>
        </div>

        <div className={styles.explorerLayout}>

          {/* ── Photo stage (left on desktop, top on mobile) ── */}
          <div className={styles.photoViewer}>
            <div className={styles.photoStage}>

              {/* All slots pre-rendered so images load in background */}
              {zones.map(zone => (
                <div
                  key={zone.id}
                  className={`${styles.photoSlot} ${activeId === zone.id ? styles.photoSlotOn : ''}`}
                >
                  <img
                    src={zone.photo}
                    className={styles.stagePhoto}
                    style={zone.photoPosition ? { objectPosition: zone.photoPosition } : undefined}
                    alt=""
                    draggable={false}
                  />

                  {/* Mask-based film highlight (only rendered for active zone) */}
                  {zone.mask && activeId === zone.id && (
                    <div
                      key={activeId}
                      className={styles.filmHighlight}
                      style={{
                        WebkitMaskImage: `url(${zone.mask})`,
                        maskImage: `url(${zone.mask})`,
                        WebkitMaskMode: 'luminance',
                        maskMode: 'luminance',
                        WebkitMaskSize: 'cover',
                        maskSize: 'cover',
                        WebkitMaskPosition: zone.photoPosition || 'center',
                        maskPosition: zone.photoPosition || 'center',
                      }}
                    >
                      <div className={styles.filmShimmer} />
                    </div>
                  )}

                </div>
              ))}

              {/* SVG callout line — draws from the highlighted zone to the label */}
              {activeZone.callout && (
                <svg
                  key={`svg-${activeId}`}
                  className={styles.calloutSvg}
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <circle
                    cx={activeZone.callout.from.x}
                    cy={activeZone.callout.from.y}
                    r="2.4"
                    className={styles.calloutRing}
                  />
                  <circle
                    cx={activeZone.callout.from.x}
                    cy={activeZone.callout.from.y}
                    r="0.9"
                    className={styles.calloutDot}
                  />
                  <line
                    x1={activeZone.callout.from.x}
                    y1={activeZone.callout.from.y}
                    x2={activeZone.callout.to.x}
                    y2={activeZone.callout.to.y}
                    className={styles.calloutLine}
                  />
                </svg>
              )}

              {/* Floating callout label (desktop) */}
              {activeZone.callout && (
                <div
                  key={`lbl-${activeId}`}
                  className={styles.calloutLabel}
                  style={{
                    left: `${activeZone.callout.to.x}%`,
                    top:  `${activeZone.callout.to.y}%`,
                  }}
                >
                  <span className={styles.calloutEye}>Protected Zone</span>
                  <h3 className={styles.calloutTitle}>{activeZone.title}</h3>
                  <p className={styles.calloutDesc}>{activeZone.desc}</p>
                </div>
              )}

              {/* Bottom text overlay */}
              <div
                key={`desc-${activeId}`}
                className={`${styles.photoDesc} ${activeZone.callout ? styles.photoDescMobile : ''}`}
              >
                <span className={styles.photoDescEye}>
                  {activeZone.callout ? 'Protected Zone' : 'Overview'}
                </span>
                <h3 className={styles.photoDescTitle}>{activeZone.title}</h3>
                <p className={styles.photoDescText}>{activeZone.desc}</p>
              </div>

              {/* Interactive hotspot dots — only on the full-car overview */}
              {activeId === 'full-car' && (
                <div className={styles.hotspotLayer} aria-label="Tap a zone to explore coverage">
                  {HOTSPOTS.map((spot, i) => (
                    <button
                      key={spot.id}
                      className={styles.hotspot}
                      style={{ left: `${spot.x}%`, top: `${spot.y}%`, animationDelay: `${i * 0.09}s` }}
                      onClick={() => select(spot.targetId)}
                      aria-label={`View ${spot.label} protection`}
                    >
                      <span className={styles.hotspotRing} style={{ animationDelay: `${i * 0.09}s` }} />
                      <span className={styles.hotspotDot} />
                      <span className={styles.hotspotLabel}>{spot.label}</span>
                    </button>
                  ))}
                </div>
              )}

            </div>

            {/* Mobile photo stage — prepared screenshots, instant-swap with fade */}
            <div className={styles.mobilePhotoStage}>
              {zones.map(zone => (
                <div
                  key={zone.id}
                  className={`${styles.photoSlot} ${activeId === zone.id ? styles.photoSlotOn : ''}`}
                >
                  <img
                    src={MOBILE_IMAGES[zone.id]}
                    className={styles.stagePhoto}
                    alt=""
                    draggable={false}
                  />
                </div>
              ))}
            </div>

          </div>

          {/* ── Controls panel (right on desktop, below on mobile) ── */}
          <div className={styles.ctrlPanel}>

            <div className={styles.ctrlHead}>
              <p className={styles.explorerSub}>{s.text}</p>
            </div>

            <div className={styles.zoneGrid}>
              {zones.map(zone => (
                <button
                  key={zone.id}
                  className={`${styles.zoneBtn} ${activeId === zone.id ? styles.zoneBtnOn : ''}`}
                  onClick={() => select(zone.id)}
                >
                  {zone.label}
                </button>
              ))}
            </div>

            <a
              href={`mailto:${STUDIO_EMAIL}?subject=PPF Quote – ${activeZone.title}&body=I'm interested in: ${activeZone.title}`}
              className={styles.explorerCta}
            >
              {s.ctaLabel}
              <span className={styles.explorerCtaArrow}>→</span>
            </a>

          </div>
        </div>
      </div>
    </section>
  );
}

// ── Layer Breakdown ───────────────────────────────────────────────────────────

function LayerBreakdown({ section: s }) {
  const sectionRef = useRef(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const ob = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) setVisible(true); },
      { threshold: 0.08 }
    );
    ob.observe(el);
    return () => ob.disconnect();
  }, []);

  const layers = LAYER_IDS.map((id, i) => ({ id, name: '', microns: '', details: [], ...s.layers?.[i] }));

  return (
    <section className={styles.layerSection} ref={sectionRef}>
      <div className={styles.layerBgGlow} aria-hidden="true" />
      <div className={styles.container}>

        <div className={styles.layerHeader}>
          <span className={styles.eyebrow}>{s.eyebrow}</span>
          <h2 className={styles.sectionTitle}>
            <Lines text={s.heading} />
          </h2>
          <p className={styles.sectionSub}>{s.text}</p>
        </div>

        <div className={styles.lGrid}>
          {layers.map((layer, i) => (
            <div
              key={layer.id}
              className={`${styles.lRow} ${visible ? styles.lRowOn : ''}`}
              style={{ transitionDelay: `${i * 0.14}s` }}
            >
              <div
                className={`${styles.lLabel} ${visible ? styles.lLabelOn : ''}`}
                style={{ transitionDelay: `${i * 0.14}s` }}
              >
                <span className={styles.lNum}>0{i + 1}</span>
                <h3 className={styles.lName}>{layer.name}</h3>
                <span className={styles.lMicrons}>{layer.microns}</span>
                <ul className={styles.lBullets}>
                  {layer.details.map((d, j) => <li key={j}>{d}</li>)}
                </ul>
              </div>

              <div
                className={`${styles.lPtr} ${visible ? styles.lPtrOn : ''}`}
                aria-hidden="true"
                style={{ transitionDelay: `${i * 0.14 + 0.18}s` }}
              >
                <span className={styles.lDot} />
                <span className={styles.lLine} />
              </div>

              <div className={styles.lPanelWrap}>
                <div className={`${styles.lFilm} ${styles[`f_${layer.id}`]}`}>
                  <span className={styles.lShine} />
                  <span className={styles.lTopRim} />
                  <span className={styles.lBtmRim} />
                </div>
              </div>
            </div>
          ))}
        </div>

      </div>
    </section>
  );
}

// ── PPF explanation image ─────────────────────────────────────────────────────
function Explainer({ section: s }) {
  return (
    <section className={styles.descImgSection}>
      <img src={ppfDescImg} alt={s.imageAlt ?? ''} className={styles.descImg} draggable={false} />
    </section>
  );
}

// ── What the film does ────────────────────────────────────────────────────────
function Benefits({ section: s }) {
  return (
    <section className={styles.benefitsSection}>
      <div className={styles.container}>
        <div className={styles.sectionHead}>
          <span className={styles.eyebrow}>{s.eyebrow}</span>
          <h2 className={styles.sectionTitle}>{s.heading}</h2>
        </div>
        <div className={styles.benefitsGrid}>
          {BENEFIT_ICONS.map((icon, i) => (
            <div key={i} className={styles.benefitCard}>
              <div className={styles.benefitIcon}>{icon}</div>
              <h3 className={styles.benefitTitle}>{s.items?.[i]?.title}</h3>
              <p className={styles.benefitDesc}>{s.items?.[i]?.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Colour PPF — the same premium intro block as "Your Paint", so it reads as
//    part of the page rather than a new section (anchor: #colour-ppf) ──
function ColourPpf({ section: s }) {
  return <ServiceIntroSection id="colour-ppf" kicker={s.kicker} statement={s.statement} description={s.description} options={s.options} />;
}

// ── PPF in the wild ───────────────────────────────────────────────────────────
function Gallery({ section: s }) {
  return (
    <section className={styles.gallerySection}>
      <div className={styles.container}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>{s.heading}</h2>
          {s.text && <p className={styles.sectionSub}>{s.text}</p>}
        </div>
        <div className={styles.galleryGrid}>
          {GALLERY.map(({ img, mobileFocus }, i) => (
            <figure key={i} className={styles.galleryCard}>
              <img
                src={img}
                alt={s.items?.[i]?.label ?? ''}
                className={styles.galleryImg}
                style={{ '--mobileFocus': mobileFocus }}
                draggable={false}
              />
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Final CTA ─────────────────────────────────────────────────────────────────
function FinalCta({ section: s }) {
  return (
    <section className={styles.ctaSection}>
      <div className={styles.container}>
        <span className={styles.eyebrow}>{s.eyebrow}</span>
        <h2 className={styles.ctaTitle}>{s.heading}</h2>
        <p className={styles.ctaSub}>{s.text}</p>
        <a
          href={`mailto:${STUDIO_EMAIL}?subject=PPF Coverage Request`}
          className={styles.ctaBtn}
        >
          {s.buttonLabel}
          <span className={styles.ctaArrow}>→</span>
        </a>
      </div>
    </section>
  );
}

// Built-in sections of this page, by section id. Everything else (statements,
// process, text sections, shared parts) renders through SharedSection.
const BUILT_IN = {
  coverage: CoverageExplorer,
  layers: LayerBreakdown,
  explainer: Explainer,
  benefits: Benefits,
  'colour-ppf': ColourPpf,
  gallery: Gallery,
  'final-cta': FinalCta,
};

// ── Main Page ─────────────────────────────────────────────────────────────────

const PAGE_KEY = 'ppf';

export default function PPFPage() {
  useDocumentMeta(
    PAGE_SEO['/services/ppf/'].title,
    PAGE_SEO['/services/ppf/'].description,
    `${SITE_URL}/services/ppf/`
  );
  const page = SERVICE_PAGES[PAGE_KEY];

  return (
    <>
      <Navbar alwaysVisible />

      {/* ── HERO — shared ServiceHero, same family as every service page ── */}
      <ServiceHero
        eyebrow={page.hero.eyebrow}
        headline={page.hero.headline}
        supportingLine={page.hero.supportingLine}
        description={page.hero.description}
        media={<img src={heroImg} alt={page.hero.imageAlt ?? ''} loading="eager" fetchPriority="high" draggable={false} />}
      />

      {/* Sections in the order set in the CMS (src/data/servicePages.js). */}
      {visibleSections(page).map((s) => {
        const Built = BUILT_IN[s.id];
        return Built
          ? <Built key={s.id} section={s} />
          : <SharedSection key={s.id} section={s} serviceId={PAGE_KEY} learnCategory="paint-protection-film" />;
      })}

      <Footer solid />
    </>
  );
}
