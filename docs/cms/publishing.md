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

## Netlify setup (when going live; nothing here is done yet)

1. **Build hook**: Site configuration > Build & deploy > Build hooks > Add
   build hook, branch = the production branch. Copy the URL.
2. **Deploy notifications**: Site configuration > Notifications > Deploy
   notifications > Add notification > HTTP POST request, three times:
   "Deploy started", "Deploy succeeded", "Deploy failed". URL
   `https://wraptorsdubai.com/api/cms-deploy-event`, and set a **JWS secret
   token** (a long random string).
3. **Deploy secret**: on your machine run
   `node scripts/cms-users.mjs set-deploy-secret --yes`; it stores the hash in
   the database and writes the secret to `cms-deploy-secret.local`.
4. **Environment variables**:

   | Name | Value | Scope |
   |---|---|---|
   | `NETLIFY_BUILD_HOOK_URL` | the build hook URL | **Functions only** |
   | `CMS_NETLIFY_WEBHOOK_SECRET` | the JWS secret from step 2 | **Functions only** |
   | `CMS_DEPLOY_EVENT_SECRET` | the secret from step 3 (then delete the file) | **Functions only** |
   | `CMS_SUPABASE_URL`, `CMS_SUPABASE_ANON_KEY` | project URL and anon key | Builds + Functions |
   | `VITE_CMS_SUPABASE_URL`, `VITE_CMS_SUPABASE_ANON_KEY`, `VITE_CLERK_PUBLISHABLE_KEY` | public values | Builds |

5. Keep **auto publishing on** and deploys **unlocked** for production
   (locked deploys would hold back successful builds; the CMS would then
   show "Deployed, checking the live site" and never "Published and live").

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
