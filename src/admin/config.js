// Admin settings, read at build time from .env.admin.local (git-ignored; see
// .env.example) or the Netlify build environment. All values are public by
// design: the Supabase anon key and the Clerk publishable key identify the
// projects, and the database only answers a signed-in, MFA-verified member.
//
// Sign-in: Supabase Auth (email + password + authenticator app) unless a
// Clerk publishable key is set, in which case Clerk is used as before.
// VITE_CMS_AUTH=supabase forces Supabase Auth even with a Clerk key.
export const CONFIG = {
  supabaseUrl: (import.meta.env.VITE_CMS_SUPABASE_URL ?? '').replace(/\/$/, ''),
  anonKey: import.meta.env.VITE_CMS_SUPABASE_ANON_KEY ?? '',
  clerkKey: import.meta.env.VITE_CLERK_PUBLISHABLE_KEY ?? '',
  authMode: import.meta.env.VITE_CMS_AUTH !== 'supabase' && import.meta.env.VITE_CLERK_PUBLISHABLE_KEY ? 'clerk' : 'supabase',
  // Local testing only: a stand-in sign-in for the local test database. It is
  // behind import.meta.env.DEV, so production builds do not contain it at all.
  testAuth: import.meta.env.DEV && import.meta.env.VITE_CMS_TEST_AUTH === '1',
  siteUrl: 'https://wraptorsdubai.com',
};

export const CONFIGURED = Boolean(CONFIG.supabaseUrl && CONFIG.anonKey);
