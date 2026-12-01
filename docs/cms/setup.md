# CMS setup: one database, one website

One CMS, one database, one website:

| | |
|---|---|
| Website | the existing Netlify site `wraptorsdubai` (wraptorsdubai.com) |
| Supabase project | `wraptors-dubai-cms-staging` (ref `xpyorajhrshmgovpttom`). The name is historical: it is **the** CMS database. There is no second project. |
| Sign-in | **Supabase Auth** in the same project: email + password + authenticator app (TOTP), free on every plan. Clerk (development instance) keeps working alongside until it is removed (section 3). |
| Credentials on your machine | `.env.cms.local` |

State (2026-12-01): all eight migrations are applied, the content is
seeded (publication 2, 101 records, identical to the content the site is
built from), the `cms-media` bucket is in place, and the first admin is a
member, with MFA. Testing without touching this database uses the local
stand-ins (`npm run test:cms-db`, `test:cms-publish`, `cms:local`).

On the live site, the production guard (`publishing.md`) refuses any other
Supabase project, and any Clerk key that isn't a production key, before
anything is built or published. The local scripts refuse a `.env.cms.local` that points at any
other project.

The public site doesn't use Supabase or Clerk at runtime: it is built from
the CMS content, and a failed build leaves the previous website live.

## Drafts, publishing and history in one database

- Editing changes only the record's working copy (a draft). The website is
  built from the newest **publication**, a fixed list of record versions,
  never from drafts. Pending changes are listed in the admin and go live
  only when someone publishes.
- Every save, publish, restore and user change is in the audit log, which
  can't be rewritten. Earlier test activity stays in it as history.
- **One database means no separate place to rehearse.** A change saved here
  is a real draft, and a publish here is a real publish. Try anything risky
  on the local stand-ins first. Before the first live publish, open
  *Pending changes* and restore or finish any test edits; the tint service
  page had an unpublished edit on 2026-12-01.
- The Supabase Free plan pauses the project after a week without use and
  has no restorable backups. While paused, publishing and any push to
  `main` fail safely (the live website stays as it was) until you resume it
  in the dashboard. The content is also in git as the committed snapshot
  (`src/data/generated/`), so the website itself never depends on a
  backup.

## Where each credential lives

Secrets never go into chat, git, or a `VITE_` variable.

| Credential | Secret? | Your machine | Netlify site `wraptorsdubai` (Production context only) |
|---|---|---|---|
| Supabase project URL | no | `SUPABASE_URL` in `.env.cms.local` | `CMS_SUPABASE_URL`, `VITE_CMS_SUPABASE_URL` |
| Supabase **anon** key (legacy) | no | not needed | `CMS_SUPABASE_ANON_KEY`, `VITE_CMS_SUPABASE_ANON_KEY` |
| Supabase **service_role** key (legacy) | **yes** | `SUPABASE_SERVICE_ROLE_KEY` in `.env.cms.local` | **never** |
| Supabase database password | **yes** | password manager only | – |
| Clerk publishable key | no | not needed | `VITE_CLERK_PUBLISHABLE_KEY` = production key (`pk_live_…`) |
| Clerk secret key | **yes** | `CLERK_SECRET_KEY` in `.env.cms.local` (optional) | **never** |
| Netlify build hook URL | **yes** | – | `NETLIFY_BUILD_HOOK_URL` |
| Deploy notification JWS secret | **yes** | – | `CMS_NETLIFY_WEBHOOK_SECRET` |
| Deploy-event secret | **yes** | written once to `cms-deploy-secret.local`, then deleted | `CMS_DEPLOY_EVENT_SECRET` |

Every `*.local` file is git-ignored. The local scripts read only
`.env.cms.local`, never the shell environment, and print the project they
work on first. `.env.admin.staging.local` runs the admin locally against
this database with the Clerk development instance. Without a Clerk key the
local admin uses Supabase Auth instead.

The exact Netlify steps are in `publishing.md`.

## 1. Supabase project (done)

Kept for reference, should the database ever need rebuilding:
1. Run **all eight** files in `supabase/migrations/` in the SQL editor, one
   at a time, in this order, stopping at the first failure:
   1. `20261128120000_cms_access.sql`
   2. `20261128120100_cms_content.sql`
   3. `20261128120200_cms_operations.sql`
   4. `20261128120300_cms_storage_grants.sql`
   5. `20261128120400_cms_seed_export.sql`
   6. `20261128120500_cms_admin_reads.sql`
   7. `20261129090000_cms_publishing.sql`
   8. `20261130090000_cms_service_pages.sql`
2. Storage: a public bucket `cms-media`, 10 MB limit, image/jpeg,
   image/png and image/webp.
3. Keys: Project Settings > API Keys > **Legacy API keys** (anon and
   service_role). Not the newer `sb_publishable_…` / `sb_secret_…` keys:
   the CMS sends the key as a Bearer token, which they don't support. Leave
   legacy keys enabled.

## 2. Sign-in: Supabase Auth

Migration 9 (`20261201090000_cms_supabase_auth.sql`) lets the database
accept Supabase Auth sessions next to Clerk's, with the same rules. A
Supabase session only counts when, on the server:
- its token is `aal2` (the authenticator code was verified);
- the session still exists in `auth.sessions`, is `aal2`, unexpired, and
  belongs to the token's user, so signing out ends access at once;
- its `amr` claim has a `totp` entry: when the code was last entered,
  which drives the 10-minute rule for destructive actions.

The member list, roles, revocation and audit history are unchanged; members
are now Clerk ids (`user_…`) or Supabase Auth user ids (uuid).

Supabase dashboard settings (Authentication), all free:
1. **Sign In / Providers**: *Allow new users to sign up* **off**. Email
   provider on (password); other providers, phone and anonymous sign-ins
   off. *Confirm email* can stay on: invited users confirm by using the
   link.
2. **Multi-Factor**: *Authenticator app (TOTP)*: enrolment and
   verification enabled (the default on hosted projects). Phone MFA off
   (that one is paid).
3. **URL Configuration**: Site URL `https://wraptorsdubai.com/admin/`;
   redirect URLs `https://wraptorsdubai.com/admin/**` and, for local
   testing, `http://localhost:5175/admin/**`.
4. **Emails**: nothing to set up. The built-in email only reaches your
   Supabase team; the CMS doesn't use it (links are written to a file).

## 3. People

Sign-up is off, so invitations are the only way in:

```
node scripts/cms-users.mjs invite name@example.com --role seo_editor --label "SEO specialist"        # dry run
node scripts/cms-users.mjs invite name@example.com --role seo_editor --label "SEO specialist" --yes  # creates the account
```

`invite` creates the account, adds the membership and writes a one-time
link to `cms-link.local` (git-ignored, never printed). Open the file, send
the link privately, delete the file. It works once and expires after the
Supabase email OTP expiry (1 hour by default). The person chooses a
password, then scans the QR code with an authenticator app. Use
`--site http://localhost:5175` for a link to the local admin.

- Forgotten password: `reset-password <email> --yes` (link file again). Someone
  with an authenticator enters a code before choosing the new password.
- Lost authenticator: `reset-mfa <email> --yes`; they set up a new one at
  the next sign-in. Recommend everyone adds a second authenticator
  (Account > Add another authenticator).
- Cut access: `deactivate <email> --yes` (immediate), or `remove`.
- `list` shows every member with their email and authenticator status.

Clerk, while it is still connected: the existing Clerk members keep working
(`add`/`remove` with a `user_…` id). To remove Clerk later: Supabase >
Authentication > Third-Party Auth > remove Clerk (Clerk sessions stop at
once), then `remove` the `user_…` members, then drop `@clerk/react`.

## 4. Credentials file on your machine

`.env.cms.local` in the project root (see `.env.example`):

```
SUPABASE_URL=https://xpyorajhrshmgovpttom.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<legacy service_role key>
CLERK_SECRET_KEY=<optional, Clerk members only>
```

`git check-ignore -v .env.cms.local` must print the `*.local` rule.

## 5. Users

See section 3. All commands are listed at the top of
`scripts/cms-users.mjs`; every change is a dry run without `--yes`. The
database refuses to demote, deactivate or remove the last active admin.

## 6. Seed (done)

`node scripts/cms-seed.mjs` (dry run) compares the content in the code with
the CMS and changes nothing. It never overwrites a record that differs; it
lists it as "different content". Records edited in the CMS appear there,
which is expected.

## 7. Netlify

On the existing `wraptorsdubai` site only: see `publishing.md` for the build
hook, deploy notifications, deploy-event secret and environment variables.

## Checking sign-in for real

`npm run test:cms-auth-real` runs the whole Supabase Auth flow against a
**local** Supabase stack (Docker + `npx supabase start`, with sign-up off
and TOTP on): invite link, password, authenticator enrolment with real
codes, aal1 vs aal2, the 10-minute rule in real time (re-verification),
editor permissions, deactivation, sign-out, reset-mfa and reset-password.
It refuses any address that isn't localhost. See the top of the file.

## Checking the database rules

```
npm run test:cms-db
```

This runs every migration on a throwaway in-memory Postgres, loads the real
site content and checks the whole permission matrix, MFA enforcement,
publishing, export, restore and media rules. No network, no real project.
