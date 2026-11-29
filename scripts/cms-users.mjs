#!/usr/bin/env node
// Manage who can use the Wraptors CMS (private.cms_users) and the deploy-event
// shared secret. Runs locally only, with the Supabase service-role key; never
// in Netlify or the browser.
//
//   node scripts/cms-users.mjs list
//   node scripts/cms-users.mjs add <clerk user id> --role admin|seo_editor --label "Name" [--yes]
//   node scripts/cms-users.mjs set-role <clerk user id> admin|seo_editor [--yes]
//   node scripts/cms-users.mjs deactivate <clerk user id> [--yes]
//   node scripts/cms-users.mjs activate <clerk user id> [--yes]
//   node scripts/cms-users.mjs remove <clerk user id> [--yes]
//   node scripts/cms-users.mjs set-deploy-secret [--yes]
//   node scripts/cms-users.mjs set-stale-minutes <minutes> [--yes]   (default 45)
//
// Every change is a dry run unless --yes is given. The database refuses to
// demote, deactivate or remove the last active admin.
//
// Reads .env.cms.local (git-ignored):
//   SUPABASE_URL=https://<project>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY=<service role / secret key>
//   CLERK_SECRET_KEY=<optional; shows the person's name, email and MFA status before a change>
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENV_FILE = join(ROOT, '.env.cms.local');
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CLERK_SECRET_KEY } = process.env;
const USER_ID = /^user_[A-Za-z0-9]+$/;
const ROLES = ['admin', 'seo_editor'];

const [command, ...rest] = process.argv.slice(2);
const apply = rest.includes('--yes');
const flag = (name) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};
const positional = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--') && rest[i - 1] !== '--yes'));

function die(message) {
  console.error(message);
  process.exit(1);
}

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  die('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. Put them in .env.cms.local (see .env.example).');
}

async function rpc(fn, args = {}) {
  const res = await fetch(`${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  if (!res.ok) {
    let message = text;
    try { message = JSON.parse(text).message ?? text; } catch { /* plain text */ }
    die(`Refused by the database: ${message}`);
  }
  return text ? JSON.parse(text) : null;
}

// Optional identity check, so a mistyped id is caught before anything changes.
async function describeClerkUser(id) {
  if (!CLERK_SECRET_KEY) return '(set CLERK_SECRET_KEY to show who this is)';
  const res = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${CLERK_SECRET_KEY}` },
  });
  if (res.status === 404) die(`No such user in this Clerk instance: ${id}`);
  if (!res.ok) return `(Clerk lookup failed: HTTP ${res.status})`;
  const u = await res.json();
  const email = u.email_addresses?.find((e) => e.id === u.primary_email_address_id)?.email_address ?? 'no email';
  const name = [u.first_name, u.last_name].filter(Boolean).join(' ') || 'no name';
  const mfa = u.two_factor_enabled ? 'MFA on' : 'MFA NOT set up yet (they will be asked at first sign-in)';
  return `${name} <${email}>, ${mfa}`;
}

function needId() {
  const id = positional[0];
  if (!id || !USER_ID.test(id)) die('Give the Clerk user id (starts with "user_", from Clerk Dashboard > Users).');
  return id;
}

async function confirmOrDryRun(summary, run) {
  console.log(summary);
  if (!apply) {
    console.log('\nDry run. Nothing changed. Re-run with --yes to apply.');
    return;
  }
  await run();
  console.log('Done.');
}

switch (command) {
  case 'list': {
    const users = await rpc('cms_admin_list_users');
    if (!users.length) console.log('No CMS users yet.');
    for (const u of users) {
      console.log(`${u.clerk_user_id}  ${u.role.padEnd(10)}  ${u.active ? 'active  ' : 'INACTIVE'}  ${u.label}`);
    }
    break;
  }
  case 'add': {
    const id = needId();
    const role = flag('--role');
    const label = flag('--label') ?? '';
    if (!ROLES.includes(role)) die('Choose --role admin or --role seo_editor.');
    await confirmOrDryRun(`Add ${id} as ${role} ("${label}")\n  ${await describeClerkUser(id)}`,
      () => rpc('cms_admin_upsert_user', { p_clerk_user_id: id, p_label: label, p_role: role }));
    break;
  }
  case 'set-role': {
    const id = needId();
    const role = positional[1];
    if (!ROLES.includes(role)) die('Role must be admin or seo_editor.');
    const current = (await rpc('cms_admin_list_users')).find((u) => u.clerk_user_id === id);
    if (!current) die(`Not a CMS user: ${id}`);
    await confirmOrDryRun(`Change ${id} from ${current.role} to ${role}\n  ${await describeClerkUser(id)}`,
      () => rpc('cms_admin_upsert_user', { p_clerk_user_id: id, p_label: current.label, p_role: role }));
    break;
  }
  case 'deactivate':
  case 'activate': {
    const id = needId();
    await confirmOrDryRun(`${command === 'activate' ? 'Activate' : 'Deactivate'} ${id}\n  ${await describeClerkUser(id)}`,
      () => rpc('cms_admin_set_user_active', { p_clerk_user_id: id, p_active: command === 'activate' }));
    break;
  }
  case 'remove': {
    const id = needId();
    await confirmOrDryRun(`Remove ${id} from the CMS (their Clerk account is not touched)\n  ${await describeClerkUser(id)}`,
      () => rpc('cms_admin_remove_user', { p_clerk_user_id: id }));
    break;
  }
  case 'set-deploy-secret': {
    // The secret is written to a git-ignored file, never printed.
    const out = join(ROOT, 'cms-deploy-secret.local');
    await confirmOrDryRun(`Generate a new deploy-event secret, store its hash in the database and write it to ${out}`,
      async () => {
        const secret = randomBytes(32).toString('base64url');
        await rpc('cms_admin_set_deploy_secret', { p_secret: secret });
        writeFileSync(out, `${secret}\n`, { mode: 0o600 });
        console.log(`Secret written to ${out}. Copy it into Netlify as CMS_DEPLOY_EVENT_SECRET (Functions scope), then delete the file.`);
      });
    break;
  }
  case 'set-stale-minutes': {
    const minutes = Number(positional[0]);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) die('Give a number of minutes from 1 to 1440.');
    await confirmOrDryRun(`A build that sends no result for ${minutes} minutes will count as failed.`,
      () => rpc('cms_admin_set_stale_build_minutes', { p_minutes: minutes }));
    break;
  }
  default:
    die('Commands: list | add | set-role | deactivate | activate | remove | set-deploy-secret | set-stale-minutes (see the top of this file).');
}
