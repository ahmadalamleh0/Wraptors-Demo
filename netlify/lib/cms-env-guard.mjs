// Production guard: the live site (wraptorsdubai.com) may only ever use THE
// Wraptors CMS database (one Supabase project; there is no separate staging
// database), signing in with Supabase Auth or a Clerk production instance.
// Used by the build (scripts/cms-export.mjs, the first build step, so nothing
// is built) and by both CMS functions (so nothing is published). It reports
// variable NAMES only, never values.
//
// Refused on the live site:
//   * any Supabase project other than CMS_SUPABASE_REF, or a URL that isn't
//     a plain https://<ref>.supabase.co project address;
//   * build and admin pointing at different Supabase projects;
//   * an anon key of another project, or a key that isn't an anon key
//     (a service_role key in a VITE_ variable would be published);
//   * a Clerk key, if one is set, that isn't a production key (pk_live_) for
//     wraptorsdubai.com. Without one the admin signs in with Supabase Auth;
//   * CMS_SITE_URL pointing anywhere but the live site; SITE_NOINDEX=1.
// The project ref isn't a secret: it is in every admin bundle.
export const LIVE_HOST = 'wraptorsdubai.com';
export const LIVE_SITE_NAME = 'wraptorsdubai';
export const CMS_SUPABASE_REF = 'xpyorajhrshmgovpttom'; // Supabase project "wraptors-dubai-cms-staging"

export const refFromUrl = (url) => /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(url ?? '')?.[1] ?? null;

function jwtClaims(key) {
  try { return JSON.parse(Buffer.from(String(key).split('.')[1], 'base64url').toString('utf8')); } catch { return null; }
}

// Clerk publishable keys are pk_<live|test>_<base64 of "<frontend API host>$">.
function clerkHost(pk) {
  try { return Buffer.from(String(pk).split('_')[2], 'base64').toString('utf8').replace(/\$$/, ''); } catch { return ''; }
}

const isLiveHost = (url) => {
  try { const h = new URL(url).hostname; return h === LIVE_HOST || h === `www.${LIVE_HOST}`; } catch { return false; }
};

// Is this the live site? Builds: Netlify's SITE_NAME / URL. Functions: the
// function context's site.
export function isLiveSite({ siteName, url } = {}) {
  return siteName === LIVE_SITE_NAME || isLiveHost(url);
}

// `get(name)` reads a variable. `scope` 'build' also checks the admin's VITE_
// values (they're only read at build time); 'functions' checks what the
// functions use.
export function liveCmsProblems(get, scope = 'build') {
  const problems = [];
  const url = get('CMS_SUPABASE_URL');
  const ref = refFromUrl(url);
  if (!ref) problems.push('CMS_SUPABASE_URL is missing or not a https://<project>.supabase.co address.');
  else if (ref !== CMS_SUPABASE_REF) problems.push('CMS_SUPABASE_URL is not the Wraptors CMS Supabase project.');

  const anonNames = scope === 'build' ? ['CMS_SUPABASE_ANON_KEY', 'VITE_CMS_SUPABASE_ANON_KEY'] : ['CMS_SUPABASE_ANON_KEY'];
  for (const name of anonNames) {
    const claims = jwtClaims(get(name));
    if (!claims) problems.push(`${name} is missing or not a Supabase legacy anon key.`);
    else if (claims.role !== 'anon') problems.push(`${name} is not an anon key (role "${claims.role}").`);
    else if (claims.ref !== CMS_SUPABASE_REF) problems.push(`${name} is not a key of the Wraptors CMS Supabase project.`);
  }

  if (scope === 'build') {
    if ((get('VITE_CMS_SUPABASE_URL') ?? '').replace(/\/$/, '') !== (url ?? '').replace(/\/$/, '')) {
      problems.push('VITE_CMS_SUPABASE_URL differs from CMS_SUPABASE_URL (the admin and the build must use the same project).');
    }
    const pk = get('VITE_CLERK_PUBLISHABLE_KEY') ?? '';
    if (pk && !pk.startsWith('pk_live_')) problems.push('VITE_CLERK_PUBLISHABLE_KEY is not a Clerk PRODUCTION key (pk_live_).');
    else if (pk && !clerkHost(pk).endsWith(`.${LIVE_HOST}`)) problems.push(`VITE_CLERK_PUBLISHABLE_KEY is a production key for another domain, not ${LIVE_HOST}.`);
    if (get('SITE_NOINDEX') === '1') problems.push('SITE_NOINDEX=1 would take the live site out of search.');
  }

  const siteUrl = get('CMS_SITE_URL');
  if (siteUrl && !isLiveHost(siteUrl)) problems.push(`CMS_SITE_URL points away from ${LIVE_HOST}.`);
  return problems;
}
