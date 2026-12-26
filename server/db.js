'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = path.resolve(process.cwd(), process.env.DB_PATH || './data/crm.sqlite');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);

// Enable WAL mode & foreign keys
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

function initSchema() {
  db.exec(`
    -- Application settings (key-value store; never stores secrets in client-visible fields)
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Tasks
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      due_date TEXT DEFAULT '',
      due_time TEXT DEFAULT '',
      due_at TEXT DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('high','medium','low')),
      category TEXT DEFAULT 'General',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','in_progress','completed','overdue','cancelled')),
      notes TEXT DEFAULT '',
      snoozed_until TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date);
    CREATE INDEX IF NOT EXISTS idx_tasks_due_at ON tasks(due_at);
    CREATE INDEX IF NOT EXISTS idx_tasks_priority ON tasks(priority);

    -- Schedule events (appointments, meetings, personal activities, scheduled tasks)
    CREATE TABLE IF NOT EXISTS schedule_events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      event_type TEXT NOT NULL DEFAULT 'appointment' CHECK(event_type IN ('appointment','meeting','personal','task')),
      start_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT DEFAULT '',
      start_at TEXT NOT NULL,
      end_at TEXT DEFAULT '',
      location TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','completed','cancelled')),
      related_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
      reminder_minutes INTEGER DEFAULT 15,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_events_start_date ON schedule_events(start_date);
    CREATE INDEX IF NOT EXISTS idx_events_start_at ON schedule_events(start_at);

    -- Smart Reminders (one-time & recurring)
    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      remind_at TEXT NOT NULL,
      date TEXT NOT NULL,
      time TEXT NOT NULL,
      recurrence TEXT NOT NULL DEFAULT 'none' CHECK(recurrence IN ('none','daily','weekly','monthly','custom')),
      recurrence_interval INTEGER DEFAULT 1,
      recurrence_days TEXT DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'upcoming' CHECK(status IN ('upcoming','overdue','snoozed','completed','cancelled')),
      snoozed_until TEXT DEFAULT '',
      last_notified_at TEXT DEFAULT '',
      sound_enabled INTEGER NOT NULL DEFAULT 1,
      related_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
      related_event_id TEXT REFERENCES schedule_events(id) ON DELETE SET NULL,
      dedupe_key TEXT UNIQUE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_reminders_status ON reminders(status);
    CREATE INDEX IF NOT EXISTS idx_reminders_remind_at ON reminders(remind_at);
    CREATE INDEX IF NOT EXISTS idx_reminders_date ON reminders(date);

    -- Notes
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT DEFAULT '',
      plain_text TEXT DEFAULT '',
      category TEXT DEFAULT 'General',
      tags TEXT DEFAULT '[]',
      pinned INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual' CHECK(source IN ('manual','ai','voice')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notes_pinned ON notes(pinned DESC, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notes_category ON notes(category);

    -- Automatic Daily Diary
    CREATE TABLE IF NOT EXISTS diary_entries (
      id TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      entry_date TEXT NOT NULL,
      entry_time TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general' CHECK(category IN ('task','reminder','note','schedule','ai','manual','general')),
      action_type TEXT NOT NULL DEFAULT 'activity',
      source TEXT NOT NULL DEFAULT 'auto' CHECK(source IN ('auto','manual')),
      related_entity_type TEXT DEFAULT '',
      related_entity_id TEXT DEFAULT '',
      dedupe_key TEXT UNIQUE,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_diary_date ON diary_entries(entry_date DESC, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_diary_category ON diary_entries(category);

    -- AI Conversation History
    CREATE TABLE IF NOT EXISTS ai_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL DEFAULT 'default',
      role TEXT NOT NULL CHECK(role IN ('user','assistant','system')),
      content TEXT NOT NULL,
      language TEXT DEFAULT 'auto',
      input_mode TEXT NOT NULL DEFAULT 'text' CHECK(input_mode IN ('text','voice')),
      tool_calls_json TEXT DEFAULT '[]',
      pending_confirmation_json TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_messages_session ON ai_messages(session_id, created_at ASC);

    -- AI Action Logs
    CREATE TABLE IF NOT EXISTS ai_action_logs (
      id TEXT PRIMARY KEY,
      function_name TEXT NOT NULL,
      args_json TEXT DEFAULT '{}',
      result_json TEXT DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'executed' CHECK(status IN ('executed','pending_confirmation','confirmed','rejected','failed')),
      input_mode TEXT NOT NULL DEFAULT 'text',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_logs_created ON ai_action_logs(created_at DESC);

    -- Saved AI Reports (Daily/Weekly Diary & Productivity)
    CREATE TABLE IF NOT EXISTS ai_reports (
      id TEXT PRIMARY KEY,
      report_type TEXT NOT NULL,
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      content_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_reports_type ON ai_reports(report_type, created_at DESC);
  `);

  const defaults = {
    crm_name: process.env.DEFAULT_CRM_NAME || 'MA Personal CRM',
    user_name: process.env.DEFAULT_USER_NAME || 'Muhammad Anas',
    timezone: process.env.DEFAULT_TIMEZONE || 'Asia/Karachi',
    language: 'auto',
    theme: 'light',
    notifications_enabled: 'true',
    sound_enabled: 'true',
    sound_tone: 'chime',
    voice_enabled: 'true',
    voice_auto_speak: 'true',
    voice_lang: 'en-US',
    voice_rate: '1.0',
    gemini_model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
  };

  const now = new Date().toISOString();
  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)'
  );
  for (const [k, v] of Object.entries(defaults)) {
    insertSetting.run(k, String(v), now);
  }
}

initSchema();

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const row of rows) out[row.key] = row.value;
  return out;
}

function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, String(value), now);
}

function runTransaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = {
  db,
  DB_PATH,
  getSettings,
  getSetting,
  setSetting,
  runTransaction
};
