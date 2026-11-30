// The content types the admin manages, in navigation order.
export const TYPES = {
  service_page: { label: 'Service pages', singular: 'service page', nav: 'Service pages', canCreate: 'none', previewable: true,
    description: 'The 11 service pages at /services/…: hero, every section, headings, copy and image alt text, with each page’s FAQs, "in Dubai" section and SEO in one place.' },
  article: { label: 'Articles', singular: 'article', nav: 'Articles', canCreate: 'editor', previewable: true,
    description: 'Learn articles at /learn/…' },
  article_category: { label: 'Article categories', singular: 'category', nav: 'Categories', canCreate: 'admin', previewable: true,
    description: 'The four Learn categories at /learn/category/…' },
  location: { label: 'Locations', singular: 'location', nav: 'Locations', canCreate: 'admin', previewable: true,
    description: 'Area pages at /areas/…' },
  focus_page: { label: 'Focus service pages', singular: 'focus page', nav: 'Focus pages', canCreate: 'admin', previewable: true,
    description: 'Chrome delete and the vehicle pages at /services/…' },
  service_details: { label: 'Service "in Dubai" sections', singular: 'section', nav: 'Service sections', canCreate: 'none', previewable: true,
    description: 'The detail section near the end of the five core service pages.' },
  service_faqs: { label: 'Service FAQs', singular: 'FAQ list', nav: 'Service FAQs', canCreate: 'none', previewable: true,
    description: 'The FAQ section of each service page.' },
  page_seo: { label: 'Page SEO', singular: 'page', nav: 'Page SEO', canCreate: 'none', previewable: false,
    description: 'Title and description of the fixed service and site pages. Homepage SEO stays in the website code.' },
};

export const SERVICE_LABELS = {
  wraps: 'Car Wrapping', ppf: 'Paint Protection Film', ceramic: 'Ceramic Coating', tint: 'Window Tint',
  starlight: 'Starlight Headliner', commercial: 'Commercial Wrapping', 'custom-builds': 'Custom Builds',
  detailing: 'Detailing', 'custom-interiors': 'Custom Interiors', 'stripes-decals': 'Stripes & Decals',
  'caliper-painting': 'Caliper Painting', 'wheel-painting': 'Wheel Painting', multiple: 'Multiple services',
};

export const FIXED_ROUTES = ['/', '/about/', '/book/', '/franchise/', '/learn/',
  '/services/wraps/', '/services/ceramic/', '/services/tint/', '/services/starlight/', '/services/ppf/',
  '/services/custom-builds/', '/services/detailing/', '/services/custom-interiors/', '/services/stripes-decals/',
  '/services/caliper-painting/', '/services/wheel-painting/'];

export const ROUTE_PREFIX = { service_page: '/services/', article: '/learn/', article_category: '/learn/category/', location: '/areas/', focus_page: '/services/' };
