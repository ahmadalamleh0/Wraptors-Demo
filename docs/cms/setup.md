# CMS setup (Phase 2: database and sign-in)

Steps the account owner does in the Supabase and Clerk dashboards. Nothing here
touches the live website: the public site does not use Supabase or Clerk at
all, and nothing is deployed by these steps.

## 1. Supabase project

1. Create a **new** Supabase project for Wraptors Dubai (never reuse another
   client's project). Choose a plan that does not pause inactive projects,
   because a paused database makes CMS publishing builds fail.
2. Open the SQL editor and run the four files in `supabase/migrations/` **in
   name order**:
   1. `20261128120000_cms_access.sql`
   2. `20261128120100_cms_content.sql`
   3. `20261128120200_cms_operations.sql`
   4. `20261128120300_cms_storage_grants.sql`
3. Check: Storage shows a public bucket `cms-media` with a 10 MB limit and the
   types image/jpeg, image/png and image/webp.
4. Project Settings > API: note the project URL, the anon (publishable) key
   and the service role (secret) key.

## 2. Clerk application

Use a **development** instance while the CMS is being built; the production
instance (which needs DNS records on wraptorsdubai.com) comes at launch.

1. Create the application. Sign-in methods: email + password.
2. **Restrict sign-ups**: User & authentication > Restrictions, set sign-up
   mode to *Restricted* (invitations only). CMS users are invited, nobody can
   create an account on their own.
3. **Require MFA**: User & authentication > Multi-factor: enable an
   authenticator app (TOTP) and backup codes, then turn on *Require
   multi-factor authentication*. New users must set it up before their session
   becomes active. (The database also refuses any session whose token shows no
   verified second factor, so this cannot be bypassed.)
4. **Connect with Supabase**: open Clerk's "Connect with Supabase" setup
   (dashboard.clerk.com/setup/supabase) and activate it. This adds the
   `role: authenticated` claim Supabase needs. Copy the Clerk domain it shows.

## 3. Link them

Supabase > Authentication > Sign In / Providers > Third-Party Auth > Add
provider > **Clerk**, and paste the Clerk domain. From then on Supabase
accepts session tokens from that Clerk instance only.

## 4. First admin

1. In Clerk, invite yourself, accept, set a password and set up MFA.
2. Copy your user id from Clerk > Users (starts with `user_`).
3. Create `.env.cms.local` in the project root (git-ignored), from
   `.env.example`, with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, and
   optionally `CLERK_SECRET_KEY` so the script shows who an id belongs to.
4. Run:

   ```
   node scripts/cms-users.mjs add user_xxxxxxxx --role admin --label "Your name"
   node scripts/cms-users.mjs add user_xxxxxxxx --role admin --label "Your name" --yes
   ```

   The first command is a dry run; the second applies it.

## 5. The SEO specialist (later)

Invite them in Clerk, let them set up MFA, then:

```
node scripts/cms-users.mjs add user_yyyyyyyy --role seo_editor --label "SEO specialist" --yes
```

Other commands: `list`, `set-role`, `deactivate`, `activate`, `remove`
(see the top of `scripts/cms-users.mjs`). The database refuses to demote,
deactivate or remove the last active admin.

## Rules

- The service role key and the Clerk secret key stay in `.env.cms.local` on
  your machine. Never in Netlify, never in a `VITE_` variable, never in git.
- The only keys the browser ever gets are the Supabase anon key and the Clerk
  publishable key; both are public by design, and the database only answers a
  signed-in, MFA-verified CMS member.

## Checking the database rules

```
npm run test:cms-db
```

Runs every migration on a throwaway in-memory Postgres, loads the real site
content and checks the whole permission matrix, MFA enforcement, publishing,
export, restore and media rules (39 checks). No network, no real project.
