// The CMS database the local admin scripts (cms-users, cms-seed) work on.
//
// There is ONE CMS database: the Supabase project the live site publishes
// from (CMS_SUPABASE_REF in netlify/lib/cms-env-guard.mjs). Its credentials
// are in one git-ignored file in the project root:
//   .env.cms.local
// The file must point at that project; any other project is refused, so a
// stale or copied file can't send a command to the wrong database.
//
// Values are read from that file only, never from the shell environment, so
// a SUPABASE_URL left over in the terminal can't redirect a command.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { CMS_SUPABASE_REF, refFromUrl } from '../../netlify/lib/cms-env-guard.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CMS_ENV_FILE = '.env.cms.local';

function die(message) {
  console.error(message);
  process.exit(1);
}

export function loadCmsDatabase() {
  const file = join(ROOT, CMS_ENV_FILE);
  if (!existsSync(file)) {
    die(`Missing ${file}. Create it from .env.example with the CMS project's values.`);
  }
  const values = parseEnv(readFileSync(file, 'utf8'));
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CLERK_SECRET_KEY } = values;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    die(`${file} needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.`);
  }
  // Must be just the project address (https://<ref>.supabase.co). Problems
  // are described, never echoed, so no credential value is ever printed.
  let url;
  try {
    url = new URL(SUPABASE_URL);
  } catch {
    die(`SUPABASE_URL in ${file} is not a valid URL. It must be the project address: https://<project-ref>.supabase.co`);
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  const problem = url.protocol !== 'https:' && !(local && url.protocol === 'http:') ? 'it must start with https://'
    : url.username || url.password ? 'it must not contain a user name or password'
    : url.pathname !== '/' ? 'it has a path after the address (such as /rest/v1); remove everything after .supabase.co'
    : url.search || url.hash ? 'it must not contain ? or # parts'
    : null;
  if (problem) die(`SUPABASE_URL in ${file} is not just the project address: ${problem}. Expected: https://<project-ref>.supabase.co`);
  const { host } = url;
  if (!local && refFromUrl(url.origin) !== CMS_SUPABASE_REF) {
    die(`SUPABASE_URL in ${file} is not the Wraptors CMS project (${CMS_SUPABASE_REF}.supabase.co).`);
  }
  // The project host is not secret; showing it lets you confirm the database.
  console.log(`CMS database: ${host}`);
  return { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CLERK_SECRET_KEY: CLERK_SECRET_KEY || undefined };
}
