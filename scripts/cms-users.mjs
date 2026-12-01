#!/usr/bin/env node
// Manage who can use the Wraptors CMS (private.cms_users) and the deploy-event
// shared secret. Runs locally only, with the Supabase service-role key; never
// in Netlify or the browser.
//
// Commands (all on the one CMS database). <user> is a Supabase Auth user's
// email or id, or a Clerk user id (user_…):
//   node scripts/cms-users.mjs list
//   node scripts/cms-users.mjs invite <email> --role admin|seo_editor --label "Name" [--site <url>] [--yes]
//   node scripts/cms-users.mjs reset-password <email> [--site <url>] [--yes]
//   node scripts/cms-users.mjs reset-mfa <email> [--yes]
//   node scripts/cms-users.mjs add <user> --role admin|seo_editor --label "Name" [--yes]
//   node scripts/cms-users.mjs set-role <user> admin|seo_editor [--yes]
//   node scripts/cms-users.mjs deactivate <user> [--yes]
//   node scripts/cms-users.mjs activate <user> [--yes]
//   node scripts/cms-users.mjs remove <user> [--yes]
//   node scripts/cms-users.mjs set-deploy-secret [--yes]
//   node scripts/cms-users.mjs set-stale-minutes <minutes> [--yes]   (default 45)
//
// Every change is a dry run unless --yes is given. The database refuses to
// demote, deactivate or remove the last active admin.
//
// Supabase Auth (email + password + authenticator app):
//   * invite creates the account (sign-up is off in Supabase, so this is the
//     only way in), makes them a member, and writes a one-time link to
//     cms-link.local (git-ignored). The link is never printed: open the file
//     and send it to the person privately. It works once and expires (Supabase
//     "Email OTP expiration", 1 hour by default).
//   * reset-password writes a one-time reset link the same way. Someone who
//     still has their authenticator must enter a code before the new password.
//   * reset-mfa removes their authenticators (lost phone); they set up a new
//     one at the next sign-in. To cut access, use deactivate or remove.
//
// Reads .env.cms.local (git-ignored; see scripts/cms/target.mjs):
//   SUPABASE_URL=https://<project>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY=<service role / secret key>
//   CLERK_SECRET_KEY=<optional; shows the person's name, email and MFA status before a change>
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, loadCmsDatabase } from './cms/target.mjs';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CLERK_SECRET_KEY } = loadCmsDatabase();
const USER_ID = /^user_[A-Za-z0-9]+$/;
const AUTH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LINK_FILE = join(ROOT, 'cms-link.local');
const BASE = SUPABASE_URL.replace(/\/$/, '');
const SERVICE_HEADERS = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` };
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

// Supabase Auth admin API (service role). Errors are described, and no
// response body that could hold a token is ever printed.
async function authAdmin(method, path, body) {
  const res = await fetch(`${BASE}/auth/v1/admin${path}`, {
    method, headers: { ...SERVICE_HEADERS, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const why = json?.msg || json?.message || json?.error_description || json?.error || `HTTP ${res.status}`;
    const err = new Error(String(why).slice(0, 200));
    err.status = res.status;
    err.code = json?.error_code ?? json?.code;
    throw err;
  }
  return json;
}
async function findAuthUser(emailOrId) {
  if (AUTH_ID.test(emailOrId)) {
    try { return (await authAdmin('GET', `/users/${emailOrId}`)) ?? null; } catch (e) { if (e.status === 404) return null; throw e; }
  }
  const email = emailOrId.toLowerCase();
  for (let page = 1; page <= 50; page++) {
    const r = await authAdmin('GET', `/users?page=${page}&per_page=100`);
    const users = r?.users ?? [];
    const hit = users.find((u) => (u.email ?? '').toLowerCase() === email);
    // The list leaves out authenticators; the single-user read includes them.
    if (hit) return authAdmin('GET', `/users/${hit.id}`);
    if (users.length < 100) return null;
  }
  return null;
}
const verifiedFactors = (u) => (u?.factors ?? []).filter((x) => x.factor_type === 'totp' && x.status === 'verified');
function describeAuthUser(u) {
  const n = verifiedFactors(u).length;
  const mfa = n ? `authenticator set up (${n})` : 'authenticator NOT set up yet (asked at first sign-in)';
  return `<${u.email}>, ${mfa}, last sign-in ${u.last_sign_in_at ? u.last_sign_in_at.slice(0, 16).replace('T', ' ') : 'never'}`;
}
function siteFor(cmd) {
  const site = (flag('--site') ?? 'https://wraptorsdubai.com').replace(/\/$/, '');
  const ok = site === 'https://wraptorsdubai.com' || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(site);
  if (!ok) die(`--site for ${cmd} must be https://wraptorsdubai.com or http://localhost:<port>.`);
  return site;
}
// The link opens the admin's own sign-in page, which redeems it
// (supabase.auth.verifyOtp with the token hash). Written, never printed.
function writeLink(kind, email, site, hashedToken) {
  if (!/^[0-9a-f]{20,}$/i.test(hashedToken ?? '')) die('Supabase did not return a usable link. Nothing was written.');
  const url = `${site}/admin/sign-in?type=${kind}&token_hash=${encodeURIComponent(hashedToken)}`;
  writeFileSync(LINK_FILE, `# ${kind === 'invite' ? 'Invitation' : 'Password reset'} for ${email}, created ${new Date().toISOString()}.\n# Works once; expires after Supabase's email OTP expiry (1 hour by default).\n# Send it to that person privately, then delete this file.\n${url}\n`, { mode: 0o600 });
  console.log(`One-time link written to ${LINK_FILE} (git-ignored). It is not shown here.`);
}
const hashedTokenOf = (r) => r?.hashed_token ?? r?.properties?.hashed_token;
const userOf = (r) => (r?.id ? r : r?.user);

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

// A member: Supabase Auth email or id, or a Clerk id. Returns the member id
// the database uses and a description of the person.
async function needMember() {
  const arg = positional[0];
  if (arg && USER_ID.test(arg)) return { id: arg, who: await describeClerkUser(arg) };
  if (arg && (AUTH_ID.test(arg) || EMAIL.test(arg))) {
    const u = await findAuthUser(arg);
    if (!u) die(`No Supabase Auth user ${arg}. Use invite to create one.`);
    return { id: u.id, who: describeAuthUser(u) };
  }
  return die('Give the person: their Supabase Auth email (or id), or a Clerk user id (user_…).');
}
function needEmail() {
  const email = (positional[0] ?? '').trim().toLowerCase();
  if (!EMAIL.test(email)) die('Give the person\'s email address.');
  return email;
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
      let who = 'Clerk';
      if (AUTH_ID.test(u.clerk_user_id)) {
        const a = await findAuthUser(u.clerk_user_id).catch(() => null);
        who = a ? `Supabase Auth ${describeAuthUser(a)}` : 'Supabase Auth (account not found)';
      }
      console.log(`${u.clerk_user_id}  ${u.role.padEnd(10)}  ${u.active ? 'active  ' : 'INACTIVE'}  ${u.label}  [${who}]`);
    }
    break;
  }
  case 'invite': {
    const email = needEmail();
    const role = flag('--role');
    const label = flag('--label') ?? '';
    if (!ROLES.includes(role)) die('Choose --role admin or --role seo_editor.');
    const site = siteFor('invite');
    if (await findAuthUser(email)) die(`${email} already has an account. Use add (membership) or reset-password (new link).`);
    await confirmOrDryRun(`Create a Supabase Auth account for ${email}, add it as ${role} ("${label}"), and write a one-time invitation link for ${site}/admin/ to ${LINK_FILE}.`,
      async () => {
        const r = await authAdmin('POST', '/generate_link', { type: 'invite', email });
        const user = userOf(r);
        if (!user?.id || !AUTH_ID.test(user.id)) die('Supabase did not return the new account. Check with list before retrying.');
        await rpc('cms_admin_upsert_user', { p_clerk_user_id: user.id, p_label: label, p_role: role });
        console.log(`Account ${user.id} created and added as ${role}.`);
        writeLink('invite', email, site, hashedTokenOf(r));
      });
    break;
  }
  case 'reset-password': {
    const email = needEmail();
    const site = siteFor('reset-password');
    const u = await findAuthUser(email);
    if (!u) die(`No Supabase Auth user ${email}.`);
    await confirmOrDryRun(`Write a one-time password reset link for ${email} (${describeAuthUser(u)}) to ${LINK_FILE}.`,
      async () => writeLink('recovery', email, site, hashedTokenOf(await authAdmin('POST', '/generate_link', { type: 'recovery', email }))));
    break;
  }
  case 'reset-mfa': {
    const email = needEmail();
    const u = await findAuthUser(email);
    if (!u) die(`No Supabase Auth user ${email}.`);
    const factors = (u.factors ?? []).filter((x) => x.factor_type === 'totp');
    await confirmOrDryRun(`Remove ${factors.length} authenticator(s) from ${email} (${describeAuthUser(u)}). They set up a new one at the next sign-in, after their password.`,
      async () => { for (const x of factors) await authAdmin('DELETE', `/users/${u.id}/factors/${x.id}`); });
    break;
  }
  case 'add': {
    const { id, who } = await needMember();
    const role = flag('--role');
    const label = flag('--label') ?? '';
    if (!ROLES.includes(role)) die('Choose --role admin or --role seo_editor.');
    await confirmOrDryRun(`Add ${id} as ${role} ("${label}")\n  ${who}`,
      () => rpc('cms_admin_upsert_user', { p_clerk_user_id: id, p_label: label, p_role: role }));
    break;
  }
  case 'set-role': {
    const { id, who } = await needMember();
    const role = positional[1];
    if (!ROLES.includes(role)) die('Role must be admin or seo_editor.');
    const current = (await rpc('cms_admin_list_users')).find((u) => u.clerk_user_id === id);
    if (!current) die(`Not a CMS user: ${id}`);
    await confirmOrDryRun(`Change ${id} from ${current.role} to ${role}\n  ${who}`,
      () => rpc('cms_admin_upsert_user', { p_clerk_user_id: id, p_label: current.label, p_role: role }));
    break;
  }
  case 'deactivate':
  case 'activate': {
    const { id, who } = await needMember();
    await confirmOrDryRun(`${command === 'activate' ? 'Activate' : 'Deactivate'} ${id}\n  ${who}`,
      () => rpc('cms_admin_set_user_active', { p_clerk_user_id: id, p_active: command === 'activate' }));
    break;
  }
  case 'remove': {
    const { id, who } = await needMember();
    await confirmOrDryRun(`Remove ${id} from the CMS (their sign-in account is not deleted)\n  ${who}`,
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
        console.log(`Secret written to ${out}. Copy it into the wraptorsdubai Netlify site as CMS_DEPLOY_EVENT_SECRET (Production context, secret value), then delete the file.`);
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
    die('Commands: list | invite | reset-password | reset-mfa | add | set-role | deactivate | activate | remove | set-deploy-secret | set-stale-minutes (see the top of this file).');
}
