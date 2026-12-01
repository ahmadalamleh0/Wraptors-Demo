// Talks to the CMS database. Every call carries the signed-in person's session
// token (Supabase Auth or Clerk); the database checks role and MFA on every
// single call.
import { CONFIG } from './config';

export class ApiError extends Error {
  constructor(message, { code, hint, status } = {}) {
    super(message);
    this.code = code;
    this.hint = hint;
    this.status = status;
  }
  get reverify() { return this.code === '42501' && this.hint === 'reverify'; }
  get conflict() { return this.code === 'CM409'; }
}

// Shape Clerk's useReverification() recognises (see @clerk/shared
// authorization-errors): it then asks for the second factor and retries.
export const REVERIFICATION_HINT = {
  clerk_error: { type: 'forbidden', reason: 'reverification-error',
    metadata: { reverification: { level: 'second_factor', afterMinutes: 10 } } },
};

export function createApi(getToken) {
  const headers = async (extra = {}) => {
    const token = await getToken();
    return { apikey: CONFIG.anonKey, Authorization: `Bearer ${token || CONFIG.anonKey}`, ...extra };
  };
  const parse = async (res) => {
    const text = await res.text();
    let body;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (!res.ok) {
      throw new ApiError(body?.message || body?.error || text || `Request failed (${res.status})`,
        { code: body?.code, hint: body?.hint, status: res.status });
    }
    return body;
  };

  async function rpc(fn, args = {}) {
    let res;
    try {
      res = await fetch(`${CONFIG.supabaseUrl}/rest/v1/rpc/${fn}`, {
        method: 'POST', headers: await headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(args),
      });
    } catch {
      throw new ApiError('Cannot reach the CMS database. Check your connection and try again.', { code: 'network' });
    }
    return parse(res);
  }

  async function upload(path, file) {
    let res;
    try {
      res = await fetch(`${CONFIG.supabaseUrl}/storage/v1/object/cms-media/${path.split('/').map(encodeURIComponent).join('/')}`, {
        method: 'POST',
        headers: await headers({ 'Content-Type': file.type, 'x-upsert': 'false', 'cache-control': '31536000' }),
        body: file,
      });
    } catch {
      throw new ApiError('The upload did not reach the server. Try again.', { code: 'network' });
    }
    return parse(res);
  }

  async function removeFile(path) {
    const res = await fetch(`${CONFIG.supabaseUrl}/storage/v1/object/cms-media`, {
      method: 'DELETE', headers: await headers({ 'Content-Type': 'application/json' }), body: JSON.stringify({ prefixes: [path] }),
    });
    return parse(res);
  }

  // Publishing goes through the Netlify function (it alone holds the build
  // hook). It checks this same token with the database before doing anything.
  // action: publish | rebuild | republish_revision | restore_publication | check_live
  async function action(name, payload = {}) {
    // Publishing exists only on the live site (its Netlify function holds the
    // build hook). Signed in with Supabase Auth anywhere else, such as the
    // local admin on localhost, stop here with a clear message instead of a
    // failed request. (Local test mode still uses the Netlify stand-in.)
    if (CONFIG.authMode === 'supabase' && !CONFIG.testAuth && window.location.hostname !== new URL(CONFIG.siteUrl).hostname) {
      throw new ApiError(`Publishing works only from ${CONFIG.siteUrl}/admin/. Nothing was published.`, { code: 'local' });
    }
    let res;
    try {
      res = await fetch('/api/cms-publish', {
        method: 'POST', headers: await headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ action: name, ...payload }),
      });
    } catch {
      throw new ApiError('Cannot reach the publishing service.', { code: 'network' });
    }
    return parse(res);
  }
  const publish = (recordIds, note) => action('publish', { recordIds: recordIds ?? null, note: note ?? '' });

  const publicUrl = (path) => `${CONFIG.supabaseUrl}/storage/v1/object/public/cms-media/${path.split('/').map(encodeURIComponent).join('/')}`;

  return { rpc, upload, removeFile, action, publish, publicUrl };
}
