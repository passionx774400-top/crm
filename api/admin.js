// Admin-only actions that need the Supabase secret (service role) key:
// creating / changing / deleting client logins (one login = one email + password, many projects) and changing the admin's own login email.
// Every request is checked: valid session + profiles.role = 'admin'.
const supa = require('./_supa');
const { env, rest, auth, errMsg, send, readBody } = supa;

// PostgREST as the signed-in user (public key + their own token, RLS applies).
// Defined here too, so this file also works if api/_supa.js is still the older version.
const userRest = supa.userRest || (async (method, path, token) => {
  const e = env();
  const r = await fetch(e.url + '/rest/v1' + path, { method, headers: supa.keyHeaders(e.anon, token) });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (x) { data = text; }
  return { ok: r.ok, status: r.status, data };
});

const KEY_HELP = why => why + ' Fix: Supabase → Project Settings → API Keys → Secret keys → copy the sb_secret_… key of this same project → Vercel → Settings → Environment Variables → SUPABASE_SECRET_KEY → paste (no quotes or spaces) → Save → Deployments → Redeploy.';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PLATFORMS = ['facebook', 'instagram', 'tiktok', 'youtube', 'linkedin', 'x', 'other'];
const enc = encodeURIComponent;

function fail(msg) { const e = new Error(msg); e.expected = true; throw e; }

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PROJECTS = 500;

// Validates [{clientId, platforms:[...]}, ...]: every project must exist and every platform must be one of that project's platforms.
async function checkProjects(list) {
  if (!Array.isArray(list) || !list.length) fail('Assign at least one project.');
  if (list.length > MAX_PROJECTS) fail('Too many projects.');
  const seen = new Set(), out = [];
  for (const it of list) {
    const clientId = it && String(it.clientId || '');
    if (!ID.test(clientId)) fail('Invalid project.');
    if (seen.has(clientId)) fail('A project was selected twice.');
    seen.add(clientId);
    const platforms = Array.isArray(it.platforms) ? [...new Set(it.platforms.map(String))] : [];
    out.push({ clientId, platforms });
  }
  const r = await rest('GET', `/clients?id=in.(${out.map(p => '"' + p.clientId + '"').join(',')})&select=id,name,platforms`);
  if (!r.ok) fail(errMsg(r));
  const byId = Object.fromEntries(r.data.map(c => [c.id, c]));
  for (const p of out) {
    const c = byId[p.clientId];
    if (!c) fail('Project not found. It may have been deleted — refresh the page.');
    if (!p.platforms.length) fail(`Enable at least one platform for ${c.name}.`);
    for (const pl of p.platforms) if (!PLATFORMS.includes(pl) || !c.platforms.includes(pl)) fail(`Invalid platform for ${c.name}: ${pl}`);
  }
  return out;
}
async function getLogin(loginId) {
  if (!UUID.test(String(loginId || ''))) fail('Client login not found.');
  const r = await rest('GET', `/client_logins?id=eq.${enc(loginId)}&select=*`);
  if (!r.ok) fail(errMsg(r));
  if (!r.data[0]) fail('Client login not found. It may have been removed — refresh the page.');
  return r.data[0];
}
async function emailTaken(email, exceptId) {
  const r = await rest('GET', `/client_logins?username=eq.${enc(email)}&select=id`);
  if (!r.ok) fail(errMsg(r));
  return r.data.some(x => x.id !== exceptId);
}
async function setProjects(loginId, projects) {
  const r = await rest('POST', '/rpc/admin_set_login_projects', { p_login: loginId, p_projects: projects });
  if (!r.ok) fail(errMsg(r));
}
async function loginWithProjects(loginId) {
  const l = await getLogin(loginId);
  const p = await rest('GET', `/client_login_projects?login_id=eq.${enc(loginId)}&select=client_id,platforms,created_at&order=created_at.asc`);
  if (!p.ok) fail(errMsg(p));
  return { ...l, projects: p.data };
}
function checkPassword(p) {
  if (typeof p !== 'string' || p.length < 8) fail('Password must be at least 8 characters.');
}
const BAN_FOREVER = '876000h';

// One email + one password per client login, any number of projects.
async function createClientLogin(b) {
  const email = String(b.email || '').trim().toLowerCase();
  if (!EMAIL.test(email)) fail('Enter a valid email address.');
  checkPassword(b.password);
  const projects = await checkProjects(b.projects);
  if (await emailTaken(email)) fail('That email already has a client login. Edit it to add more projects.');
  const active = b.active !== false;

  const u = await auth('POST', '/admin/users', {
    email, password: b.password, email_confirm: true,
    app_metadata: { role: 'client' },
    ...(active ? {} : { ban_duration: BAN_FOREVER }),
  });
  if (!u.ok) fail(/already/i.test(errMsg(u)) ? 'That email is already registered.' : errMsg(u));
  const userId = u.data.id;

  try {
    const p = await rest('POST', '/profiles', { id: userId, role: 'client', name: email });
    if (!p.ok) fail(errMsg(p));
    const a = await rest('POST', '/client_logins', { user_id: userId, username: email, active, created_at: Date.now() });
    if (!a.ok) fail(errMsg(a));
    await setProjects(a.data[0].id, projects);
    return { login: await loginWithProjects(a.data[0].id) };
  } catch (e) {
    await auth('DELETE', '/admin/users/' + userId); // roll back (login row + projects are removed with the user)
    await rest('DELETE', `/client_logins?user_id=eq.${enc(userId)}`);
    throw e;
  }
}

async function updateClientLogin(b) {
  const row = await getLogin(b.loginId);
  const email = String(b.email || row.username).trim().toLowerCase();
  if (!EMAIL.test(email)) fail('Enter a valid email address.');
  if (b.password) checkPassword(b.password);
  const projects = await checkProjects(b.projects);
  if (email !== row.username && await emailTaken(email, row.id)) fail('That email already has a client login.');
  const active = b.active !== false;

  if (row.user_id) {
    const attrs = { ban_duration: active ? 'none' : BAN_FOREVER };
    if (email !== row.username) { attrs.email = email; attrs.email_confirm = true; }
    if (b.password) attrs.password = b.password;
    const u = await auth('PUT', '/admin/users/' + row.user_id, attrs);
    if (!u.ok) fail(/already/i.test(errMsg(u)) ? 'That email is already registered.' : errMsg(u));
  }
  const a = await rest('PATCH', `/client_logins?id=eq.${enc(row.id)}`, { username: email, active });
  if (!a.ok) fail(errMsg(a));
  await setProjects(row.id, projects);
  return { login: await loginWithProjects(row.id) };
}

async function deleteClientLogin(b) {
  if (!UUID.test(String(b.loginId || ''))) fail('Client login not found.');
  const r = await rest('GET', `/client_logins?id=eq.${enc(b.loginId)}&select=*`);
  if (!r.ok) fail(errMsg(r));
  const row = r.data[0];
  if (!row) return { ok: true };
  if (row.user_id) {
    const u = await auth('DELETE', '/admin/users/' + row.user_id);
    if (!u.ok && u.status !== 404) fail(errMsg(u));
  }
  const d = await rest('DELETE', `/client_logins?id=eq.${enc(row.id)}`);
  if (!d.ok) fail(errMsg(d));
  return { ok: true };
}

async function updateSelf(b, me) {
  const email = String(b.email || '').trim().toLowerCase();
  if (!EMAIL.test(email)) fail('Enter a valid email address.');
  const taken = await rest('GET', `/client_logins?username=eq.${enc(email)}&select=id`);
  if (taken.ok && taken.data.length) fail('That email is already used by a client login.');
  const u = await auth('PUT', '/admin/users/' + me.id, { email, email_confirm: true });
  if (!u.ok) fail(/already/i.test(errMsg(u)) ? 'That email is already registered.' : errMsg(u));
  return { ok: true, email };
}

const ACTIONS = { createClientLogin, updateClientLogin, deleteClientLogin, updateSelf };

module.exports = async (req, res) => {
  try { await handle(req, res); } catch (e) {
    console.error(e);
    if (!res.writableEnded) send(res, 500, { error: 'Server error: ' + ((e && e.message) || e) });
  }
};

async function handle(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' });
  const e = env();
  if (!e.ok) return send(res, 500, { error: 'Server is missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.' });
  if (e.serviceIsPublic) return send(res, 503, { error: KEY_HELP('SUPABASE_SECRET_KEY in Vercel contains the publishable (public) key, not the secret key.') });
  if (!e.adminOk) return send(res, 503, { error: 'Client logins can only be managed after SUPABASE_SECRET_KEY is added in Vercel → Settings → Environment Variables (then redeploy).' });

  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return send(res, 401, { error: 'Not signed in.' });
  const me = await auth('GET', '/user', null, token);
  if (!me.ok || !me.data || !me.data.id) return send(res, 401, { error: 'Your session has expired. Please sign in again.' });

  // 1) Is the caller the admin? Read with the caller's own session (RLS lets everyone read their own profile),
  //    so a wrong secret key can no longer be reported as "Only the admin can do this."
  const own = await userRest('GET', `/profiles?id=eq.${enc(me.data.id)}&select=role`, token);
  if (!own.ok) return send(res, 502, { error: 'Could not read your profile from the database: ' + errMsg(own) });
  if (!own.data[0] || own.data[0].role !== 'admin') return send(res, 403, { error: 'Only the admin can do this.' });

  // 2) Does the secret key actually work for this Supabase project? It must see the same profile.
  const prof = await rest('GET', `/profiles?id=eq.${enc(me.data.id)}&select=role`);
  if (!prof.ok) return send(res, 503, { error: KEY_HELP(`Supabase rejected SUPABASE_SECRET_KEY (${errMsg(prof)}).`) });
  if (!prof.data[0]) return send(res, 503, { error: KEY_HELP('SUPABASE_SECRET_KEY in Vercel is not a secret key for this project (it can’t see your admin profile).') });

  const body = await readBody(req);
  const fn = ACTIONS[body.action];
  if (!fn) return send(res, 400, { error: 'Unknown action.' });
  try {
    send(res, 200, await fn(body, me.data));
  } catch (e) {
    if (!e.expected) console.error(e);
    send(res, e.expected ? 400 : 500, { error: e.expected ? e.message : 'Server error: ' + ((e && e.message) || e) });
  }
}
