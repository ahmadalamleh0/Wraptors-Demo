#!/usr/bin/env node
// LOCAL TESTING ONLY: a stand-in for the parts of the Supabase API the CMS
// uses, on top of a throwaway in-memory Postgres (PGlite) with the real
// migrations and the real website content. Lets the admin and the build
// export run end to end before (or without) a real Supabase project.
//
//   npm run cms:local            -> http://localhost:54999
//
// Keys: anon "test-anon-key", service "test-service-key". Signed-in users are
// the admin's local test identities (unsigned "test." tokens), which only this
// stand-in accepts; a real Supabase project rejects them. Row level security,
// grants, RPCs and the Storage bucket limits behave as in the migrations.
// Everything is lost when it stops. It only listens on localhost.
import { PGlite } from '@electric-sql/pglite';
import http from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, contentToRecords, parseRedirectsFile } from '../../scripts/cms/lib.mjs';

const PORT = Number(process.env.CMS_LOCAL_PORT ?? 54999);
const KEYS = { 'test-anon-key': 'anon', 'test-service-key': 'service_role' };

const db = new PGlite();
await db.exec(readFileSync(join(ROOT, 'supabase/tests/supabase-stub.sql'), 'utf8'));
for (const f of readdirSync(join(ROOT, 'supabase/migrations')).filter((x) => x.endsWith('.sql')).sort()) {
  await db.exec(readFileSync(join(ROOT, 'supabase/migrations', f), 'utf8'));
}

// Content + test members, as after setup.md and the seed.
const { ARTICLES, CATEGORIES } = await import('../../src/data/articles.js');
const { LOCATIONS } = await import('../../src/data/geoLocations.js');
const { FOCUS_PAGES, SERVICE_DETAILS } = await import('../../src/data/serviceSeo.js');
const { SERVICE_FAQS } = await import('../../src/data/serviceFaqs.js');
const { SERVICE_PAGES } = await import('../../src/data/servicePages.js');
const { PAGE_SEO } = await import('../../src/data/pageSeo.js');
const REDIRECTS = parseRedirectsFile(readFileSync(join(ROOT, 'public/_redirects'), 'utf8'));
const records = contentToRecords({ ARTICLES, CATEGORIES, LOCATIONS, FOCUS_PAGES, SERVICE_DETAILS, SERVICE_FAQS, SERVICE_PAGES, PAGE_SEO, REDIRECTS });
await db.query(`select public.cms_seed_import($1::jsonb, true)`, [JSON.stringify(records)]);
await db.exec(`insert into private.cms_users (clerk_user_id, label, role) values
  ('user_testadmin1', 'Test admin', 'admin'), ('user_testeditor1', 'Test SEO editor', 'seo_editor')`);
await db.query(`select public.cms_admin_set_deploy_secret($1)`, ['local-test-deploy-secret-0123456789abcdef']);

const files = new Map(); // storage path -> { type, bytes }

function claimsFor(req) {
  const apikeyRole = KEYS[req.headers.apikey];
  if (!apikeyRole) return null;
  const auth = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  if (auth.startsWith('test.')) {
    try {
      const c = JSON.parse(Buffer.from(auth.slice(5), 'base64').toString('utf8'));
      return { role: 'authenticated', claims: c };
    } catch { return null; }
  }
  if (KEYS[auth] === 'service_role') return { role: 'service_role', claims: { role: 'service_role' } };
  return { role: 'anon', claims: { role: 'anon' } };
}

async function asRole(who, fn) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify(who.claims)]);
  await db.exec(`set role ${who.role}`);
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claims', '', false)`);
  }
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-upsert, cache-control',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
};
const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...cors, ...headers });
  res.end(body === undefined ? '' : JSON.stringify(body));
};
const pgError = (res, e) => send(res, e.code === '42501' ? 403 : 400, { code: e.code, message: e.message, hint: e.hint ?? null, details: e.detail ?? null });

let queue = Promise.resolve();
http.createServer((req, res) => {
  queue = queue.then(() => handle(req, res)).catch((e) => send(res, 500, { message: e.message }));
}).listen(PORT, '127.0.0.1', () => console.log(`[cms-local] Supabase stand-in on http://localhost:${PORT} (${records.length} records seeded)`));

async function handle(req, res) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') return send(res, 204);

  // Public file download (no key needed, like a public bucket).
  const pub = url.pathname.match(/^\/storage\/v1\/object\/public\/cms-media\/(.+)$/);
  if (req.method === 'GET' && pub) {
    const f = files.get(decodeURIComponent(pub[1]));
    if (!f) return send(res, 404, { message: 'Object not found' });
    res.writeHead(200, { 'Content-Type': f.type, ...cors });
    return res.end(f.bytes);
  }

  const who = claimsFor(req);
  if (!who) return send(res, 401, { message: 'Invalid API key' });

  const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/);
  if (req.method === 'POST' && rpc) {
    const fn = rpc[1];
    const args = body.length ? JSON.parse(body.toString('utf8')) : {};
    const names = Object.keys(args);
    const values = Object.values(args).map((v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v));
    const exists = (await db.query(`select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [fn])).rows.length;
    if (!exists) return send(res, 404, { code: 'PGRST202', message: `Could not find the function public.${fn}` });
    try {
      const rows = await asRole(who, async () => {
        // JSON arrays go to the parameter's real type, as PostgREST does:
        // jsonb stays JSON (cms_seed_import), uuid[] becomes a Postgres array.
        const jsonbParams = new Set((await db.query(
          `select p.parameter_name from information_schema.parameters p join information_schema.routines r on r.specific_name = p.specific_name
           where r.routine_schema = 'public' and r.routine_name = $1 and p.parameter_mode = 'IN' and p.udt_name in ('jsonb', 'json')`, [fn])).rows.map((r) => r.parameter_name));
        const placeholders = names.map((n, i) => (!Array.isArray(args[n]) ? `${n} => $${i + 1}`
          : jsonbParams.has(n) ? `${n} => $${i + 1}::jsonb`
          : `${n} => array(select jsonb_array_elements_text($${i + 1}::jsonb))::uuid[]`));
        const vals = names.map((n, i) => (Array.isArray(args[n]) ? JSON.stringify(args[n]) : values[i]));
        const isSet = fn === 'cms_admin_list_users' || fn === 'cms_pending_changes';
        const r = await db.query(isSet ? `select * from public.${fn}(${placeholders.join(', ')})` : `select public.${fn}(${placeholders.join(', ')}) as r`, vals);
        return isSet ? r.rows : r.rows[0]?.r ?? null;
      });
      return send(res, 200, rows);
    } catch (e) { return pgError(res, e); }
  }

  // Upload, checked like Supabase Storage: bucket size/type limits, then RLS.
  const up = url.pathname.match(/^\/storage\/v1\/object\/cms-media\/(.+)$/);
  if (req.method === 'POST' && up) {
    const name = decodeURIComponent(up[1]);
    const type = (req.headers['content-type'] ?? '').split(';')[0];
    const [bucket] = (await db.query(`select file_size_limit, allowed_mime_types from storage.buckets where id = 'cms-media'`)).rows;
    if (!bucket.allowed_mime_types.includes(type)) return send(res, 400, { statusCode: '415', error: 'invalid_mime_type', message: `mime type ${type} is not supported` });
    if (body.length > bucket.file_size_limit) return send(res, 400, { statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' });
    if (files.has(name)) return send(res, 400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
    try {
      await asRole(who, () => db.query(`insert into storage.objects (bucket_id, name, owner, metadata) values ('cms-media', $1, $2, $3::jsonb)`,
        [name, who.claims.sub ?? null, JSON.stringify({ size: body.length, mimetype: type })]));
    } catch (e) {
      return send(res, 403, { statusCode: '403', error: 'Unauthorized', message: e.message });
    }
    files.set(name, { type, bytes: body });
    return send(res, 200, { Key: `cms-media/${name}` });
  }

  // Delete: only what the delete policy allows is removed.
  if (req.method === 'DELETE' && url.pathname === '/storage/v1/object/cms-media') {
    const { prefixes = [] } = JSON.parse(body.toString('utf8') || '{}');
    const deleted = await asRole(who, async () => (await db.query(
      `delete from storage.objects where bucket_id = 'cms-media' and name = any($1::text[]) returning name`, [prefixes])).rows);
    deleted.forEach((d) => files.delete(d.name));
    return send(res, 200, deleted.map((d) => ({ name: d.name })));
  }

  return send(res, 404, { message: 'Not found' });
}
