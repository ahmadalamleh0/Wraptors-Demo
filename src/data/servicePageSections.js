// ══ Service page content model ══
//
// One CMS record per service page (content type `service_page`, keyed by the
// service id in its URL: /services/<key>/). A record is
//
//   { serviceName, hero: {…}, sections: [ { id, type, hidden?, …fields } ] }
//
// and the page renders `sections` in order. Text lives in the record; media,
// layout and interactive behaviour stay in the page components, so editing
// copy can never break a crop, a mask or an animation.
//
// Two kinds of section:
//   * built-in: the sections each page was designed with (listed per page in
//     SERVICE_PAGE_DEFS below). They keep their id and type; an SEO editor can
//     edit their text and move them, and an administrator can also hide them.
//   * added: the types marked `addable` (a text section, a statement, process
//     steps). Ids start with "c-". Anyone who edits the page can add, move and
//     remove them.
//
// This file is plain data + validation with no imports, shared by the public
// pages, the CMS admin, the build (scripts/cms/lib.mjs) and the tests. The
// database keeps the same rules (supabase/migrations/…_cms_service_pages.sql);
// supabase/tests/cms-db.test.mjs checks that the two agree.

// ── Field definitions (the admin's form kinds) ─────────────────────────────
const t = (key, label, extra = {}) => ({ key, label, kind: 'text', ...extra });
const ta = (key, label, rows = 3, extra = {}) => ({ key, label, kind: 'textarea', rows, ...extra });
const opt = { optional: true };
const ALTS_HINT = 'Describe each photo for people who cannot see it. Leave empty only for purely decorative photos.';

export const SECTION_TYPES = {
  // ── Addable ──
  content: {
    label: 'Text section', addable: true,
    description: 'A heading with paragraphs, sub-headings, bullet lists, images and links.',
    fields: [
      t('eyebrow', 'Eyebrow (small label above the heading)', opt),
      t('heading', 'Heading (H2)'),
      { key: 'blocks', label: 'Content', kind: 'blocks' },
    ],
  },
  intro: {
    label: 'Statement', addable: true,
    description: 'The large two-line statement with a paragraph (as under each hero).',
    fields: [
      t('kicker', 'Kicker (first line of the H2)'),
      t('statement', 'Statement (second line of the H2)'),
      ta('description', 'Paragraph', 5, opt),
      { key: 'options', label: 'Highlighted words', kind: 'tags', optional: true, hint: 'Short words shown as animated markers under the paragraph.' },
    ],
  },
  process: {
    label: 'Process steps', addable: true,
    description: 'The vertical timeline of numbered steps.',
    fields: [
      t('eyebrow', 'Eyebrow'),
      t('heading', 'Heading (H2)'),
      { key: 'steps', label: 'Steps', kind: 'list', itemLabel: 'Step', summaryKey: 'title', itemFields: [
        t('n', 'Number'), t('title', 'Title (H3)'), ta('desc', 'Text', 3),
      ] },
    ],
  },

  // ── Built-in only ──
  textBreak: {
    label: 'Heading and text',
    fields: [ta('heading', 'Heading', 2, { hint: 'A line break here is kept on the page.' }), ta('text', 'Text', 4, opt)],
  },
  benefits: {
    label: 'Benefits grid',
    fields: [
      t('heading', 'Label above the grid'),
      { key: 'items', label: 'Benefits', kind: 'list', itemLabel: 'Benefit', summaryKey: 'title', itemFields: [
        t('num', 'Number'), t('title', 'Title'), ta('desc', 'Text', 3),
      ] },
    ],
  },
  cards: {
    label: 'Benefit cards',
    fields: [
      t('eyebrow', 'Eyebrow'), t('heading', 'Heading (H2)'),
      { key: 'items', label: 'Cards', kind: 'list', fixed: true, itemLabel: 'Card', summaryKey: 'title', itemFields: [
        t('title', 'Title (H3)'), ta('desc', 'Text', 3),
      ] },
    ],
  },
  imageBanner: {
    label: 'Full-width photo',
    fields: [ta('text', 'Text over the photo', 2, { ...opt, hint: 'A line break here is kept on the page.' }), t('imageAlt', 'Photo alt text', opt)],
  },
  imagePair: {
    label: 'Photo pair',
    fields: [t('text', 'Text over the photos', opt), { key: 'imageAlts', label: 'Photo alt text', kind: 'alts', hint: ALTS_HINT }],
  },
  gallery: {
    label: 'Photo gallery',
    fields: [
      t('eyebrow', 'Small label on the first photo', opt), t('caption', 'Title on the first photo', opt),
      t('detail', 'Detail line on the first photo', opt),
      { key: 'imageAlts', label: 'Photo alt text', kind: 'alts', hint: ALTS_HINT },
    ],
  },
  captionedGallery: {
    label: 'Captioned gallery',
    fields: [
      t('eyebrow', 'Eyebrow', opt), t('heading', 'Heading (H2)'), t('text', 'Text under the heading', opt),
      { key: 'items', label: 'Photos', kind: 'list', fixed: true, itemLabel: 'Photo', summaryKey: 'label', itemFields: [
        t('label', 'Caption (also the photo alt text)'),
      ] },
    ],
  },
  featuredProject: {
    label: 'Featured project',
    fields: [
      t('label', 'Small label'), t('title', 'Project title'),
      { key: 'imageAlts', label: 'Photo alt text', kind: 'alts', hint: ALTS_HINT },
    ],
  },
  beforeAfter: {
    label: 'Before and after',
    fields: [t('eyebrow', 'Eyebrow'), t('heading', 'Heading (H2)'), { key: 'imageAlts', label: 'Photo alt text', kind: 'alts', hint: ALTS_HINT }],
  },
  widget: {
    label: 'Interactive section',
    description: 'The interactive part is fixed; its headings and text are editable.',
    fields: [t('eyebrow', 'Eyebrow'), t('heading', 'Heading (H2)'), ta('text', 'Text', 2, opt), t('note', 'Small print', opt)],
  },
  coverageExplorer: {
    label: 'PPF coverage explorer',
    fields: [
      t('eyebrow', 'Eyebrow'), t('heading', 'Heading (H2)'), ta('text', 'Text', 2), t('ctaLabel', 'Button text'),
      { key: 'zones', label: 'Zones', kind: 'list', fixed: true, itemLabel: 'Zone', summaryKey: 'label', itemFields: [
        t('label', 'Button label'), t('title', 'Title (H3)'), ta('desc', 'Text', 3),
      ] },
    ],
  },
  filmLayers: {
    label: 'Film layers',
    fields: [
      t('eyebrow', 'Eyebrow'), ta('heading', 'Heading (H2)', 2, { hint: 'A line break here is kept on the page.' }), ta('text', 'Text', 2),
      { key: 'layers', label: 'Layers', kind: 'list', fixed: true, itemLabel: 'Layer', summaryKey: 'name', itemFields: [
        t('name', 'Name (H3)'), t('microns', 'Thickness'), { key: 'details', label: 'Points', kind: 'tags' },
      ] },
    ],
  },
  cta: {
    label: 'Call to action',
    fields: [t('eyebrow', 'Eyebrow'), t('heading', 'Heading (H2)'), ta('text', 'Text', 2), t('buttonLabel', 'Button text')],
  },

  // ── Shared page parts (text editable; content comes from elsewhere) ──
  details: {
    label: '"In Dubai" section',
    description: 'Edited in the "In Dubai" section card of this page.',
    fields: [],
  },
  quote: {
    label: 'Quote form',
    fields: [t('title', 'Heading (H2)', { ...opt, hint: 'Leave empty for "Start Your Build".' }), t('subtitle', 'Text under the heading')],
  },
  aftercare: {
    label: 'Aftercare products',
    description: 'The products themselves are managed in the website code.',
    fields: [t('eyebrow', 'Eyebrow'), t('heading', 'Heading (H2)'), ta('text', 'Text', 2)],
  },
  faq: {
    label: 'FAQs',
    description: 'The questions are edited in the FAQs card of this page.',
    fields: [t('eyebrow', 'Eyebrow'), t('heading', 'Heading (H2)')],
  },
  insights: {
    label: 'Related articles',
    description: 'Shows the Learn articles of this service’s category.',
    fields: [t('eyebrow', 'Eyebrow'), t('heading', 'Heading (H2)')],
  },
};

export const ADDABLE_TYPES = Object.keys(SECTION_TYPES).filter((k) => SECTION_TYPES[k].addable);

// Content blocks of a "Text section".
export const BLOCK_KINDS = {
  paragraph: { label: 'Paragraph' },
  subheading: { label: 'Sub-heading (H3)' },
  list: { label: 'Bullet list' },
  image: { label: 'Image' },
  links: { label: 'Links' },
};

export const HERO_FIELDS = [
  t('eyebrow', 'Eyebrow (first part of the H1)', { hint: 'Shown small above the headline; search engines read it as part of the H1.' }),
  ta('headline', 'Headline (rest of the H1)', 2, { hint: 'A line break here is kept on the page.' }),
  t('supportingLine', 'Supporting line'),
  ta('description', 'Description', 3, { ...opt, hint: 'Optional short paragraph under the supporting line.' }),
  t('imageAlt', 'Hero photo alt text', { ...opt, hint: 'Leave empty: the hero photo is decorative behind the headline.' }),
];

// ── The pages and their built-in sections ──────────────────────────────────
// `fields` limits a section to the fields its layout actually shows (default:
// all of the type's fields). `alts` labels each photo of an `alts` field and
// fixes how many there are; `counts` fixes the length of lists tied to
// photos, icons or masks in the code. `heroImage: false`: the hero is video/animation.
const S = (id, type, label, extra = {}) => ({ id, type, label, ...extra });
const QUOTE = S('quote', 'quote', 'Quote form');
const DETAILS = S('details', 'details', '"In Dubai" section');
const AFTERCARE = S('aftercare', 'aftercare', 'Aftercare products');
const FAQ = S('faq', 'faq', 'FAQs');
const INSIGHTS = S('insights', 'insights', 'Related articles');
const INTRO = S('intro', 'intro', 'Statement under the hero');
const BENEFITS = S('benefits', 'benefits', 'Benefits');
const PROCESS = S('process', 'process', 'Process');
const GALLERY3 = (id, label) => S(id, 'gallery', label, { fields: ['eyebrow', 'caption', 'imageAlts'], alts: ['Large photo', 'Second photo', 'Third photo'] });

export const SERVICE_PAGE_DEFS = {
  wraps: { label: 'Car Wrapping', heroImage: false, sections: [
    S('intro', 'intro', 'Statement under the hero'),
    S('photo-break', 'imageBanner', 'Full-width photo'),
    S('brand', 'textBreak', 'Brand statement'),
    S('mclaren', 'gallery', 'McLaren gallery', { fields: ['eyebrow', 'caption', 'detail', 'imageAlts'], alts: ['Large photo', 'Second photo', 'Third photo', 'Fourth photo'] }),
    S('commercial-intro', 'intro', 'Commercial wraps statement'),
    S('commercial', 'gallery', 'Commercial wraps gallery', { fields: ['imageAlts'], alts: ['Photo 1', 'Photo 2', 'Photo 3', 'Photo 4', 'Photo 5'] }),
    PROCESS,
    S('g-wagon', 'imagePair', 'G-Wagon photo pair', { alts: ['Left photo', 'Right photo'] }),
    DETAILS, QUOTE, AFTERCARE, FAQ, INSIGHTS,
  ] },
  starlight: { label: 'Starlight Headliner', heroImage: false, sections: [
    S('preview', 'widget', 'Interactive preview', { fields: ['eyebrow', 'heading', 'text'] }),
    INTRO,
    S('before-after', 'beforeAfter', 'Before and after', { alts: ['Before photo', 'After photo'] }),
    S('gallery', 'captionedGallery', 'Installations gallery', { counts: { items: 4 } }),
    S('editorial', 'imageBanner', 'Full-width photo'),
    DETAILS, QUOTE, FAQ,
  ] },
  ppf: { label: 'Paint Protection Film', sections: [
    INTRO,
    S('coverage', 'coverageExplorer', 'Coverage explorer', { counts: { zones: 6 } }),
    S('layers', 'filmLayers', 'Film layers', { counts: { layers: 4 } }),
    S('explainer', 'imageBanner', 'Explanation image', { fields: ['imageAlt'] }),
    S('benefits', 'cards', 'What the film does', { counts: { items: 4 } }),
    S('colour-ppf', 'intro', 'Colour PPF statement'),
    S('gallery', 'captionedGallery', 'Detail gallery', { fields: ['heading', 'text', 'items'], counts: { items: 4 } }),
    DETAILS, QUOTE, AFTERCARE, FAQ, INSIGHTS,
    S('final-cta', 'cta', 'Final call to action'),
  ] },
  tint: { label: 'Window Tint', sections: [
    INTRO,
    S('compare', 'widget', 'Tint comparison'),
    S('ceramic-tint', 'textBreak', 'What is ceramic tint'),
    S('showcase', 'imagePair', 'Photo pair with text', { alts: ['Left photo', 'Right photo'] }),
    DETAILS, QUOTE,
    S('car-pair', 'imagePair', 'Photo pair', { fields: ['imageAlts'], alts: ['Front photo', 'Rear photo'] }),
    AFTERCARE, FAQ, INSIGHTS,
  ] },
  ceramic: { label: 'Ceramic Coating', sections: [
    INTRO,
    S('intro-image', 'imageBanner', 'Full-width photo'),
    BENEFITS,
    GALLERY3('gallery', 'Photo gallery'),
    PROCESS,
    S('split-banner', 'imagePair', 'Photo pair', { alts: ['Left photo', 'Right photo'] }),
    DETAILS, QUOTE, AFTERCARE, FAQ, INSIGHTS,
  ] },
  'custom-builds': { label: 'Custom Builds & Body Kits', sections: [
    INTRO,
    GALLERY3('gallery', 'Photo gallery'),
    S('mid-section', 'textBreak', 'Heading and text'),
    S('featured', 'featuredProject', 'Featured project', { alts: ['Main photo', 'Detail 1', 'Detail 2', 'Detail 3', 'Detail 4'] }),
    GALLERY3('gallery-2', 'Second photo gallery'),
    QUOTE, FAQ, INSIGHTS,
  ] },
  detailing: { label: 'Auto Detailing', sections: [INTRO, BENEFITS, PROCESS, QUOTE, FAQ, INSIGHTS] },
  'custom-interiors': { label: 'Custom Interiors', sections: [INTRO, BENEFITS, PROCESS, QUOTE, FAQ] },
  'stripes-decals': { label: 'Racing Stripes & Decals', sections: [INTRO, BENEFITS, PROCESS, QUOTE, FAQ, INSIGHTS] },
  'caliper-painting': { label: 'Caliper Painting', sections: [INTRO, BENEFITS, PROCESS, QUOTE, FAQ] },
  'wheel-painting': { label: 'Wheel Painting', sections: [INTRO, BENEFITS, PROCESS, QUOTE, FAQ] },
};

export const SERVICE_PAGE_KEYS = Object.keys(SERVICE_PAGE_DEFS);

// The built-in definition of one section of a page (undefined for added ones).
export function builtinSection(pageKey, sectionId) {
  return SERVICE_PAGE_DEFS[pageKey]?.sections.find((s) => s.id === sectionId);
}

// Fields shown for a section: the type's fields, limited to what its layout uses.
export function sectionFields(pageKey, section) {
  const type = SECTION_TYPES[section.type];
  if (!type) return [];
  const def = builtinSection(pageKey, section.id);
  return def?.fields ? type.fields.filter((f) => def.fields.includes(f.key)) : type.fields;
}

export const isAddedSection = (s) => typeof s?.id === 'string' && s.id.startsWith('c-');

// A fresh, empty section of an addable type.
export function newSection(type, existingIds = []) {
  let id;
  do { id = `c-${Math.random().toString(36).slice(2, 8)}`; } while (existingIds.includes(id) || !/^c-[a-z0-9]{6}$/.test(id));
  if (type === 'content') return { id, type, heading: '', blocks: [{ kind: 'paragraph', text: '' }] };
  if (type === 'intro') return { id, type, kicker: '', statement: '', description: '' };
  if (type === 'process') return { id, type, eyebrow: '', heading: '', steps: [{ n: '01', title: '', desc: '' }] };
  throw new Error(`Sections of type "${type}" can't be added.`);
}

// Splits text on line breaks (headings that keep a manual break).
export const lines = (text) => String(text ?? '').split('\n');

// ── Validation ─────────────────────────────────────────────────────────────
// Returns a list of readable problems ([] = valid). `routes`: the site's page
// paths (for internal links); `imageKeys`: the image keys the site can render.
// Both optional: without them, links and images are only checked for shape.
export function validateServicePage(key, data, { routes, imageKeys } = {}) {
  const errors = [];
  const def = SERVICE_PAGE_DEFS[key];
  const err = (where, msg) => errors.push(`${where}: ${msg}`);
  const isStr = (v) => typeof v === 'string';
  const filled = (v) => isStr(v) && v.trim() !== '';
  const w = `service page ${key}`;
  if (!def) return [`${w}: not a service page`];
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [`${w}: must be an object`];
  for (const k of Object.keys(data)) if (!['serviceName', 'hero', 'sections'].includes(k)) err(w, `unexpected field "${k}"`);
  if (!filled(data.serviceName)) err(w, 'needs a service name');

  const checkFields = (obj, fields, where, extraKeys = []) => {
    const allowed = new Set([...extraKeys, ...fields.map((f) => f.key)]);
    for (const k of Object.keys(obj)) if (!allowed.has(k)) err(where, `unexpected field "${k}"`);
    for (const f of fields) {
      const v = obj[f.key];
      if (v === undefined) { if (!f.optional && f.kind !== 'alts') err(where, `"${f.label}" is required`); continue; }
      if (f.kind === 'text' || f.kind === 'textarea') {
        if (!isStr(v)) err(where, `"${f.label}" must be text`);
        else if (!f.optional && !filled(v)) err(where, `"${f.label}" can't be empty`);
      } else if (f.kind === 'tags' || f.kind === 'alts') {
        if (!Array.isArray(v) || !v.every(isStr)) err(where, `"${f.label}" must be a list of texts`);
        else if (f.kind === 'tags' && !v.every(filled)) err(where, `"${f.label}" has an empty entry`);
      } else if (f.kind === 'list') {
        if (!Array.isArray(v)) { err(where, `"${f.label}" must be a list`); continue; }
        if (v.length === 0) err(where, `"${f.label}" needs at least one entry`);
        v.forEach((item, i) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) err(`${where} ${f.itemLabel.toLowerCase()} ${i + 1}`, 'must be an object');
          else checkFields(item, f.itemFields, `${where} ${f.itemLabel.toLowerCase()} ${i + 1}`);
        });
      } else if (f.kind === 'blocks') {
        checkBlocks(v, where);
      }
    }
  };
  const linkOk = (to, where) => {
    if (!filled(to)) return err(where, 'a link needs an address');
    if (/^https:\/\//.test(to)) return;
    if (!/^\//.test(to)) return err(where, `link "${to}" must start with "/" or "https://"`);
    const path = to.split('#')[0];
    const norm = path.endsWith('/') ? path : `${path}/`;
    if (routes && (path === '' || !routes.has(norm))) err(where, `links to ${to}, which is not a page on the site`);
  };
  const checkBlocks = (blocks, where) => {
    if (!Array.isArray(blocks) || blocks.length === 0) return err(where, 'needs at least one content block');
    blocks.forEach((b, i) => {
      const wb = `${where} block ${i + 1}`;
      if (!b || typeof b !== 'object' || !BLOCK_KINDS[b.kind]) return err(wb, 'unknown block');
      const allowed = { paragraph: ['text'], subheading: ['text'], list: ['items'], image: ['image', 'alt', 'decorative'], links: ['links'] }[b.kind];
      for (const k of Object.keys(b)) if (k !== 'kind' && !allowed.includes(k)) err(wb, `unexpected field "${k}"`);
      if (b.kind === 'paragraph' || b.kind === 'subheading') { if (!filled(b.text)) err(wb, 'is empty'); }
      if (b.kind === 'list' && (!Array.isArray(b.items) || b.items.length === 0 || !b.items.every(filled))) err(wb, 'needs at least one bullet, none empty');
      if (b.kind === 'image') {
        if (!filled(b.image)) err(wb, 'needs an image');
        else if (imageKeys && !imageKeys.has(b.image)) err(wb, `image "${b.image}" does not exist`);
        if (b.decorative !== undefined && typeof b.decorative !== 'boolean') err(wb, '"decorative" must be true or false');
        if (b.alt !== undefined && !isStr(b.alt)) err(wb, 'alt text must be text');
        if (!b.decorative && !filled(b.alt)) err(wb, 'needs alt text (or mark the image decorative)');
      }
      if (b.kind === 'links') {
        if (!Array.isArray(b.links) || b.links.length === 0) err(wb, 'needs at least one link');
        else b.links.forEach((l, j) => {
          if (!l || typeof l !== 'object') return err(`${wb} link ${j + 1}`, 'must be a link');
          for (const k of Object.keys(l)) if (!['label', 'to'].includes(k)) err(`${wb} link ${j + 1}`, `unexpected field "${k}"`);
          if (!filled(l.label)) err(`${wb} link ${j + 1}`, 'needs link text');
          linkOk(l.to, `${wb} link ${j + 1}`);
        });
      }
    });
  };

  if (!data.hero || typeof data.hero !== 'object' || Array.isArray(data.hero)) err(w, 'needs a hero');
  else checkFields(data.hero, HERO_FIELDS.filter((f) => f.key !== 'imageAlt' || def.heroImage !== false), `${w} hero`);

  if (!Array.isArray(data.sections)) return [...errors, `${w}: sections must be a list`];
  const ids = new Set();
  data.sections.forEach((s, i) => {
    const ws = `${w} section ${i + 1}${s?.id ? ` (${s.id})` : ''}`;
    if (!s || typeof s !== 'object' || Array.isArray(s)) return err(ws, 'must be an object');
    if (!isStr(s.id) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s.id)) return err(ws, 'needs an id of lowercase letters, numbers and hyphens');
    if (ids.has(s.id)) err(ws, 'id is used twice');
    ids.add(s.id);
    const type = SECTION_TYPES[s.type];
    if (!type) return err(ws, `unknown section type "${s.type}"`);
    if (s.hidden !== undefined && typeof s.hidden !== 'boolean') err(ws, '"hidden" must be true or false');
    const builtin = builtinSection(key, s.id);
    if (isAddedSection(s)) {
      if (!type.addable) err(ws, `a ${type.label.toLowerCase()} can't be added to a page`);
    } else if (!builtin) {
      err(ws, 'is not a section of this page (added sections have ids starting "c-")');
    } else if (builtin.type !== s.type) {
      err(ws, `must stay a ${SECTION_TYPES[builtin.type].label.toLowerCase()}`);
    }
    const fields = sectionFields(key, s);
    checkFields(s, fields, ws, ['id', 'type', 'hidden']);
    if (builtin?.alts) {
      if (!Array.isArray(s.imageAlts) || s.imageAlts.length !== builtin.alts.length) err(ws, `needs alt text entries for exactly ${builtin.alts.length} photos`);
    }
    for (const [field, n] of Object.entries(builtin?.counts ?? {})) {
      if (!Array.isArray(s[field]) || s[field].length !== n) err(ws, `"${field}" must keep exactly ${n} entries`);
    }
  });
  for (const b of def.sections) {
    if (!ids.has(b.id)) err(w, `the built-in section "${b.label}" (${b.id}) is missing; hide it instead of removing it`);
  }
  return errors;
}
