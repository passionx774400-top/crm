'use strict';

const crypto = require('crypto');
const store = require('./store');

function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

async function getTimezone() {
  return store.getSetting('timezone', process.env.DEFAULT_TIMEZONE || 'Asia/Karachi');
}

function formatInTimezone(dateInput = new Date(), tz = 'Asia/Karachi') {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) {
    return formatInTimezone(new Date(), tz);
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

function localToUtcIso(dateStr, timeStr = '09:00', tz = 'Asia/Karachi') {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  const safeTime = /^\d{2}:\d{2}$/.test(timeStr || '') ? timeStr : '09:00';
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = safeTime.split(':').map(Number);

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
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[\s\S]*?>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

async function logDiary({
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
  const tz = await getTimezone();
  const { date, time, iso } = formatInTimezone(now, tz);
  const id = uid('dry');
  const createdAt = new Date().toISOString();

  if (dedupe_key) {
    const all = await store.listAll('diary_entries');
    const existing = all.find(e => e.dedupe_key === dedupe_key);
    if (existing) return existing;
  }

  try {
    return await store.insertRow('diary_entries', {
      id,
      description: String(description).trim(),
      entry_date: date,
      entry_time: time,
      timestamp: iso,
      category,
      action_type,
      source,
      related_entity_type: related_entity_type || '',
      related_entity_id: related_entity_id || '',
      dedupe_key: dedupe_key || null,
      created_at: createdAt
    });
  } catch (err) {
    if (/unique|duplicate/i.test(String(err.message || ''))) {
      const all = await store.listAll('diary_entries');
      return all.find(e => e.dedupe_key === dedupe_key) || null;
    }
    throw err;
  }
}

function computeNextReminderTime(reminder, tz = 'Asia/Karachi') {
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
