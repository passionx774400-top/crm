'use strict';

const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const DEFAULT_SETTINGS = {
  crm_name: process.env.DEFAULT_CRM_NAME || 'MA Personal CRM',
  crm_logo: '',
  user_name: process.env.DEFAULT_USER_NAME || 'Muhammad Anas',
  admin_avatar: '',
  timezone: process.env.DEFAULT_TIMEZONE || 'Asia/Karachi',
  language: 'auto',
  theme: 'light',
  primary_color: '#2346d8',
  sidebar_bg: '#0f1322',
  sidebar_text: '#c9d0de',
  notifications_enabled: 'true',
  sound_enabled: 'true',
  sound_tone: 'chime',
  voice_enabled: 'true',
  voice_auto_speak: 'true',
  voice_lang: 'en-US',
  voice_rate: '1.0',
  gemini_model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
};

const TABLES = {
  settings: 'pcrm_settings',
  tasks: 'pcrm_tasks',
  schedule_events: 'pcrm_schedule_events',
  reminders: 'pcrm_reminders',
  notes: 'pcrm_notes',
  diary_entries: 'pcrm_diary_entries',
  ai_messages: 'pcrm_ai_messages',
  ai_action_logs: 'pcrm_ai_action_logs',
  ai_reports: 'pcrm_ai_reports'
};

function cleanEnv(val) {
  return String(val || '').trim().replace(/^["']|["']$/g, '');
}

function getSupabaseEnv() {
  const url = cleanEnv(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL).replace(/\/+$/, '');
  const secretKey = cleanEnv(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY);
  const publishableKey = cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY);
  const serverKey = secretKey || publishableKey;
  const configured = Boolean(url && serverKey && !serverKey.startsWith('YOUR_'));
  return { url, publishableKey, hasSecretKey: Boolean(secretKey && !secretKey.startsWith('YOUR_')), hasPublishableKey: Boolean(publishableKey && !publishableKey.startsWith('YOUR_')), serverKey, configured };
}

let supaClient = null;
let supaAuthClient = null;
function getSupabaseClient() {
  const env = getSupabaseEnv();
  if (!env.configured) return null;
  if (!supaClient) {
    supaClient = createClient(env.url, env.serverKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }
  return supaClient;
}

function getSupabaseAuthClient() {
  const env = getSupabaseEnv();
  if (!env.configured) return null;
  if (!supaAuthClient) {
    supaAuthClient = createClient(env.url, env.publishableKey || env.serverKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }
  return supaAuthClient;
}

/* ===================== LAZY LOCAL SQLITE FALLBACK ===================== */
let sqliteDb = null;
function getSqlite() {
  if (sqliteDb) return sqliteDb;
  const { DatabaseSync } = require('node:sqlite');
  const defaultPath = process.env.VERCEL ? '/tmp/crm.sqlite' : './data/crm.sqlite';
  const dbPath = path.resolve(process.cwd(), process.env.DB_PATH || defaultPath);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  sqliteDb = new DatabaseSync(dbPath);
  sqliteDb.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT DEFAULT '', due_date TEXT DEFAULT '',
      due_time TEXT DEFAULT '', due_at TEXT DEFAULT '', priority TEXT NOT NULL DEFAULT 'medium',
      category TEXT DEFAULT 'General', status TEXT NOT NULL DEFAULT 'pending', notes TEXT DEFAULT '',
      snoozed_until TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS schedule_events (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT DEFAULT '', event_type TEXT NOT NULL DEFAULT 'appointment',
      start_date TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT DEFAULT '', start_at TEXT NOT NULL,
      end_at TEXT DEFAULT '', location TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'scheduled',
      related_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL, reminder_minutes INTEGER DEFAULT 15,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT DEFAULT '', remind_at TEXT NOT NULL,
      date TEXT NOT NULL, time TEXT NOT NULL, recurrence TEXT NOT NULL DEFAULT 'none',
      recurrence_interval INTEGER DEFAULT 1, recurrence_days TEXT DEFAULT '[]', status TEXT NOT NULL DEFAULT 'upcoming',
      snoozed_until TEXT DEFAULT '', last_notified_at TEXT DEFAULT '', sound_enabled INTEGER NOT NULL DEFAULT 1,
      related_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
      related_event_id TEXT REFERENCES schedule_events(id) ON DELETE SET NULL,
      dedupe_key TEXT UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, content TEXT DEFAULT '', plain_text TEXT DEFAULT '',
      category TEXT DEFAULT 'General', tags TEXT DEFAULT '[]', pinned INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS diary_entries (
      id TEXT PRIMARY KEY, description TEXT NOT NULL, entry_date TEXT NOT NULL, entry_time TEXT NOT NULL,
      timestamp TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'general', action_type TEXT NOT NULL DEFAULT 'activity',
      source TEXT NOT NULL DEFAULT 'auto', related_entity_type TEXT DEFAULT '', related_entity_id TEXT DEFAULT '',
      dedupe_key TEXT UNIQUE, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ai_messages (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL DEFAULT 'default', role TEXT NOT NULL, content TEXT NOT NULL,
      language TEXT DEFAULT 'auto', input_mode TEXT NOT NULL DEFAULT 'text', tool_calls_json TEXT DEFAULT '[]',
      pending_confirmation_json TEXT DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ai_action_logs (
      id TEXT PRIMARY KEY, function_name TEXT NOT NULL, args_json TEXT DEFAULT '{}', result_json TEXT DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'executed', input_mode TEXT NOT NULL DEFAULT 'text', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ai_reports (
      id TEXT PRIMARY KEY, report_type TEXT NOT NULL, period_start TEXT NOT NULL, period_end TEXT NOT NULL,
      content_json TEXT NOT NULL, created_at TEXT NOT NULL
    );
  `);
  const now = new Date().toISOString();
  const ins = sqliteDb.prepare('INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, String(v), now);
  return sqliteDb;
}

function isSupabaseMode() {
  return getSupabaseEnv().configured;
}

/* ===================== GENERIC ASYNC TABLE OPS ===================== */
async function listAll(table) {
  if (isSupabaseMode()) {
    const sb = getSupabaseClient();
    const { data, error } = await sb.from(TABLES[table]).select('*');
    if (error) throw new Error(formatSupaErr(error, TABLES[table]));
    return data || [];
  }
  return getSqlite().prepare(`SELECT * FROM ${table}`).all();
}

async function getById(table, id, pk = 'id') {
  if (isSupabaseMode()) {
    const sb = getSupabaseClient();
    const { data, error } = await sb.from(TABLES[table]).select('*').eq(pk, id).maybeSingle();
    if (error) throw new Error(formatSupaErr(error, TABLES[table]));
    return data || null;
  }
  return getSqlite().prepare(`SELECT * FROM ${table} WHERE ${pk} = ?`).get(id) || null;
}

async function insertRow(table, row) {
  if (isSupabaseMode()) {
    const sb = getSupabaseClient();
    const { data, error } = await sb.from(TABLES[table]).insert(row).select().single();
    if (error) throw new Error(formatSupaErr(error, TABLES[table]));
    return data;
  }
  const cols = Object.keys(row);
  const placeholders = cols.map(() => '?').join(', ');
  const vals = cols.map(c => row[c] === undefined ? null : row[c]);
  getSqlite().prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`).run(...vals);
  const pk = table === 'settings' ? 'key' : 'id';
  return getById(table, row[pk], pk);
}

async function upsertRow(table, row, conflictCol = 'id') {
  if (isSupabaseMode()) {
    const sb = getSupabaseClient();
    const { data, error } = await sb.from(TABLES[table]).upsert(row, { onConflict: conflictCol }).select().single();
    if (error) throw new Error(formatSupaErr(error, TABLES[table]));
    return data;
  }
  const cols = Object.keys(row);
  const placeholders = cols.map(() => '?').join(', ');
  const updates = cols.filter(c => c !== conflictCol).map(c => `${c} = excluded.${c}`).join(', ');
  const vals = cols.map(c => row[c] === undefined ? null : row[c]);
  getSqlite().prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders}) ON CONFLICT(${conflictCol}) DO UPDATE SET ${updates}`).run(...vals);
  return getById(table, row[conflictCol], conflictCol);
}

async function updateRow(table, id, patch, pk = 'id') {
  if (isSupabaseMode()) {
    const sb = getSupabaseClient();
    const { data, error } = await sb.from(TABLES[table]).update(patch).eq(pk, id).select().maybeSingle();
    if (error) throw new Error(formatSupaErr(error, TABLES[table]));
    return data || null;
  }
  const cols = Object.keys(patch);
  if (!cols.length) return getById(table, id, pk);
  const setSql = cols.map(c => `${c} = ?`).join(', ');
  const vals = cols.map(c => patch[c] === undefined ? null : patch[c]);
  getSqlite().prepare(`UPDATE ${table} SET ${setSql} WHERE ${pk} = ?`).run(...vals, id);
  return getById(table, id, pk);
}

async function deleteRow(table, id, pk = 'id') {
  if (isSupabaseMode()) {
    const sb = getSupabaseClient();
    const { error } = await sb.from(TABLES[table]).delete().eq(pk, id);
    if (error) throw new Error(formatSupaErr(error, TABLES[table]));
    return true;
  }
  getSqlite().prepare(`DELETE FROM ${table} WHERE ${pk} = ?`).run(id);
  return true;
}

async function clearTable(table) {
  if (isSupabaseMode()) {
    const sb = getSupabaseClient();
    const pk = table === 'settings' ? 'key' : 'id';
    const { error } = await sb.from(TABLES[table]).delete().neq(pk, '__never__');
    if (error) throw new Error(formatSupaErr(error, TABLES[table]));
    return true;
  }
  getSqlite().prepare(`DELETE FROM ${table}`).run();
  return true;
}

/* ===================== SETTINGS HELPERS ===================== */
async function getSettings() {
  try {
    const rows = await listAll('settings');
    const merged = { ...DEFAULT_SETTINGS };
    for (const r of rows) merged[r.key] = r.value;
    if (isSupabaseMode() && rows.length === 0) {
      // Seed default crm_name row on first admin login if pcrm_settings is empty
      upsertRow('settings', { key: 'crm_name', value: DEFAULT_SETTINGS.crm_name, updated_at: new Date().toISOString() }, 'key').catch(() => {});
    }
    return merged;
  } catch (err) {
    console.error('[store.getSettings] Supabase/DB error:', err.message);
    return { ...DEFAULT_SETTINGS, _settingsWarning: err.message };
  }
}

async function getSetting(key, fallback = '') {
  const all = await getSettings();
  return all[key] !== undefined ? all[key] : fallback;
}

async function setSetting(key, value) {
  await upsertRow('settings', { key, value: String(value), updated_at: new Date().toISOString() }, 'key');
}

/* ===================== HEALTH CHECK ===================== */
async function checkHealth() {
  const supaEnv = getSupabaseEnv();
  const mode = supaEnv.configured ? 'supabase' : 'sqlite';
  const info = {
    ok: true,
    backend: 'online',
    runtime: process.env.VERCEL ? 'vercel-serverless' : 'node-server',
    database: mode,
    supabase: {
      configured: supaEnv.configured,
      url: supaEnv.url || null,
      hasSecretKey: supaEnv.hasSecretKey,
      hasPublishableKey: supaEnv.hasPublishableKey,
      connected: false,
      tablesReady: false,
      hint: ''
    },
    gemini: {
      configured: Boolean((process.env.GEMINI_API_KEY || '').trim().length > 10),
      model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
    },
    time: new Date().toISOString()
  };

  if (supaEnv.configured) {
    try {
      const sb = getSupabaseClient();
      const { error } = await sb.from(TABLES.settings).select('key').limit(1);
      if (error) {
        if (error.code === 'PGRST205' || error.code === '42P01' || /does not exist|schema cache/i.test(error.message || '')) {
          info.supabase.connected = true;
          info.supabase.tablesReady = false;
          info.ok = false;
          info.supabase.hint = 'Supabase is reachable, but Personal CRM tables (pcrm_*) are not created yet. Run supabase/personal_crm_schema.sql in Supabase SQL Editor (non-destructive).';
        } else {
          info.ok = false;
          info.supabase.hint = `Supabase connection error: ${error.message}`;
        }
      } else {
        info.supabase.connected = true;
        info.supabase.tablesReady = true;
      }
    } catch (err) {
      info.ok = false;
      info.supabase.hint = `Supabase unreachable: ${err.message}`;
    }
  } else {
    try {
      getSqlite().prepare('SELECT 1').get();
      info.supabase.hint = process.env.VERCEL
        ? 'Running in temporary fallback mode. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel Environment Variables for persistent Supabase PostgreSQL storage.'
        : 'Using local SQLite database (data/crm.sqlite). Set SUPABASE_URL and SUPABASE_SECRET_KEY to use Supabase PostgreSQL.';
    } catch (err) {
      info.ok = false;
      info.supabase.hint = `Local SQLite error: ${err.message}`;
    }
  }

  return info;
}

function formatSupaErr(error, tableName) {
  const code = error.code || 'SUPABASE_ERR';
  const msg = error.message || 'Supabase database error.';
  if (code === 'PGRST205' || code === '42P01' || /schema cache|does not exist/i.test(msg)) {
    return `[${code}] Supabase table "${tableName}": ${msg}. (Verify supabase/personal_crm_schema.sql was run on this project and reload schema cache.)`;
  }
  return `[${code}] ${msg}`;
}

module.exports = {
  TABLES,
  DEFAULT_SETTINGS,
  cleanEnv,
  isSupabaseMode,
  getSupabaseEnv,
  getSupabaseClient,
  getSupabaseAuthClient,
  listAll,
  getById,
  insertRow,
  upsertRow,
  updateRow,
  deleteRow,
  clearTable,
  getSettings,
  getSetting,
  setSetting,
  checkHealth
};
