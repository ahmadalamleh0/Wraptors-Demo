// Admin settings, read at build time from .env.admin.local (git-ignored; see
// .env.example) or the Netlify build environment. All three values are public
// by design: the Supabase anon key and the Clerk publishable key identify the
// projects, and the database only answers a signed-in, MFA-verified member.
export const CONFIG = {
  supabaseUrl: (import.meta.env.VITE_CMS_SUPABASE_URL ?? '').replace(/\/$/, ''),
  anonKey: import.meta.env.VITE_CMS_SUPABASE_ANON_KEY ?? '',
  clerkKey: import.meta.env.VITE_CLERK_PUBLISHABLE_KEY ?? '',
  // Local testing only: a stand-in sign-in for the local test database. It is
  // behind import.meta.env.DEV, so production builds do not contain it at all.
  testAuth: import.meta.env.DEV && import.meta.env.VITE_CMS_TEST_AUTH === '1',
  siteUrl: 'https://wraptorsdubai.com',
};

export const CONFIGURED = Boolean(CONFIG.supabaseUrl && CONFIG.anonKey && (CONFIG.clerkKey || CONFIG.testAuth));
