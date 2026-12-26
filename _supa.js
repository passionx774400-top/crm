// Shared helpers for the Vercel serverless functions.
// Talks to Supabase REST and Auth APIs with fetch (no npm packages, Node 18+).
// Files starting with "_" inside /api are not deployed as endpoints.
//
// Environment variables (Vercel → Settings → Environment Variables). Either name works:
//   URL            NEXT_PUBLIC_SUPABASE_URL              or SUPABASE_URL
//   public key     NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY  or SUPABASE_PUBLISHABLE_KEY / SUPABASE_ANON_KEY
//   secret key     SUPABASE_SECRET_KEY                   or SUPABASE_SERVICE_ROLE_KEY   (server only, never NEXT_PUBLIC_)
// URL + public key are enough for the CRM to run in cloud mode. The secret key is only needed for
// /api/admin (creating / changing / deleting client logins, changing the admin's login email).

function pick(...names) {
  for (const n of names) {
    const v = (process.env[n] || '').trim();
    if (v) return v;
  }
  return '';
}

function env() {
  const url = pick('NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL').replace(/\/+$/, '');
  const anon = pick('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_ANON_KEY');
  const service = pick('SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY');
  const urlOk = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url);
  // A secret key must never be used as the public key (it would be sent to every browser).
  const anonOk = Boolean(anon) && !/^sb_secret_/.test(anon) && !isServiceJwt(anon);
  const ok = Boolean(urlOk && anonOk);
  // The secret key variable must hold a real secret key, not the publishable / anon key again.
  const serviceIsPublic = Boolean(service) && (/^sb_publishable_/.test(service) || service === anon || jwtRole(service) === 'anon');
  return { url, anon, service, ok, adminOk: Boolean(ok && service && !serviceIsPublic), serviceIsPublic, anonIsSecret: Boolean(anon) && !anonOk };
}

function jwtRole(k) {
  if (!/^eyJ/.test(k)) return '';
  try { return JSON.parse(Buffer.from(k.split('.')[1], 'base64url').toString('utf8')).role || ''; } catch (e) { return ''; }
}

// Legacy service_role keys are JWTs whose payload has "role":"service_role".
function isServiceJwt(k) {
  if (!/^eyJ/.test(k)) return false;
  try { return JSON.parse(Buffer.from(k.split('.')[1], 'base64url').toString('utf8')).role === 'service_role'; } catch (e) { return false; }
}

// New-format keys (sb_publishable_… / sb_secret_…) are not JWTs: Supabase only accepts them on the
// `apikey` header. Legacy anon / service_role keys are JWTs and also go on `Authorization: Bearer`.
function keyHeaders(key, userToken) {
  const h = { apikey: key, 'Content-Type': 'application/json' };
  if (userToken) h.Authorization = 'Bearer ' + userToken;
  else if (!/^sb_/.test(key)) h.Authorization = 'Bearer ' + key;
  return h;
}

async function call(method, url, body, headers) {
  const r = await fetch(url, { method, headers, body: body == null ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  return { ok: r.ok, status: r.status, data };
}

// PostgREST with the secret / service role key (bypasses RLS — server only, never sent to the browser).
function rest(method, path, body, prefer) {
  const e = env();
  return call(method, e.url + '/rest/v1' + path, body, { ...keyHeaders(e.service), Prefer: prefer || 'return=representation' });
}

// PostgREST with the public key (RLS applies, like an anonymous visitor). Used for public reads.
function publicRest(method, path) {
  const e = env();
  return call(method, e.url + '/rest/v1' + path, null, keyHeaders(e.anon));
}

// PostgREST as the signed-in user (public key + their access token, RLS applies).
function userRest(method, path, token) {
  const e = env();
  return call(method, e.url + '/rest/v1' + path, null, keyHeaders(e.anon, token));
}

// GoTrue (Auth). With a user's access token: identifies that user (public key is enough).
// Without: the admin API, which needs the secret key.
function auth(method, path, body, token) {
  const e = env();
  return call(method, e.url + '/auth/v1' + path, body, token ? keyHeaders(e.anon, token) : keyHeaders(e.service));
}

function errMsg(r) {
  const d = r && r.data;
  return (d && (d.msg || d.message || d.error_description || d.error)) || 'Request failed (' + (r && r.status) + ')';
}

function send(res, code, obj, headers) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const k in headers || {}) res.setHeader(k, headers[k]);
  res.end(JSON.stringify(obj));
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch (e) { return {}; } }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { return {}; }
}

module.exports = { env, rest, publicRest, userRest, auth, errMsg, send, readBody, keyHeaders };
