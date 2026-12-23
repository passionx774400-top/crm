'use strict';

const crypto = require('crypto');
const { db, getSetting } = require('./db');

function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function getTimezone() {
  return getSetting('timezone', process.env.DEFAULT_TIMEZONE || 'Asia/Karachi');
}

/**
 * Format a Date into { date: 'YYYY-MM-DD', time: 'HH:MM', iso: '...' } in the configured IANA timezone.
 */
function formatInTimezone(dateInput = new Date(), tz = getTimezone()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return formatInTimezone(now, tz);
  }
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).formatToParts(d);
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    const hour = map.hour === '24' ? '00' : map.hour;
    return {
      date: `${map.year}-${map.month}-${map.day}`,
      time: `${hour}:${map.minute}`,
      iso: d.toISOString()
    };
  } catch {
    return {
      date: d.toISOString().slice(0, 10),
      time: d.toISOString().slice(11, 16),
      iso: d.toISOString()
    };
  }
}

/**
 * Convert a local YYYY-MM-DD and HH:MM in the given IANA timezone to a UTC ISO string.
 */
function localToUtcIso(dateStr, timeStr = '09:00', tz = getTimezone()) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  const safeTime = /^\d{2}:\d{2}$/.test(timeStr || '') ? timeStr : '09:00';
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = safeTime.split(':').map(Number);

  // Start with UTC guess and adjust by timezone offset at that instant
  const guessUtc = new Date(Date.UTC(y, m - 1, d, hh, mm, 0));
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    const parts = Object.fromEntries(fmt.formatToParts(guessUtc).map(p => [p.type, p.value]));
    const tzAsUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour === '24' ? '00' : parts.hour),
      Number(parts.minute),
      Number(parts.second)
    );
    const offsetMs = tzAsUtc - guessUtc.getTime();
    return new Date(guessUtc.getTime() - offsetMs).toISOString();
  } catch {
    return guessUtc.toISOString();
  }
}

function addDaysToDateStr(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function stripHtml(html = '') {
  return String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeNoteHtml(html = '') {
  // Basic server-side sanitization removing dangerous tags/event handlers
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[\s\S]*?>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

/**
 * Automatically log a real CRM activity to diary_entries with optional deduplication.
 */
function logDiary({
  description,
  category = 'general',
  action_type = 'activity',
  source = 'auto',
  related_entity_type = '',
  related_entity_id = '',
  dedupe_key = null,
  timestamp = null
}) {
  const now = timestamp ? new Date(timestamp) : new Date();
  const tz = getTimezone();
  const { date, time, iso } = formatInTimezone(now, tz);
  const id = uid('dry');
  const createdAt = new Date().toISOString();

  if (dedupe_key) {
    const existing = db.prepare('SELECT id FROM diary_entries WHERE dedupe_key = ?').get(dedupe_key);
    if (existing) return existing;
  }

  try {
    db.prepare(`
      INSERT INTO diary_entries (
        id, description, entry_date, entry_time, timestamp,
        category, action_type, source, related_entity_type, related_entity_id,
        dedupe_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      String(description).trim(),
      date,
      time,
      iso,
      category,
      action_type,
      source,
      related_entity_type || '',
      related_entity_id || '',
      dedupe_key || null,
      createdAt
    );
    return db.prepare('SELECT * FROM diary_entries WHERE id = ?').get(id);
  } catch (err) {
    if (String(err.message || '').includes('UNIQUE')) {
      return db.prepare('SELECT * FROM diary_entries WHERE dedupe_key = ?').get(dedupe_key);
    }
    throw err;
  }
}

/**
 * Compute next occurrence for a recurring reminder.
 */
function computeNextReminderTime(reminder, tz = getTimezone()) {
  const baseDate = reminder.date || formatInTimezone(new Date(), tz).date;
  const time = reminder.time || '09:00';
  const interval = Math.max(1, Number(reminder.recurrence_interval) || 1);

  if (reminder.recurrence === 'daily') {
    const nextDate = addDaysToDateStr(baseDate, interval);
    return { date: nextDate, time, remind_at: localToUtcIso(nextDate, time, tz) };
  }
  if (reminder.recurrence === 'weekly') {
    const nextDate = addDaysToDateStr(baseDate, 7 * interval);
    return { date: nextDate, time, remind_at: localToUtcIso(nextDate, time, tz) };
  }
  if (reminder.recurrence === 'monthly') {
    const [y, m, d] = baseDate.split('-').map(Number);
    const target = new Date(Date.UTC(y, m - 1 + interval, 1));
    const maxDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(d, maxDay));
    const nextDate = target.toISOString().slice(0, 10);
    return { date: nextDate, time, remind_at: localToUtcIso(nextDate, time, tz) };
  }
  if (reminder.recurrence === 'custom') {
    let days = [];
    try { days = JSON.parse(reminder.recurrence_days || '[]'); } catch { days = []; }
    if (Array.isArray(days) && days.length > 0) {
      const validDays = days.map(Number).filter(n => n >= 0 && n <= 6);
      if (validDays.length > 0) {
        for (let offset = 1; offset <= 14; offset++) {
          const cand = addDaysToDateStr(baseDate, offset);
          const [cy, cm, cd] = cand.split('-').map(Number);
          const dow = new Date(Date.UTC(cy, cm - 1, cd)).getUTCDay();
          if (validDays.includes(dow)) {
            return { date: cand, time, remind_at: localToUtcIso(cand, time, tz) };
          }
        }
      }
    }
    const nextDate = addDaysToDateStr(baseDate, interval);
    return { date: nextDate, time, remind_at: localToUtcIso(nextDate, time, tz) };
  }
  return null;
}

module.exports = {
  uid,
  getTimezone,
  formatInTimezone,
  localToUtcIso,
  addDaysToDateStr,
  stripHtml,
  sanitizeNoteHtml,
  logDiary,
  computeNextReminderTime
};
