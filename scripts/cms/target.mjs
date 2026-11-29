// Which CMS database a local admin script (cms-users, cms-seed) works on.
//
// Staging and production are separate Supabase projects, each with its own
// git-ignored credentials file in the project root:
//   .env.cms.staging.local      staging project
//   .env.cms.production.local   production project
// Every run must name one with --target staging|production; nothing has a
// default, so a command can never land on the wrong database by omission.
//
// Values are read from the named file only, never from the shell
// environment, so a SUPABASE_URL left over in the terminal can't redirect a
// command to another project.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TARGETS = ['staging', 'production'];

function die(message) {
  console.error(message);
  process.exit(1);
}

export function loadTarget(argv = process.argv.slice(2)) {
  const i = argv.indexOf('--target');
  const target = i >= 0 ? argv[i + 1] : undefined;
  if (!TARGETS.includes(target)) {
    die('Say which CMS database to use: --target staging or --target production.');
  }
  const file = join(ROOT, `.env.cms.${target}.local`);
  if (!existsSync(file)) {
    die(`Missing ${file}. Create it from .env.example with the ${target} project's values.`);
  }
  const values = parseEnv(readFileSync(file, 'utf8'));
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CLERK_SECRET_KEY } = values;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    die(`${file} needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.`);
  }
  let host;
  try {
    host = new URL(SUPABASE_URL).host;
  } catch {
    die(`SUPABASE_URL in ${file} is not a URL.`);
  }
  // The project host is not secret; showing it lets you confirm the database.
  console.log(`Target: ${target.toUpperCase()} (${host})`);
  return { target, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CLERK_SECRET_KEY: CLERK_SECRET_KEY || undefined };
}
