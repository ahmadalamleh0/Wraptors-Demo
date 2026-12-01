# The CMS admin (Phase 4)

A separate app at `https://wraptorsdubai.com/admin/`, built after the public
site into `dist/admin/`. Every protected screen asks the database who you are
first; the database checks the role and two-step verification on every call.

## Try it locally (no accounts needed)

Two terminals:

```
npm run cms:local     # local stand-in for Supabase, real migrations + real content, in memory
npm run admin:dev     # http://localhost:5175/admin/
```

`.env.admin.local` (git-ignored) points the admin at the stand-in and turns
on the local test sign-in (pick admin, SEO editor, editor without MFA, or a
non-member). The test sign-in only exists in development builds; production
builds contain the real sign-in only (Supabase Auth, or Clerk while a Clerk
key is set). Restart `cms:local` to reset the data.

Browser tests: `node supabase/tests/admin.e2e.mjs` (with both running).
Database tests: `npm run test:cms-db`.

## Build settings (Netlify, when the CMS goes live)

Builds scope:

| Variable | Value |
|---|---|
| `VITE_CMS_SUPABASE_URL` | Supabase project URL |
| `VITE_CMS_SUPABASE_ANON_KEY` | Supabase anon / publishable key |
| `VITE_CLERK_PUBLISHABLE_KEY` | **Leave unset** for Supabase Auth sign-in (the plan). If set, Clerk is used instead; on wraptorsdubai.com it must be a `pk_live_` key |
| `CMS_SUPABASE_URL`, `CMS_SUPABASE_ANON_KEY` | same two Supabase values, for the build export (build.md) |

All of these are public by design. No secret goes into a `VITE_` variable.
Without them the admin shows "The CMS is not configured".

## Signing in (Supabase Auth)

Email + password, then a 6-digit code from an authenticator app. The first
time (from an invitation link) the person chooses a password and sets up the
authenticator by scanning a QR code. **Account** (bottom left) adds a second
authenticator or changes the password. A destructive action more than 10
minutes after the last code asks for a new code first.

No email is sent by Supabase: invitations and password resets are one-time
links made with `scripts/cms-users.mjs invite` / `reset-password` (see
setup.md) and passed on privately.

## What each role sees and can do

| | Administrator | SEO editor |
|---|---|---|
| Dashboard, activity, all content lists | ✓ | ✓ (other members shown as their role) |
| Service pages (all 11): hero, every section's headings, copy and photo alt text; add, move and remove text sections, statements and process steps; preview (see service-pages.md) | ✓ | ✓ |
| Service pages: hide or show a built-in section | ✓ | ✗ |
| Articles: create, edit, change URL, preview | ✓ | ✓ |
| Archive an article | ✓ | ✗ |
| `noindex` (articles, locations, focus pages); unpublish a focus page | ✓ | ✗ (read-only; publishing a hidden focus page is allowed) |
| Locations, focus pages, service sections | everything | content and SEO; slugs, studio flag, homepage order, parent page, hero media, project galleries are locked |
| Service FAQs | add, edit, remove, reorder | add, edit, reorder |
| Page SEO (15 fixed pages) | ✓ | ✓ |
| Redirects | everything (legacy ones ask for the second factor again) | add, edit, turn off, archive, only to wraptorsdubai.com addresses; legacy ones read-only |
| Media | upload, alt text, delete unused | upload, alt text |
| Publish | ✓, no limit | ✓ after a confirmation (Netlify credits), at most **2 publish deployments per calendar day** (Asia/Dubai; failed builds don't count), and only their own changes: "Publish all" leaves other people's unpublished work for an administrator |
| Rebuild the site | ✓ | ✗ |
| Version history: compare | ✓ | ✓ |
| Restore a version, put one back live, restore the whole site, delete | ✓ (second factor within 10 minutes) | ✗ |

Locked fields are shown read-only with "admin only"; the database enforces
the same rules, so they cannot be bypassed.

## Safeguards (verified in the production build)

- Not in the public service worker's precache; `/admin` never served the
  homepage shell (`navigateFallbackDenylist`).
- No Google Analytics code, no test sign-in code, no secrets in `dist/admin/`.
- `noindex, nofollow` in the HTML and as `X-Robots-Tag`; never in the sitemap.
- `/admin/*` rewrite and headers added to `_redirects` / `_headers`; no other
  line in either file changes.
- Preview renders the real page components inside an isolated frame with the
  unsaved draft; nothing is stored or published by previewing.

## Publishing

In this phase "Publish" records the publication in the database. The build
trigger (the Netlify function that holds the build hook) and live build status
come in Phase 5; until then the local admin reports "Recorded as published".
