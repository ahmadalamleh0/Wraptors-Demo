// Media and layout for the service pages that share the ServicePage template.
// Their text (hero, sections, headings, copy) comes from the CMS
// (src/data/servicePages.js); photos, layout flags and the Learn category
// stay here in code. Media is keyed by the section id it belongs to.

// Hero images for each generic service page (Vehicle Wraps, PPF and
// Starlight have their own dedicated page components with bespoke
// content; these share the ServicePage template).
import heroCeramic    from '../../47325374-c1b0-4233-8a29-5edee0bf07b4.png';
import ceramicNew1    from '../../Ceramic Coating(new1).jpeg';
import ceramicNew2    from '../../Ceramic Coating(new2).jpeg';
import ceramicNew3    from '../../Ceramic Coating(new3).jpeg';
import lambo1         from '../../Wraptors Media/572658115_18375844528146462_7044016670246006823_n.jpg';
import lambo2         from '../../Wraptors Media/573643633_18375844501146462_1338566802707597600_n.jpg';
import lambo3         from '../../Wraptors Media/574454404_18375844462146462_4088331334435453680_n.jpg';
import heroCustomBuilds from '../../Wraptors Media/Custom Builds/531390763_18364031848146462_3978469811072555494_n.jpg';
// Cadillac Escalade widebody (client photos, 2026-11-04) — second
// collection on the Custom Builds page.
import escaladeWidebody1 from '../../Wraptors Media/Custom Builds/escalade-widebody-1.jpg';
import escaladeWidebody2 from '../../Wraptors Media/Custom Builds/escalade-widebody-2.jpg';
import escaladeWidebody3 from '../../Wraptors Media/Custom Builds/escalade-widebody-3.jpg';
import customBuild1     from '../../Wraptors Media/Custom Builds/673155098_18356001145208168_5151499152980611431_n.jpg';
import customBuild2     from '../../Wraptors Media/Custom Builds/561637580_18371224492146462_3850630907551928576_n.jpg';
import customBuild3     from '../../Wraptors Media/Custom Builds/773757448_18417489721146462_1403236065123085975_n.jpg';
// A second, dedicated collection just for the Bentley — front 3/4 plus two
// detail shots of the same car.
import bentley1         from '../../Wraptors Media/Custom Builds/621837139_18385536877146462_5187708123866638297_n - Copy.jpg';
import bentley2         from '../../Wraptors Media/Custom Builds/621830079_18385536943146462_3092230599324494560_n.jpg';
import bentley3         from '../../Wraptors Media/Custom Builds/621972300_18385536895146462_9042249166876917996_n.jpg';
import bentley4         from '../../Wraptors Media/Custom Builds/621825480_18385536931146462_7726450832093630152_n.jpg';
import bentley5         from '../../Wraptors Media/Custom Builds/621855805_18385536934146462_1336625565261466261_n.jpg';
// Hero images for the additional services (existing Wraptors photos).
import heroDetailing      from '../../Detailing.jpeg';
import heroInteriors      from '../../Wraptors Media/616229612_18384175534146462_9012363648025181528_n.jpg';
import heroStripes        from '../../Wraptors Media/777023973_18418163749146462_8520045824263708492_n.jpg';
import heroCalipers       from '../../Ferrari(white_3).jpeg';
import heroWheels         from '../../Wraptors Media/561235066_18371224444146462_3625533511021440012_n.jpg';

export const TEMPLATE_SERVICE_PAGES = [
  {
    path: '/services/ceramic',
    heroHeadlineCompact: true,
    learnCategory: 'ceramic-coating',
    media: {
      hero: heroCeramic,
      'intro-image': ceramicNew2,
      gallery: [lambo1, lambo2, lambo3],
      'split-banner': [ceramicNew1, ceramicNew3],
    },
  },
  {
    path: '/services/custom-builds',
    heroHeadlineCompact: true,
    heroLowerContent: true,
    learnCategory: 'custom-builds',
    media: {
      hero: heroCustomBuilds,
      gallery: [customBuild1, customBuild2, customBuild3],
      featured: { main: bentley1, details: [bentley4, bentley2, bentley5, bentley3] },
      'gallery-2': [escaladeWidebody1, escaladeWidebody2, escaladeWidebody3],
    },
  },
  // ── Additional confirmed services (client, 2026-11-03) ──
  // Shown in the footer Services directory, not as homepage cards. Copy is
  // written for Dubai: no products, materials, warranties or timings that
  // haven't been confirmed for this studio.
  { path: '/services/detailing', heroHeadlineCompact: true, learnCategory: 'ceramic-coating', media: { hero: heroDetailing } },
  { path: '/services/custom-interiors', heroHeadlineCompact: true, media: { hero: heroInteriors } },
  { path: '/services/stripes-decals', heroHeadlineCompact: true, learnCategory: 'vehicle-wraps', media: { hero: heroStripes } },
  { path: '/services/caliper-painting', heroHeadlineCompact: true, media: { hero: heroCalipers } },
  { path: '/services/wheel-painting', heroHeadlineCompact: true, media: { hero: heroWheels } },
];
