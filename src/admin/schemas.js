// Editing forms for each content type. Field keys are exactly the keys the
// website's data uses (src/data/*). Optional fields that are left empty are
// removed from the record, so unedited content stays exactly as it was.
//
// kinds: text, textarea, paragraphs (list of paragraphs), tags (list of short
// texts), select, ordered (ordered picks from a list), boolean, date, number,
// image (an image key), links (list of {label, to}), object, list (list of objects)

const SERVICE_OPTIONS = ['wraps', 'ppf', 'ceramic', 'tint', 'starlight'];
const LOCATION_SERVICE_OPTIONS = ['wraps', 'ppf', 'ceramic', 'tint', 'starlight', 'commercial'];
const QUOTE_SERVICE_OPTIONS = ['wraps', 'ppf', 'ceramic', 'tint', 'starlight', 'custom-builds', 'multiple'];
const faqItem = [
  { key: 'q', label: 'Question', kind: 'text' },
  { key: 'a', label: 'Answer', kind: 'textarea', rows: 4 },
];

export const SCHEMAS = {
  article: {
    titleKey: 'title',
    seo: { title: 'seoTitle', description: 'metaDescription', canonical: 'canonicalUrl', ogTitle: 'ogTitle',
      ogDescription: 'ogDescription', ogImage: 'ogImageKey', noindex: 'noindex' },
    groups: [
      { title: 'Article', fields: [
        { key: 'title', label: 'Title (H1)', kind: 'text' },
        { key: 'excerpt', label: 'Excerpt', kind: 'textarea', rows: 3, hint: 'Shown on article cards and in the Learn hub.' },
        { key: 'category', label: 'Category', kind: 'select', options: 'categories' },
        { key: 'relatedService', label: 'Related service', kind: 'select', options: SERVICE_OPTIONS },
        { key: 'featured', label: 'Featured article', kind: 'boolean', hint: 'Featured articles appear first on the Learn hub and on the homepage.' },
        { key: 'publishDate', label: 'Published', kind: 'date' },
        { key: 'updatedDate', label: 'Last updated', kind: 'date', hint: 'Shown as "Updated …" when it differs from the published date.' },
      ] },
      { title: 'Hero image', fields: [
        { key: 'heroImageKey', label: 'Hero image', kind: 'image' },
        { key: 'heroImageAlt', label: 'Hero image alt text', kind: 'text', optional: true, altFor: 'heroImageKey',
          hint: 'Describe the photo. Leave empty to use the article title.' },
      ] },
      { title: 'Introduction', fields: [
        { key: 'intro', label: 'Introduction', kind: 'textarea', rows: 5 },
      ] },
      { title: 'Sections', fields: [
        { key: 'sections', label: 'Sections', kind: 'list', itemLabel: 'Section', summaryKey: 'heading', itemFields: [
          { key: 'heading', label: 'Heading (H2)', kind: 'text' },
          { key: 'body', label: 'Paragraphs', kind: 'paragraphs' },
          { key: 'image', label: 'Image (optional)', kind: 'image', optional: true },
          { key: 'imageAlt', label: 'Image alt text', kind: 'text', optional: true, altFor: 'image', showIf: 'image' },
          { key: 'imageDecorative', label: 'Decorative image (no alt text)', kind: 'boolean', optional: true, showIf: 'image',
            hint: 'Only for images that add nothing for someone who cannot see them.' },
        ] },
      ] },
      { title: 'FAQs', fields: [
        { key: 'faqs', label: 'Questions', kind: 'list', itemLabel: 'Question', summaryKey: 'q', itemFields: faqItem },
      ] },
      { title: 'Related', fields: [
        { key: 'relatedArticles', label: 'Related articles', kind: 'ordered', options: 'articles' },
        { key: 'relatedGeo', label: 'Related area', kind: 'select', options: 'locations' },
        { key: 'alsoSee', label: '"Also see" links', kind: 'links', optional: true },
      ] },
    ],
  },
  article_category: {
    titleKey: 'label',
    groups: [{ title: 'Category', fields: [
      { key: 'label', label: 'Name', kind: 'text' },
      { key: 'relatedService', label: 'Related service', kind: 'select', options: SERVICE_OPTIONS },
    ] }],
  },
  location: {
    titleKey: 'locationName',
    seo: { title: 'seoTitle', description: 'metaDescription', canonical: 'canonicalUrl', ogTitle: 'ogTitle',
      ogDescription: 'ogDescription', noindex: 'noindex' },
    groups: [
      { title: 'Page', fields: [
        { key: 'locationName', label: 'Area name', kind: 'text' },
        { key: 'h1', label: 'Heading (H1)', kind: 'text' },
        { key: 'eyebrow', label: 'Eyebrow', kind: 'text' },
        { key: 'heroCopy', label: 'Hero text', kind: 'paragraphs' },
        { key: 'primaryKeyword', label: 'Primary keyword', kind: 'text', hint: 'Used for planning; not shown on the page.' },
        { key: 'secondaryKeywords', label: 'Secondary keywords', kind: 'tags' },
      ] },
      { title: 'Local angle', fields: [
        { key: 'localAngleHeading', label: 'Heading', kind: 'text' },
        { key: 'localAngle', label: 'Paragraphs', kind: 'paragraphs' },
        { key: 'trustHeading', label: 'Trust section heading', kind: 'text' },
        { key: 'whyWraptorsLocal', label: 'Why Wraptors here', kind: 'object', fields: [
          { key: 'title', label: 'Title', kind: 'text' },
          { key: 'description', label: 'Text', kind: 'textarea', rows: 3 },
        ] },
      ] },
      { title: 'Services', fields: [
        { key: 'services', label: 'Services', kind: 'list', itemLabel: 'Service', summaryKey: 'title', itemFields: [
          { key: 'id', label: 'Service', kind: 'select', options: LOCATION_SERVICE_OPTIONS },
          { key: 'title', label: 'Title', kind: 'text' },
          { key: 'description', label: 'Text', kind: 'textarea', rows: 3 },
        ] },
      ] },
      { title: 'FAQs', fields: [
        { key: 'faqs', label: 'Questions', kind: 'list', itemLabel: 'Question', summaryKey: 'q', itemFields: faqItem },
      ] },
      { title: 'Related areas and homepage', fields: [
        { key: 'relatedAreas', label: 'Related areas', kind: 'ordered', options: 'locations' },
        { key: 'isPhysicalStudio', label: 'This is the studio location', kind: 'boolean' },
        { key: 'featuredOnHomepage', label: 'Show on the homepage', kind: 'boolean' },
        { key: 'homepageDisplayOrder', label: 'Homepage order', kind: 'number', nullable: true },
      ] },
    ],
  },
  focus_page: {
    titleKey: 'serviceName',
    seo: { title: 'seoTitle', description: 'metaDescription', canonical: 'canonicalUrl', ogTitle: 'ogTitle',
      ogDescription: 'ogDescription', noindex: 'noindex' },
    groups: [
      { title: 'Page', fields: [
        { key: 'published', label: 'Visible and indexable', kind: 'boolean',
          hint: 'When off, the page still builds for preview but is noindex, left out of the sitemap and not linked.' },
        { key: 'serviceName', label: 'Service name', kind: 'text' },
        { key: 'eyebrow', label: 'Eyebrow', kind: 'text' },
        { key: 'headline', label: 'Headline (H1)', kind: 'text' },
        { key: 'supportingLine', label: 'Supporting line', kind: 'text' },
        { key: 'parent', label: 'Parent service', kind: 'object', fields: [
          { key: 'label', label: 'Label', kind: 'text' },
          { key: 'path', label: 'Page', kind: 'route' },
        ] },
        { key: 'quoteService', label: 'Quote form service', kind: 'select', options: QUOTE_SERVICE_OPTIONS },
        { key: 'heroMedia', label: 'Hero background', kind: 'select', optional: true, options: [{ value: 'starfield', label: 'Starfield animation' }] },
      ] },
      { title: 'Introduction', fields: [
        { key: 'intro', label: 'Introduction', kind: 'object', fields: [
          { key: 'kicker', label: 'Kicker', kind: 'text' },
          { key: 'statement', label: 'Statement', kind: 'text' },
          { key: 'description', label: 'Text', kind: 'textarea', rows: 4 },
        ] },
      ] },
      { title: 'Sections', fields: [
        { key: 'sections', label: 'Sections', kind: 'list', itemLabel: 'Section', summaryKey: 'heading', itemFields: [
          { key: 'heading', label: 'Heading (H2)', kind: 'text' },
          { key: 'body', label: 'Paragraphs', kind: 'paragraphs' },
          { key: 'points', label: 'Bullet points', kind: 'tags', optional: true },
          { key: 'links', label: 'Links', kind: 'links', optional: true },
        ] },
      ] },
      { title: 'Process', fields: [
        { key: 'process', label: 'Process', kind: 'object', optional: true, fields: [
          { key: 'eyebrow', label: 'Eyebrow', kind: 'text' },
          { key: 'heading', label: 'Heading', kind: 'text' },
          { key: 'steps', label: 'Steps', kind: 'list', itemLabel: 'Step', summaryKey: 'title', itemFields: [
            { key: 'n', label: 'Number', kind: 'text' },
            { key: 'title', label: 'Title', kind: 'text' },
            { key: 'desc', label: 'Text', kind: 'textarea', rows: 3 },
          ] },
        ] },
      ] },
      { title: 'FAQs and disclaimer', fields: [
        { key: 'faqs', label: 'Questions', kind: 'list', itemLabel: 'Question', summaryKey: 'q', itemFields: faqItem },
        { key: 'disclaimer', label: 'Disclaimer', kind: 'textarea', rows: 3, optional: true },
      ] },
    ],
  },
  service_details: {
    titleKey: 'serviceName',
    groups: [
      { title: 'Section', fields: [
        { key: 'serviceName', label: 'Service name', kind: 'text', hint: 'Also used as the service name in structured data.' },
        { key: 'eyebrow', label: 'Eyebrow', kind: 'text' },
        { key: 'heading', label: 'Heading (H2)', kind: 'text' },
        { key: 'lead', label: 'Lead paragraph', kind: 'textarea', rows: 4 },
        { key: 'path', label: 'Service page', kind: 'route' },
        { key: 'projects', label: 'Project galleries', kind: 'tags', optional: true, hint: 'Gallery keys from the website code.' },
      ] },
      { title: 'Items', fields: [
        { key: 'items', label: 'Items', kind: 'list', itemLabel: 'Item', summaryKey: 'heading', itemFields: [
          { key: 'heading', label: 'Heading (H3)', kind: 'text' },
          { key: 'body', label: 'Text', kind: 'textarea', rows: 4 },
          { key: 'links', label: 'Links', kind: 'links', optional: true },
        ] },
        { key: 'links', label: 'Links under the section', kind: 'links' },
      ] },
    ],
  },
  service_faqs: {
    rootList: { label: 'Questions', itemLabel: 'Question', summaryKey: 'q', itemFields: faqItem },
    groups: [],
  },
  page_seo: {
    seo: { title: 'title', description: 'description' },
    groups: [],
  },
};

// A new article starts from these values (the editor fills in the rest).
export function newArticle(categories, locations) {
  const today = new Date().toISOString().slice(0, 10);
  return {
    title: '', slug: '', category: categories[0]?.key ?? '', relatedService: 'wraps', seoTitle: '', metaDescription: '',
    excerpt: '', heroImageKey: '', publishDate: today, updatedDate: today, featured: false, intro: '',
    sections: [{ heading: '', body: [''] }], faqs: [], relatedArticles: [], relatedGeo: locations[0]?.key ?? 'dubai',
  };
}
