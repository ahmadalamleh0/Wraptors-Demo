# Publishing (Phase 5)

```
Admin "Publish"  ──POST /api/cms-publish (Clerk token)──►  Netlify function cms-publish
                                                            │ 1. database: role, MFA, queue (cms_request_publish …)
                                                            │ 2. only if accepted: POST build hook (secret, server only)
Netlify build:  cms-export (newest publication) → vite build → admin build → prerender → cms-postbuild (writes /cms-build.json)
Netlify deploy notifications ──signed──► /api/cms-deploy-event
                                          │ records building / succeeded / failed in the database
                                          │ on success: checks the live /cms-build.json → "Published and live"
                                          └ starts the one queued follow-up build, if any
```

## Guarantees and how they are met

| Requirement | How |
|---|---|
| Build trigger and secrets server-side | Hook URL and both secrets exist only in Netlify Function environment variables. Checked: none of them, nor any `service_role` text, is in `dist/`. |
| Permissions at the endpoint | The function passes the caller's own token to the database, which re-checks role, MFA, and a fresh second factor for admin restores. No token 401; non-member, no MFA or wrong role 403. |
| Only published content is built | The build exports the newest publication's manifest (immutable revisions); drafts are never read. |
| Accurate status, including failures | Netlify's signed deploy notifications drive the status. A hook that cannot be called is recorded as failed at once. A build that never reports back counts as failed after 45 minutes (`stale_build_minutes`). |
| A failed publish never replaces the live site | Netlify publishes only successful builds, and every build step is chained, so any failure (export, validation, Vite, prerender, link check) stops the build. The CMS shows "Build failed (website unchanged)" and offers "Rebuild the site". |
| Repeated and concurrent requests | One build at a time. Later publishes wait as "queued" and fold into one follow-up build; a repeated click publishes nothing. Database transactions are serialised with an advisory lock. |
| Proof it went live | Each build writes `/cms-build.json` with its publication number; after a successful deploy the function reads it from the live site before saying "Published and live". |

## Netlify setup (per site; nothing here is done yet)

There are two Netlify sites, each wired to its own database and Clerk
instance (see `setup.md`):
- the **staging site**, a separate site, set up first for the real tests
- the **production site**, the existing wraptorsdubai.com site, set up at
  go-live

Every value below is the site's **own**: never copy a staging value to
production or the other way round.

Publishing only completes for a site's **production** deploys:
- `cms-deploy-event` ignores any other deploy context
- a build hook builds a branch, never a deploy preview

The staging site therefore builds the branch under test as its production
branch, so the whole loop runs for real without touching wraptorsdubai.com.

1. **Build settings**:
   - build command `npm run build`
   - publish directory `dist`

   Functions are found in `netlify/functions` automatically. On the
   staging site, the production branch is the branch under test (now
   `cms/service-page-editor`).
2. **Build hook**: Site configuration > Build & deploy > Build hooks > Add
   build hook, on the site's production branch. Copy the URL straight into
   step 5; it is a secret.
3. **Deploy notifications.**
   - Make a long random secret in your own terminal:
     `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`
   - Site configuration > Notifications > Deploy notifications > Add
     notification > HTTP POST request, three times: "Deploy started",
     "Deploy succeeded", "Deploy failed".
   - URL: `https://<site address>/api/cms-deploy-event`. For staging that's
     the staging site's address; for production,
     `https://wraptorsdubai.com/api/cms-deploy-event`.
   - JWS secret token: that random secret.
4. **Deploy secret** (with that environment's database):
   - Run `node scripts/cms-users.mjs set-deploy-secret --target staging --yes`
     (or `--target production`). It stores only a hash in that database and
     writes the secret to `cms-deploy-secret.<target>.local`, without
     printing it.
   - After step 5, delete the file.
5. **Environment variables** (Site configuration > Environment variables).
   Use the **Production** deploy context for every variable:
   - on the production site, a deploy preview then has no build hook and
     can never start a live build
   - on the staging site, it keeps both sites set up the same way

   Mark the three secrets "Contains secret values".

   Scopes: limiting a variable to "Functions only" needs Netlify Pro. On
   the current Personal plan every variable reaches builds and functions
   alike. That is acceptable: the build runs only this repository's code,
   Vite puts only `VITE_` variables into the site, and Netlify's secret
   scanning plus our own `dist/` check would catch a leak. With Pro, set
   the scopes below.

   | Name | Value | Scopes | Secret |
   |---|---|---|---|
   | `NETLIFY_BUILD_HOOK_URL` | this site's build hook (step 2) | **Functions only** | yes |
   | `CMS_NETLIFY_WEBHOOK_SECRET` | this site's JWS secret (step 3) | **Functions only** | yes |
   | `CMS_DEPLOY_EVENT_SECRET` | this database's deploy secret (step 4) | **Functions only** | yes |
   | `CMS_SUPABASE_URL` | this environment's project URL | Builds + Functions | no |
   | `CMS_SUPABASE_ANON_KEY` | this environment's legacy anon key | Builds + Functions | no |
   | `VITE_CMS_SUPABASE_URL` | same as `CMS_SUPABASE_URL` | Builds | no |
   | `VITE_CMS_SUPABASE_ANON_KEY` | same as `CMS_SUPABASE_ANON_KEY` | Builds | no |
   | `VITE_CLERK_PUBLISHABLE_KEY` | this environment's Clerk publishable key (staging: development `pk_test_…`; production: `pk_live_…`) | Builds | no |
   | `CMS_SITE_URL` | **staging only**: the staging site's address | Functions | no |
   | `SITE_NOINDEX` | **staging only**: `1`. Every page gets `noindex, nofollow`, GA4 is left out, the sitemap is empty. Never set it on the production site. | Builds | no |

   Never add `SUPABASE_SERVICE_ROLE_KEY` or `CLERK_SECRET_KEY` to Netlify.
6. **Publishing settings:** keep **auto publishing on** and deploys
   **unlocked**. Locked deploys would hold back successful builds; the CMS
   would then show "Deployed, checking the live site" and never
   "Published and live".

## Testing locally

```
npm run test:cms-publish      # starts both stand-ins itself; 15 checks
```

Or by hand, with the admin: `npm run cms:local`, `npm run cms:netlify`,
`npm run admin:dev`. The Netlify stand-in runs the real functions, a build
hook, sequential builds that run the real export from the local database,
and signed deploy notifications. `POST http://localhost:54998/__sim` with
`{"next": "fail-build" | "db-down" | "hook-down" | "interrupt" | "slow"}`
makes the next build misbehave.
