# CMS setup: production, with staging for testing

One CMS publishes to one website, the existing Netlify site `wraptorsdubai`
(wraptorsdubai.com). A second, fully separate environment exists only for
testing on your machine and is never connected to Netlify:

| | Production | Staging (local testing only) |
|---|---|---|
| Website | the existing Netlify site `wraptorsdubai` (wraptorsdubai.com) | none: local admin and builds only |
| Supabase project | its own project, e.g. `wraptors-dubai-cms-production` | its own project (`wraptors-dubai-cms-staging`, set up 2026-11-29) |
| Clerk | the application's **production** instance (tied to wraptorsdubai.com) | the same application's **development** instance |
| Credentials on your machine | `.env.cms.production.local` | `.env.cms.staging.local` |

Both databases are seeded from the same original website content. Each
Supabase project trusts only its own Clerk instance, so a key wired to the
wrong environment is refused rather than reaching the other database. On
the live site, the production guard (`publishing.md`) also refuses any
staging Supabase value or Clerk development key before anything is built
or published.

The public site doesn't use Supabase or Clerk at runtime: it is built from
the CMS content, and a failed build leaves the previous website live.

## Where each credential lives

Secrets never go into chat, git, or a `VITE_` variable.

| Credential | Secret? | Your machine | Netlify site `wraptorsdubai` (Production context only) |
|---|---|---|---|
| Supabase project URL | no | `SUPABASE_URL` in `.env.cms.<env>.local` | `CMS_SUPABASE_URL`, `VITE_CMS_SUPABASE_URL` (production project) |
| Supabase **anon** key (legacy) | no | not needed | `CMS_SUPABASE_ANON_KEY`, `VITE_CMS_SUPABASE_ANON_KEY` (production) |
| Supabase **service_role** key (legacy) | **yes** | `SUPABASE_SERVICE_ROLE_KEY` in `.env.cms.<env>.local` | **never** |
| Supabase database password | **yes** | password manager only | – |
| Clerk publishable key | no | not needed | `VITE_CLERK_PUBLISHABLE_KEY` = production key (`pk_live_…`) |
| Clerk secret key | **yes** | `CLERK_SECRET_KEY` in `.env.cms.<env>.local` (optional) | **never** |
| Netlify build hook URL | **yes** | – | `NETLIFY_BUILD_HOOK_URL` |
| Deploy notification JWS secret | **yes** | – | `CMS_NETLIFY_WEBHOOK_SECRET` |
| Deploy-event secret | **yes** | written once to `cms-deploy-secret.production.local`, then deleted | `CMS_DEPLOY_EVENT_SECRET` (from the production database) |

Every `*.local` file is git-ignored. The local scripts read only the file
for the environment named with `--target staging|production`, never the
shell environment, and print which project they're working on first.

The exact Netlify steps are in `publishing.md`.

## 1. Supabase project (once per environment)

1. **Create the project.** Create a **new** project for the environment;
   never reuse another client's project, or the other environment's.
   - Production: the Free plan pauses a project after a week without
     use. While paused, publishing and any push to `main` fail safely
     (the live website stays as it was) until you resume it in the
     dashboard. Free also has no restorable backups. Pro removes both.
   - Staging can stay on the Free plan.
2. **Run the migrations.** Open the SQL editor and run **all eight** files
   in `supabase/migrations/`, one at a time, **in this order**:
   1. `20261128120000_cms_access.sql`
   2. `20261128120100_cms_content.sql`
   3. `20261128120200_cms_operations.sql`
   4. `20261128120300_cms_storage_grants.sql`
   5. `20261128120400_cms_seed_export.sql`
   6. `20261128120500_cms_admin_reads.sql`
   7. `20261129090000_cms_publishing.sql`
   8. `20261130090000_cms_service_pages.sql` (the service page editor)

   A project that already has the first seven (staging, seeded on
   2026-11-29) only needs number 8, followed by the seed again (section 6):
   it adds just the 11 service pages and changes nothing else.

   If one fails, stop and don't run the rest.
3. **Check Storage.** There should be a public bucket `cms-media` with a
   10 MB limit and the types image/jpeg, image/png and image/webp.
4. **Find the keys.** Project Settings > API Keys > **Legacy API keys**:
   the **anon** key and the **service_role** key. Use these, not the
   newer `sb_publishable_…` / `sb_secret_…` keys: the CMS sends the key as
   a Bearer token, which the new keys don't support. Leave legacy keys
   enabled. Also note the project URL.

## 2. Clerk instance (once per environment)

One Clerk application, "Wraptors Dubai CMS", has two instances:
- **Development**: works on any address (localhost, drafts) and is used
  by staging. Set up 2026-11-29: invitation-only, MFA required, linked to
  the staging Supabase project.
- **Production**: tied to wraptorsdubai.com through DNS records Clerk
  lists (in Netlify DNS), and created at go-live. It only works on
  wraptorsdubai.com, so production sign-in can first be tried on the live
  `/admin/`. MFA on a production instance needs Clerk's Pro plan.

Users and settings are separate per instance, so do every step below on
each.

1. **Sign-in method:** email + password only. Turn social sign-in (such
   as Google) off.
2. **Restrict sign-ups.** User & authentication > Restrictions: sign-up mode
   *Restricted* (invitations only).
3. **Require MFA.** User & authentication > Multi-factor:
   - enable **Authenticator application (TOTP)** and **Backup codes**
   - turn on **Require multi-factor authentication**

   The database also refuses any session without a verified second factor,
   so this cannot be bypassed.
4. **Connect with Supabase.** Open dashboard.clerk.com/setup/supabase,
   with the right instance selected, and activate it. This adds the
   `role: authenticated` claim. Copy the **Clerk domain** it shows; each
   instance has its own.

## 3. Link the Supabase project to its Clerk instance

In the environment's Supabase project, go to Authentication > Sign In /
Providers > Third-Party Auth > Add provider > **Clerk**, and paste **that
environment's** Clerk domain.
- Staging project ↔ development instance.
- Production project ↔ production instance.

## 4. Credentials file on your machine

In the project root, create `.env.cms.staging.local` or
`.env.cms.production.local` (see `.env.example`) with that environment's
values:

```
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<legacy service_role key>
CLERK_SECRET_KEY=<optional: that instance's secret key>
```

Then check that git ignores it:

```
git check-ignore -v .env.cms.staging.local
```

It should print the `*.local` rule. If nothing prints, stop and don't
continue.

## 5. First admin (once per environment)

The examples use `--target staging`; for production use `--target production`.

User ids differ between Clerk instances, so this is done separately for each.

1. In the instance, invite yourself (Users > Invite). Accept, set a password
   and set up the authenticator app.
2. Copy your user id from Users (it starts with `user_`).
3. Add yourself. The first command is a dry run; `--yes` applies it:

   ```
   node scripts/cms-users.mjs add user_xxxxxxxx --role admin --label "Your name" --target staging
   node scripts/cms-users.mjs add user_xxxxxxxx --role admin --label "Your name" --target staging --yes
   node scripts/cms-users.mjs list --target staging
   ```

## 6. Seed the content (once per environment)

The examples use `--target staging`; for production use `--target production`.

Both databases start from the same original content: the content in the
code being deployed, plus the 15 legacy redirects from `public/_redirects`.
Seed production right before go-live, from the exact commit being
deployed.

```
node scripts/cms-seed.mjs --target staging          # dry run: validates and reports
node scripts/cms-seed.mjs --target staging --yes    # imports, as publication 1
node scripts/cms-seed.mjs --target staging          # again: should report "0 to import"
```

After migration 8 on an already-seeded project, run the same three
commands: the dry run should report "11 to import" (the service pages);
any record edited in the CMS since the first seed is listed as a conflict
and left untouched. `--yes` adds the service pages as one new publication.
Existing records, including edits made in the CMS, are never overwritten.

## 7. More users (the SEO specialist)

Invite them in the right Clerk instance (production for the live CMS),
let them set up their own authenticator app at first sign-in, then:

```
node scripts/cms-users.mjs add user_yyyyyyyy --role seo_editor --label "SEO specialist" --target production
node scripts/cms-users.mjs add user_yyyyyyyy --role seo_editor --label "SEO specialist" --target production --yes
```

Other commands are `list`, `set-role`, `deactivate`, `activate` and
`remove` (see the top of `scripts/cms-users.mjs`), always with `--target`.
The database refuses to demote, deactivate or remove the last active admin.

## 8. Netlify

Production only, on the existing `wraptorsdubai` site: see `publishing.md`
for the build hook, deploy notifications, deploy-event secret and
environment variables. Staging is never configured on Netlify.

## Checking the database rules

```
npm run test:cms-db
```

This runs every migration on a throwaway in-memory Postgres, loads the real
site content and checks the whole permission matrix, MFA enforcement,
publishing, export, restore and media rules. No network, no real project.
