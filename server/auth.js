'use strict';

const store = require('./store');

async function getPublicAuthConfig() {
  const env = store.getSupabaseEnv();
  let branding = {
    crm_name: store.DEFAULT_SETTINGS.crm_name,
    crm_logo: '',
    primary_color: store.DEFAULT_SETTINGS.primary_color,
    theme: store.DEFAULT_SETTINGS.theme
  };
  try {
    const s = await store.getSettings();
    branding = {
      crm_name: s.crm_name || branding.crm_name,
      crm_logo: s.crm_logo || '',
      primary_color: s.primary_color || branding.primary_color,
      theme: s.theme || branding.theme
    };
  } catch {}
  return {
    supabaseConfigured: Boolean(env.configured && env.hasPublishableKey),
    supabaseUrl: env.configured ? env.url : '',
    supabaseAnonKey: env.hasPublishableKey ? env.publishableKey : '',
    isVercel: Boolean(process.env.VERCEL),
    branding
  };
}

function extractToken(req) {
  const authHeader = String(req.headers.authorization || '');
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (match) return match[1].trim();
  // EventSource cannot send Authorization headers, so allow ?token= on SSE stream only
  if (req.path === '/events/stream' && req.query && typeof req.query.token === 'string') {
    return req.query.token.trim();
  }
  return '';
}

async function checkAdminAuthorization(user) {
  const email = (user.email || '').toLowerCase();
  const allowList = store.cleanEnv(process.env.ADMIN_EMAILS || process.env.ADMIN_EMAIL)
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);

  if (allowList.length > 0) {
    return allowList.includes(email);
  }

  const appRole = user.app_metadata && user.app_metadata.role;
  if (appRole && appRole !== 'admin') {
    return false;
  }

  // If SUPABASE_SECRET_KEY is configured and a `profiles` table exists, verify role='admin'
  const env = store.getSupabaseEnv();
  if (env.hasSecretKey) {
    try {
      const sb = store.getSupabaseClient();
      const { data: ownRow, error } = await sb.from('profiles').select('role').eq('id', user.id).maybeSingle();
      if (!error && ownRow) {
        return ownRow.role === 'admin';
      }
      if (!error && !ownRow) {
        const { data: anyAdmin } = await sb.from('profiles').select('id').eq('role', 'admin').limit(1);
        if (Array.isArray(anyAdmin) && anyAdmin.length > 0) {
          return false;
        }
      }
    } catch {}
  }

  return true;
}

async function requireAuth(req, res, next) {
  const env = store.getSupabaseEnv();
  if (!env.configured || !env.hasPublishableKey) {
    if (process.env.VERCEL) {
      return res.status(401).json({ error: 'Supabase Authentication is not configured on the server.' });
    }
    // Local SQLite development mode without Supabase configured
    req.user = { id: 'local-user', email: 'local@crm.local', name: 'Local User', isAdmin: true, mode: 'local' };
    return next();
  }

  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }

  try {
    const sb = store.getSupabaseAuthClient();
    const { data, error } = await sb.auth.getUser(token);
    if (error || !data || !data.user) {
      return res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
    }
    const u = data.user;
    const meta = u.user_metadata || {};
    const isAdmin = await checkAdminAuthorization(u);
    req.user = {
      id: u.id,
      email: u.email || '',
      name: meta.full_name || meta.name || (u.email ? u.email.split('@')[0] : 'Admin'),
      isAdmin,
      mode: 'supabase'
    };
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Could not verify authentication session.' });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.isAdmin !== true) {
    return res.status(403).json({ error: 'Access denied: administrator privileges are required.' });
  }
  return next();
}

module.exports = {
  getPublicAuthConfig,
  requireAuth,
  requireAdmin
};
