# CMS setup: one database, one website

One CMS, one database, one website:

| | |
|---|---|
| Website | the existing Netlify site `wraptorsdubai` (wraptorsdubai.com) |
| Supabase project | `wraptors-dubai-cms-staging` (ref `xpyorajhrshmgovpttom`). The name is historical: it is **the** CMS database. There is no second project. |
| Clerk | development instance until go-live; then the application's **production** instance (tied to wraptorsdubai.com). Supabase trusts exactly one of them at a time (section 3). |
| Credentials on your machine | `.env.cms.local` |

State (2026-12-01): all eight migrations are applied, the content is
seeded (publication 2, 101 records, identical to the content the site is
built from), the `cms-media` bucket is in place, and the first admin is a
member, with MFA. Testing without touching this database uses the local
stand-ins (`npm run test:cms-db`, `test:cms-publish`, `cms:local`).

On the live site, the production guard (`publishing.md`) refuses any other
Supabase project and any Clerk development key before anything is built or
published. The local scripts refuse a `.env.cms.local` that points at any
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
this database with the Clerk development instance; it stops working at the
Clerk switch (section 3), after which the admin is used on
wraptorsdubai.com/admin/.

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

## 2. Clerk

One Clerk application, "Wraptors Dubai CMS", with two instances:
- **Development** (in use now): works on any address. Invitation-only, MFA
  required. Turn social sign-in (Google) off.
- **Production** (go-live): tied to wraptorsdubai.com through the DNS
  records Clerk lists (added in Netlify DNS). It only works on
  wraptorsdubai.com. MFA on a production instance needs Clerk's Pro plan.

Settings for the production instance, matching development:
1. Sign-in: email + password only, no social sign-in.
2. User & authentication > Restrictions: sign-up mode *Restricted*.
3. User & authentication > Multi-factor: **Authenticator application
   (TOTP)** and **Backup codes** on, **Require multi-factor
   authentication** on. The database also refuses any session without a
   verified second factor.
4. dashboard.clerk.com/setup/supabase, production instance selected:
   activate (adds the `role: authenticated` claim) and copy its **Clerk
   domain** (`https://clerk.wraptorsdubai.com`).

## 3. The Clerk switch (go-live, in one sitting)

Supabase trusts one Clerk instance. Switching it from development to
production is what moves the CMS to production sign-in:

1. Invite yourself (and later Sammy) in the **production** instance; set a
   password and the authenticator app; copy the new `user_…` id. User ids
   are per instance, so the development id doesn't carry over.
2. Add the production id while the development one still works:
   `node scripts/cms-users.mjs add user_xxxxxxxx --role admin --label "Your name" --yes`
3. Supabase > Authentication > Sign In / Providers > Third-Party Auth >
   Clerk: change the domain to the production Clerk domain. From now on
   development sign-ins are refused by the database.
4. Netlify: `VITE_CLERK_PUBLISHABLE_KEY` = the `pk_live_…` key (see
   `publishing.md`), then deploy.
5. Check: sign in at wraptorsdubai.com/admin/, open a record, save nothing.
6. Remove the development id: `node scripts/cms-users.mjs list`, then
   `remove user_… --yes`.

Rollback: point Supabase's Clerk provider back at the development domain.
The development id stays a member until step 6, so this restores access.

## 4. Credentials file on your machine

`.env.cms.local` in the project root (see `.env.example`):

```
SUPABASE_URL=https://xpyorajhrshmgovpttom.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<legacy service_role key>
CLERK_SECRET_KEY=<optional: the Clerk instance's secret key>
```

`git check-ignore -v .env.cms.local` must print the `*.local` rule.

## 5. Users

```
node scripts/cms-users.mjs list
node scripts/cms-users.mjs add user_yyyyyyyy --role seo_editor --label "SEO specialist"         # dry run
node scripts/cms-users.mjs add user_yyyyyyyy --role seo_editor --label "SEO specialist" --yes   # applies
```

Invite the person in the Clerk instance Supabase currently trusts; they set
up their own authenticator app at first sign-in. Other commands are
`set-role`, `deactivate`, `activate` and `remove` (see the top of
`scripts/cms-users.mjs`). The database refuses to demote, deactivate or
remove the last active admin.

## 6. Seed (done)

`node scripts/cms-seed.mjs` (dry run) compares the content in the code with
the CMS and changes nothing. It never overwrites a record that differs; it
lists it as "different content". Records edited in the CMS appear there,
which is expected.

## 7. Netlify

On the existing `wraptorsdubai` site only: see `publishing.md` for the build
hook, deploy notifications, deploy-event secret and environment variables.

## Checking the database rules

```
npm run test:cms-db
```

This runs every migration on a throwaway in-memory Postgres, loads the real
site content and checks the whole permission matrix, MFA enforcement,
publishing, export, restore and media rules. No network, no real project.
