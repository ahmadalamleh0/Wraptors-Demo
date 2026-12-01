# Publishing (Phase 5)

```
Admin "Publish"  ──POST /api/cms-publish (session token)──►  Netlify function cms-publish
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

## Netlify setup (the existing wraptorsdubai site; nothing here is done yet)

One CMS publishes to one website: the existing Netlify site `wraptorsdubai`
(wraptorsdubai.com), which builds `main` from GitHub. It is wired to the
one CMS Supabase project (`xpyorajhrshmgovpttom`) and the **production**
Clerk instance (`setup.md`). The Clerk development instance is never set
on Netlify.

Publishing only completes for **production** deploys:
- `cms-deploy-event` ignores any other deploy context
- the build hook builds `main`, never a deploy preview

Every CMS variable is set in the **Production** deploy context only, so
deploy previews and drafts build from the committed snapshot and can never
start a live build.

**Production guard.** On the live site, the build's first step and both
functions refuse to run with:
- any Supabase project other than the CMS project;
- a Clerk key, if one is set, that isn't a production (`pk_live_`) key for
  wraptorsdubai.com;
- build and admin pointing at different projects;
- an anon key that isn't an anon key of the same project;
- `SITE_NOINDEX=1`, or a `CMS_SITE_URL` that points elsewhere.

A refused build stops before anything is built, so the live website stays
as it was. A refused function publishes nothing. See
`netlify/lib/cms-env-guard.mjs`; tests: `npm run test:cms-guard`.

Do these steps after migration 9 and the Supabase Auth settings (`setup.md` section 2) and once the
release commit is verified, before `main` moves to that commit. Until then the
live code doesn't use any of them.

1. **Build settings** (unchanged): build command `npm run build`, publish
   directory `dist`, production branch `main`. Functions are found in
   `netlify/functions` automatically.
2. **Build hook**: Site configuration > Build & deploy > Build hooks > Add
   build hook, branch `main`. Copy the URL straight into step 5; it is a
   secret.
3. **Deploy notifications.**
   - Make a long random secret in your own terminal:
     `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`
   - Site configuration > Notifications > Deploy notifications > Add
     notification > HTTP POST request, three times: "Deploy started",
     "Deploy succeeded", "Deploy failed".
   - URL: `https://wraptorsdubai.com/api/cms-deploy-event`.
   - JWS secret token: that random secret.
4. **Deploy secret** (CMS database):
   - Run `node scripts/cms-users.mjs set-deploy-secret --yes`.
     It stores only a hash in the database and writes the secret to
     `cms-deploy-secret.local`, without printing it.
   - After step 5, delete the file.
5. **Environment variables** (Site configuration > Environment variables).
   - Use the **Production** deploy context for every variable.
   - Mark the three secrets "Contains secret values".
   - The repository is public: keep Netlify's sensitive variable policy
     on "Require approval" for deploy previews from forks.

   Scopes: limiting a variable to "Functions only" needs Netlify Pro. On
   the current Personal plan every variable reaches builds and functions
   alike. That is acceptable:
   - the build runs only this repository's code;
   - Vite puts only `VITE_` variables into the site;
   - the guard refuses a `service_role` key in a `VITE_` variable;
   - Netlify's secret scanning would catch a leak.

   With Pro, set the scopes below.

   | Name | Value | Scopes | Secret |
   |---|---|---|---|
   | `NETLIFY_BUILD_HOOK_URL` | the build hook (step 2) | **Functions only** | yes |
   | `CMS_NETLIFY_WEBHOOK_SECRET` | the JWS secret (step 3) | **Functions only** | yes |
   | `CMS_DEPLOY_EVENT_SECRET` | the CMS database's deploy secret (step 4) | **Functions only** | yes |
   | `CMS_SUPABASE_URL` | `https://xpyorajhrshmgovpttom.supabase.co` | Builds + Functions | no |
   | `CMS_SUPABASE_ANON_KEY` | the CMS project's legacy anon key | Builds + Functions | no |
   | `VITE_CMS_SUPABASE_URL` | same as `CMS_SUPABASE_URL` | Builds | no |
   | `VITE_CMS_SUPABASE_ANON_KEY` | same as `CMS_SUPABASE_ANON_KEY` | Builds | no |
   | `VITE_CLERK_PUBLISHABLE_KEY` | **don't set** (Supabase Auth sign-in). Only if Clerk were used: its `pk_live_…` key | Builds | no |

   - Don't set `CMS_SITE_URL`; the live check defaults to wraptorsdubai.com.
   - Never set `SITE_NOINDEX` on this site; the guard refuses it.
   - Never add `SUPABASE_SERVICE_ROLE_KEY` or `CLERK_SECRET_KEY` to Netlify.
6. **Publishing settings:** keep **auto publishing on** and deploys
   **unlocked**, as they are now. Locked deploys would hold back successful
   builds; the CMS would then show "Deployed, checking the live site" and
   never "Published and live".

Rollback: Netlify > Deploys > the previous deploy > "Publish deploy". The
CMS database is not affected; to undo content, restore the earlier version
in the CMS and publish.

Credits: every publish is one production deploy (15 credits on the Personal
plan; failed builds are free). Publish a batch of edits together rather
than one at a time.

`SITE_NOINDEX=1` remains available for a separate, non-live site that
builds in the production context (every page `noindex, nofollow`, no GA4,
empty sitemap). It is not used in the single-site setup.

## Testing locally

```
npm run test:cms-publish      # starts both stand-ins itself; 15 checks
npm run test:cms-guard        # the production guard; 19 checks
```

Or by hand, with the admin: `npm run cms:local`, `npm run cms:netlify`,
`npm run admin:dev`. The Netlify stand-in runs the real functions, a build
hook, sequential builds that run the real export from the local database,
and signed deploy notifications. `POST http://localhost:54998/__sim` with
`{"next": "fail-build" | "db-down" | "hook-down" | "interrupt" | "slow"}`
makes the next build misbehave.
