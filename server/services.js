'use strict';

const fs = require('fs');
const path = require('path');
const { db, getSettings, getSetting, setSetting, runTransaction } = require('./db');
const {
  uid,
  getTimezone,
  formatInTimezone,
  localToUtcIso,
  addDaysToDateStr,
  stripHtml,
  sanitizeNoteHtml,
  logDiary,
  computeNextReminderTime
} = require('./utils');

/* ===================== OVERDUE SYNC ===================== */
function syncOverdueStatuses() {
  const nowIso = new Date().toISOString();
  const tz = getTimezone();
  const todayStr = formatInTimezone(new Date(), tz).date;

  // Mark pending/in_progress tasks whose due_at is in the past (or due_date < today when no time) as overdue
  db.prepare(`
    UPDATE tasks
    SET status = 'overdue', updated_at = ?
    WHERE status IN ('pending', 'in_progress')
      AND (
        (due_at != '' AND due_at < ? AND (snoozed_until = '' OR snoozed_until < ?))
        OR (due_at = '' AND due_date != '' AND due_date < ?)
      )
  `).run(nowIso, nowIso, nowIso, todayStr);

  // Mark upcoming/snoozed reminders whose remind_at / snoozed_until is in the past as overdue
  db.prepare(`
    UPDATE reminders
    SET status = 'overdue', updated_at = ?
    WHERE (status = 'upcoming' AND remind_at < ?)
       OR (status = 'snoozed' AND snoozed_until != '' AND snoozed_until < ?)
  `).run(nowIso, nowIso, nowIso);
}

/* ===================== TASKS ===================== */
function listTasks(filters = {}) {
  syncOverdueStatuses();
  const where = [];
  const params = [];

  if (filters.status && filters.status !== 'all') {
    if (filters.status === 'high_priority') {
      where.push("priority = 'high' AND status NOT IN ('completed','cancelled')");
    } else {
      where.push('status = ?');
      params.push(filters.status);
    }
  }
  if (filters.priority && filters.priority !== 'all') {
    where.push('priority = ?');
    params.push(filters.priority);
  }
  if (filters.category && filters.category !== 'all') {
    where.push('category = ?');
    params.push(filters.category);
  }
  if (filters.due_date) {
    where.push('due_date = ?');
    params.push(filters.due_date);
  }
  if (filters.q) {
    const q = `%${String(filters.q).trim().toLowerCase()}%`;
    where.push('(LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(category) LIKE ? OR LOWER(notes) LIKE ?)');
    params.push(q, q, q, q);
  }

  const orderMap = {
    due_date: "CASE WHEN due_date = '' THEN 1 ELSE 0 END ASC, due_date ASC, due_time ASC, created_at DESC",
    priority: "CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END ASC, due_date ASC, created_at DESC",
    created_at: 'created_at DESC'
  };
  const orderBy = orderMap[filters.sort] || orderMap.due_date;

  const sql = `SELECT * FROM tasks ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${orderBy}`;
  return db.prepare(sql).all(...params);
}

function getTaskById(id) {
  return db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
}

function findTaskByQuery(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return null;
  const exact = db.prepare("SELECT * FROM tasks WHERE LOWER(title) = ? AND status != 'completed' ORDER BY created_at DESC LIMIT 1").get(q);
  if (exact) return exact;
  return db.prepare("SELECT * FROM tasks WHERE LOWER(title) LIKE ? AND status != 'completed' ORDER BY created_at DESC LIMIT 1").get(`%${q}%`)
    || db.prepare('SELECT * FROM tasks WHERE LOWER(title) LIKE ? ORDER BY created_at DESC LIMIT 1').get(`%${q}%`);
}

function createTask(input, opts = {}) {
  const tz = getTimezone();
  const nowIso = new Date().toISOString();
  const id = uid('tsk');
  const title = String(input.title || '').trim();
  if (!title) throw new Error('Task title is required.');

  const dueDate = input.due_date || '';
  const dueTime = input.due_time || '';
  const dueAt = dueDate ? localToUtcIso(dueDate, dueTime || '23:59', tz) : '';
  const priority = ['high', 'medium', 'low'].includes(input.priority) ? input.priority : 'medium';
  const status = ['pending', 'in_progress', 'completed', 'overdue', 'cancelled'].includes(input.status) ? input.status : 'pending';
  const category = String(input.category || 'General').trim() || 'General';

  db.prepare(`
    INSERT INTO tasks (
      id, title, description, due_date, due_time, due_at,
      priority, category, status, notes, snoozed_until,
      created_at, updated_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)
  `).run(
    id,
    title,
    String(input.description || '').trim(),
    dueDate,
    dueTime,
    dueAt,
    priority,
    category,
    status,
    String(input.notes || '').trim(),
    nowIso,
    nowIso,
    status === 'completed' ? nowIso : ''
  );

  // Optional auto-reminder if requested
  if (input.create_reminder && dueDate) {
    try {
      createReminder({
        title: `Task due: ${title}`,
        description: input.description || '',
        date: dueDate,
        time: dueTime || '09:00',
        recurrence: 'none',
        related_task_id: id
      }, { skipDiary: true });
    } catch {
      // Ignore duplicate reminder errors
    }
  }

  if (!opts.skipDiary) {
    logDiary({
      description: `Created task: "${title}"${dueDate ? ` (due ${dueDate}${dueTime ? ' ' + dueTime : ''})` : ''}`,
      category: 'task',
      action_type: 'created',
      related_entity_type: 'task',
      related_entity_id: id
    });
  }

  return getTaskById(id);
}

function updateTask(id, input, opts = {}) {
  const existing = getTaskById(id);
  if (!existing) throw new Error('Task not found.');

  const tz = getTimezone();
  const nowIso = new Date().toISOString();
  const title = input.title !== undefined ? String(input.title).trim() : existing.title;
  if (!title) throw new Error('Task title cannot be empty.');

  const description = input.description !== undefined ? String(input.description).trim() : existing.description;
  const dueDate = input.due_date !== undefined ? String(input.due_date || '') : existing.due_date;
  const dueTime = input.due_time !== undefined ? String(input.due_time || '') : existing.due_time;
  const dueAt = dueDate ? localToUtcIso(dueDate, dueTime || '23:59', tz) : '';
  const priority = ['high', 'medium', 'low'].includes(input.priority) ? input.priority : existing.priority;
  const category = input.category !== undefined ? (String(input.category).trim() || 'General') : existing.category;
  const notes = input.notes !== undefined ? String(input.notes).trim() : existing.notes;
  let status = ['pending', 'in_progress', 'completed', 'overdue', 'cancelled'].includes(input.status) ? input.status : existing.status;

  // If rescheduled into the future and was overdue, reset to pending
  const isRescheduled = dueDate !== existing.due_date || dueTime !== existing.due_time;
  if (isRescheduled && status === 'overdue' && dueAt && dueAt > nowIso) {
    status = 'pending';
  }

  const completedAt = status === 'completed'
    ? (existing.completed_at || nowIso)
    : '';

  db.prepare(`
    UPDATE tasks SET
      title = ?, description = ?, due_date = ?, due_time = ?, due_at = ?,
      priority = ?, category = ?, status = ?, notes = ?,
      snoozed_until = CASE WHEN ? THEN '' ELSE snoozed_until END,
      updated_at = ?, completed_at = ?
    WHERE id = ?
  `).run(
    title, description, dueDate, dueTime, dueAt,
    priority, category, status, notes,
    isRescheduled ? 1 : 0,
    nowIso, completedAt, id
  );

  // Keep linked reminders in sync if rescheduled
  if (isRescheduled && dueDate) {
    const newRemindAt = localToUtcIso(dueDate, dueTime || '09:00', tz);
    db.prepare(`
      UPDATE reminders
      SET date = ?, time = ?, remind_at = ?, status = 'upcoming', snoozed_until = '', updated_at = ?
      WHERE related_task_id = ? AND status IN ('upcoming', 'overdue', 'snoozed')
    `).run(dueDate, dueTime || '09:00', newRemindAt, nowIso, id);
  }

  if (!opts.skipDiary) {
    const actionType = status === 'completed' && existing.status !== 'completed'
      ? 'completed'
      : (isRescheduled ? 'rescheduled' : 'edited');
    const desc = actionType === 'completed'
      ? `Completed task: "${title}"`
      : actionType === 'rescheduled'
        ? `Rescheduled task "${title}" to ${dueDate}${dueTime ? ' at ' + dueTime : ''}`
        : `Edited task: "${title}"`;

    logDiary({
      description: desc,
      category: 'task',
      action_type: actionType,
      related_entity_type: 'task',
      related_entity_id: id
    });
  }

  return getTaskById(id);
}

function completeTask(id, opts = {}) {
  const existing = getTaskById(id);
  if (!existing) throw new Error('Task not found.');
  if (existing.status === 'completed') return existing;

  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE tasks SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?
  `).run(nowIso, nowIso, id);

  // Also complete any linked pending reminders
  db.prepare(`
    UPDATE reminders SET status = 'completed', completed_at = ?, updated_at = ?
    WHERE related_task_id = ? AND status IN ('upcoming', 'overdue', 'snoozed')
  `).run(nowIso, nowIso, id);

  if (!opts.skipDiary) {
    logDiary({
      description: `Completed task: "${existing.title}"`,
      category: 'task',
      action_type: 'completed',
      related_entity_type: 'task',
      related_entity_id: id,
      dedupe_key: `task_complete_${id}_${nowIso.slice(0, 16)}`
    });
  }

  return getTaskById(id);
}

function snoozeTask(id, { minutes, until_iso } = {}) {
  const existing = getTaskById(id);
  if (!existing) throw new Error('Task not found.');

  const tz = getTimezone();
  const targetDate = until_iso
    ? new Date(until_iso)
    : new Date(Date.now() + (Math.max(1, Number(minutes) || 30) * 60000));
  if (Number.isNaN(targetDate.getTime())) throw new Error('Invalid snooze time.');

  const { date, time, iso } = formatInTimezone(targetDate, tz);
  const nowIso = new Date().toISOString();

  db.prepare(`
    UPDATE tasks
    SET snoozed_until = ?, due_date = ?, due_time = ?, due_at = ?,
        status = CASE WHEN status = 'overdue' THEN 'pending' ELSE status END,
        updated_at = ?
    WHERE id = ?
  `).run(iso, date, time, iso, nowIso, id);

  // Also create or update a linked reminder so the user is actually reminded at snooze time!
  const linked = db.prepare("SELECT * FROM reminders WHERE related_task_id = ? AND status != 'completed' LIMIT 1").get(id);
  if (linked) {
    db.prepare(`
      UPDATE reminders SET date = ?, time = ?, remind_at = ?, snoozed_until = ?, status = 'snoozed', updated_at = ? WHERE id = ?
    `).run(date, time, iso, iso, nowIso, linked.id);
  } else {
    try {
      createReminder({
        title: `Snoozed task: ${existing.title}`,
        description: existing.description || '',
        date,
        time,
        recurrence: 'none',
        related_task_id: id
      }, { skipDiary: true });
    } catch { /* ignore */ }
  }

  logDiary({
    description: `Snoozed task "${existing.title}" until ${date} ${time}`,
    category: 'task',
    action_type: 'snoozed',
    related_entity_type: 'task',
    related_entity_id: id
  });

  return getTaskById(id);
}

function deleteTask(id, opts = {}) {
  const existing = getTaskById(id);
  if (!existing) throw new Error('Task not found.');
  db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
  if (!opts.skipDiary) {
    logDiary({
      description: `Deleted task: "${existing.title}"`,
      category: 'task',
      action_type: 'deleted',
      related_entity_type: 'task',
      related_entity_id: id
    });
  }
  return existing;
}

function bulkRescheduleTasks(taskIds, newDate, newTime = '') {
  const tz = getTimezone();
  const updated = [];
  runTransaction(() => {
    for (const id of taskIds) {
      const t = getTaskById(id);
      if (!t) continue;
      updated.push(updateTask(id, {
        due_date: newDate,
        due_time: newTime || t.due_time || ''
      }, { skipDiary: true }));
    }
    if (updated.length) {
      logDiary({
        description: `Bulk rescheduled ${updated.length} task(s) to ${newDate}${newTime ? ' ' + newTime : ''}`,
        category: 'task',
        action_type: 'rescheduled',
        related_entity_type: 'task',
        related_entity_id: updated[0].id
      });
    }
  });
  return updated;
}

/* ===================== REMINDERS ===================== */
function listReminders(filters = {}) {
  syncOverdueStatuses();
  const where = [];
  const params = [];

  if (filters.status && filters.status !== 'all') {
    if (filters.status === 'active') {
      where.push("status IN ('upcoming','overdue','snoozed')");
    } else {
      where.push('status = ?');
      params.push(filters.status);
    }
  }
  if (filters.q) {
    const q = `%${String(filters.q).trim().toLowerCase()}%`;
    where.push('(LOWER(title) LIKE ? OR LOWER(description) LIKE ?)');
    params.push(q, q);
  }

  const sql = `SELECT * FROM reminders ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY CASE status WHEN 'overdue' THEN 1 WHEN 'snoozed' THEN 2 WHEN 'upcoming' THEN 3 ELSE 4 END ASC, remind_at ASC`;
  return db.prepare(sql).all(...params);
}

function getReminderById(id) {
  return db.prepare('SELECT * FROM reminders WHERE id = ?').get(id);
}

function createReminder(input, opts = {}) {
  const tz = getTimezone();
  const nowIso = new Date().toISOString();
  const title = String(input.title || '').trim();
  if (!title) throw new Error('Reminder title is required.');

  const date = input.date || formatInTimezone(new Date(), tz).date;
  const time = input.time || '09:00';
  const remindAt = input.remind_at || localToUtcIso(date, time, tz);
  if (!remindAt) throw new Error('Valid date and time are required.');

  const recurrence = ['none', 'daily', 'weekly', 'monthly', 'custom'].includes(input.recurrence)
    ? input.recurrence
    : 'none';
  const interval = Math.max(1, Number(input.recurrence_interval) || 1);
  const days = Array.isArray(input.recurrence_days)
    ? JSON.stringify(input.recurrence_days)
    : (typeof input.recurrence_days === 'string' ? input.recurrence_days : '[]');

  // Prevent duplicate active reminders with identical title + timestamp
  const dedupeKey = `${title.toLowerCase()}|${date}|${time}|${recurrence}`;
  const existing = db.prepare("SELECT * FROM reminders WHERE dedupe_key = ? AND status IN ('upcoming','snoozed','overdue')").get(dedupeKey);
  if (existing) {
    return existing;
  }

  const id = uid('rem');
  const status = remindAt < nowIso ? 'overdue' : 'upcoming';

  db.prepare(`
    INSERT INTO reminders (
      id, title, description, remind_at, date, time,
      recurrence, recurrence_interval, recurrence_days,
      status, snoozed_until, last_notified_at, sound_enabled,
      related_task_id, related_event_id, dedupe_key,
      created_at, updated_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?, ?, ?, ?, '')
  `).run(
    id,
    title,
    String(input.description || '').trim(),
    remindAt,
    date,
    time,
    recurrence,
    interval,
    days,
    status,
    input.sound_enabled === false || input.sound_enabled === 0 ? 0 : 1,
    input.related_task_id || null,
    input.related_event_id || null,
    dedupeKey,
    nowIso,
    nowIso
  );

  if (!opts.skipDiary) {
    logDiary({
      description: `Created reminder: "${title}" for ${date} at ${time}${recurrence !== 'none' ? ` (${recurrence})` : ''}`,
      category: 'reminder',
      action_type: 'created',
      related_entity_type: 'reminder',
      related_entity_id: id
    });
  }

  return getReminderById(id);
}

function updateReminder(id, input, opts = {}) {
  const existing = getReminderById(id);
  if (!existing) throw new Error('Reminder not found.');

  const tz = getTimezone();
  const nowIso = new Date().toISOString();
  const title = input.title !== undefined ? String(input.title).trim() : existing.title;
  const description = input.description !== undefined ? String(input.description).trim() : existing.description;
  const date = input.date || existing.date;
  const time = input.time || existing.time;
  const remindAt = input.remind_at || localToUtcIso(date, time, tz);
  const recurrence = ['none', 'daily', 'weekly', 'monthly', 'custom'].includes(input.recurrence)
    ? input.recurrence
    : existing.recurrence;
  const interval = input.recurrence_interval !== undefined ? Math.max(1, Number(input.recurrence_interval) || 1) : existing.recurrence_interval;
  const days = input.recurrence_days !== undefined
    ? (Array.isArray(input.recurrence_days) ? JSON.stringify(input.recurrence_days) : String(input.recurrence_days))
    : existing.recurrence_days;
  const soundEnabled = input.sound_enabled !== undefined ? (input.sound_enabled ? 1 : 0) : existing.sound_enabled;
  const status = input.status || (remindAt > nowIso ? 'upcoming' : existing.status);

  db.prepare(`
    UPDATE reminders SET
      title = ?, description = ?, date = ?, time = ?, remind_at = ?,
      recurrence = ?, recurrence_interval = ?, recurrence_days = ?,
      sound_enabled = ?, status = ?, snoozed_until = '',
      last_notified_at = '', dedupe_key = NULL, updated_at = ?
    WHERE id = ?
  `).run(
    title, description, date, time, remindAt,
    recurrence, interval, days,
    soundEnabled, status, nowIso, id
  );

  if (!opts.skipDiary) {
    logDiary({
      description: `Updated reminder: "${title}" (${date} at ${time})`,
      category: 'reminder',
      action_type: 'edited',
      related_entity_type: 'reminder',
      related_entity_id: id
    });
  }

  return getReminderById(id);
}

function snoozeReminder(id, { minutes, until_iso } = {}) {
  const existing = getReminderById(id);
  if (!existing) throw new Error('Reminder not found.');

  const tz = getTimezone();
  const target = until_iso
    ? new Date(until_iso)
    : new Date(Date.now() + (Math.max(1, Number(minutes) || 15) * 60000));
  if (Number.isNaN(target.getTime())) throw new Error('Invalid snooze time.');

  const { date, time, iso } = formatInTimezone(target, tz);
  const nowIso = new Date().toISOString();

  db.prepare(`
    UPDATE reminders
    SET date = ?, time = ?, remind_at = ?, snoozed_until = ?, status = 'snoozed', last_notified_at = '', updated_at = ?
    WHERE id = ?
  `).run(date, time, iso, iso, nowIso, id);

  logDiary({
    description: `Snoozed reminder "${existing.title}" until ${date} ${time}`,
    category: 'reminder',
    action_type: 'snoozed',
    related_entity_type: 'reminder',
    related_entity_id: id
  });

  return getReminderById(id);
}

function completeReminder(id) {
  const existing = getReminderById(id);
  if (!existing) throw new Error('Reminder not found.');

  const tz = getTimezone();
  const nowIso = new Date().toISOString();

  if (existing.recurrence && existing.recurrence !== 'none') {
    const next = computeNextReminderTime(existing, tz);
    if (next) {
      db.prepare(`
        UPDATE reminders
        SET date = ?, time = ?, remind_at = ?, status = 'upcoming', snoozed_until = '', last_notified_at = '', updated_at = ?
        WHERE id = ?
      `).run(next.date, next.time, next.remind_at, nowIso, id);

      logDiary({
        description: `Completed recurring reminder: "${existing.title}" (next scheduled for ${next.date} ${next.time})`,
        category: 'reminder',
        action_type: 'completed',
        related_entity_type: 'reminder',
        related_entity_id: id
      });
      return getReminderById(id);
    }
  }

  db.prepare(`
    UPDATE reminders SET status = 'completed', completed_at = ?, updated_at = ?, dedupe_key = NULL WHERE id = ?
  `).run(nowIso, nowIso, id);

  logDiary({
    description: `Completed reminder: "${existing.title}"`,
    category: 'reminder',
    action_type: 'completed',
    related_entity_type: 'reminder',
    related_entity_id: id
  });

  return getReminderById(id);
}

function deleteReminder(id) {
  const existing = getReminderById(id);
  if (!existing) throw new Error('Reminder not found.');
  db.prepare('DELETE FROM reminders WHERE id = ?').run(id);
  logDiary({
    description: `Deleted reminder: "${existing.title}"`,
    category: 'reminder',
    action_type: 'deleted',
    related_entity_type: 'reminder',
    related_entity_id: id
  });
  return existing;
}

/* ===================== NOTES ===================== */
function listNotes(filters = {}) {
  const where = [];
  const params = [];

  if (filters.category && filters.category !== 'all') {
    where.push('category = ?');
    params.push(filters.category);
  }
  if (filters.pinned === 'true' || filters.pinned === true) {
    where.push('pinned = 1');
  }
  if (filters.tag) {
    where.push('LOWER(tags) LIKE ?');
    params.push(`%${String(filters.tag).toLowerCase()}%`);
  }
  if (filters.q) {
    const q = `%${String(filters.q).trim().toLowerCase()}%`;
    where.push('(LOWER(title) LIKE ? OR LOWER(plain_text) LIKE ? OR LOWER(tags) LIKE ? OR LOWER(category) LIKE ?)');
    params.push(q, q, q, q);
  }

  const sql = `SELECT * FROM notes ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY pinned DESC, updated_at DESC`;
  return db.prepare(sql).all(...params).map(n => ({
    ...n,
    pinned: Boolean(n.pinned),
    tags: safeParseJson(n.tags, [])
  }));
}

function getNoteById(id) {
  const n = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
  if (!n) return null;
  return { ...n, pinned: Boolean(n.pinned), tags: safeParseJson(n.tags, []) };
}

function createNote(input, opts = {}) {
  const nowIso = new Date().toISOString();
  const title = String(input.title || '').trim();
  if (!title) throw new Error('Note title is required.');

  const content = sanitizeNoteHtml(input.content || '');
  const plainText = stripHtml(content);
  const category = String(input.category || 'General').trim() || 'General';
  const tags = normalizeTags(input.tags);
  const pinned = input.pinned ? 1 : 0;
  const source = ['manual', 'ai', 'voice'].includes(input.source) ? input.source : 'manual';
  const id = uid('not');

  db.prepare(`
    INSERT INTO notes (id, title, content, plain_text, category, tags, pinned, source, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, title, content, plainText, category, JSON.stringify(tags), pinned, source, nowIso, nowIso);

  if (!opts.skipDiary) {
    logDiary({
      description: `Created note: "${title}"${source !== 'manual' ? ` (via ${source})` : ''}`,
      category: 'note',
      action_type: 'created',
      related_entity_type: 'note',
      related_entity_id: id
    });
  }

  return getNoteById(id);
}

function updateNote(id, input, opts = {}) {
  const existing = getNoteById(id);
  if (!existing) throw new Error('Note not found.');

  const nowIso = new Date().toISOString();
  const title = input.title !== undefined ? String(input.title).trim() : existing.title;
  if (!title) throw new Error('Note title cannot be empty.');

  const content = input.content !== undefined ? sanitizeNoteHtml(input.content) : existing.content;
  const plainText = stripHtml(content);
  const category = input.category !== undefined ? (String(input.category).trim() || 'General') : existing.category;
  const tags = input.tags !== undefined ? normalizeTags(input.tags) : existing.tags;
  const pinned = input.pinned !== undefined ? (input.pinned ? 1 : 0) : (existing.pinned ? 1 : 0);

  db.prepare(`
    UPDATE notes SET title = ?, content = ?, plain_text = ?, category = ?, tags = ?, pinned = ?, updated_at = ?
    WHERE id = ?
  `).run(title, content, plainText, category, JSON.stringify(tags), pinned, nowIso, id);

  if (!opts.skipDiary) {
    logDiary({
      description: `Edited note: "${title}"`,
      category: 'note',
      action_type: 'edited',
      related_entity_type: 'note',
      related_entity_id: id
    });
  }

  return getNoteById(id);
}

function deleteNote(id) {
  const existing = getNoteById(id);
  if (!existing) throw new Error('Note not found.');
  db.prepare('DELETE FROM notes WHERE id = ?').run(id);
  logDiary({
    description: `Deleted note: "${existing.title}"`,
    category: 'note',
    action_type: 'deleted',
    related_entity_type: 'note',
    related_entity_id: id
  });
  return existing;
}

/* ===================== SCHEDULE EVENTS ===================== */
function listScheduleEvents(filters = {}) {
  const where = [];
  const params = [];

  if (filters.from) {
    where.push('start_date >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('start_date <= ?');
    params.push(filters.to);
  }
  if (filters.date) {
    where.push('start_date = ?');
    params.push(filters.date);
  }
  if (filters.event_type && filters.event_type !== 'all') {
    where.push('event_type = ?');
    params.push(filters.event_type);
  }
  if (filters.status && filters.status !== 'all') {
    where.push('status = ?');
    params.push(filters.status);
  }

  const sql = `SELECT * FROM schedule_events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY start_date ASC, start_time ASC`;
  return db.prepare(sql).all(...params);
}

function getScheduleEventById(id) {
  return db.prepare('SELECT * FROM schedule_events WHERE id = ?').get(id);
}

function createScheduleEvent(input, opts = {}) {
  const tz = getTimezone();
  const nowIso = new Date().toISOString();
  const title = String(input.title || '').trim();
  if (!title) throw new Error('Event title is required.');

  const startDate = input.start_date || formatInTimezone(new Date(), tz).date;
  const startTime = input.start_time || '09:00';
  const endTime = input.end_time || '';
  const startAt = localToUtcIso(startDate, startTime, tz);
  const endAt = endTime ? localToUtcIso(startDate, endTime, tz) : '';
  const eventType = ['appointment', 'meeting', 'personal', 'task'].includes(input.event_type)
    ? input.event_type
    : 'appointment';
  const reminderMinutes = input.reminder_minutes !== undefined ? Number(input.reminder_minutes) : 15;
  const id = uid('evt');

  db.prepare(`
    INSERT INTO schedule_events (
      id, title, description, event_type, start_date, start_time, end_time,
      start_at, end_at, location, status, related_task_id, reminder_minutes,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?)
  `).run(
    id,
    title,
    String(input.description || '').trim(),
    eventType,
    startDate,
    startTime,
    endTime,
    startAt,
    endAt,
    String(input.location || '').trim(),
    input.related_task_id || null,
    Number.isFinite(reminderMinutes) ? reminderMinutes : 15,
    nowIso,
    nowIso
  );

  // Connect scheduled event with a reminder if reminder_minutes >= 0
  if (input.create_reminder !== false && reminderMinutes >= 0) {
    const remindDt = new Date(new Date(startAt).getTime() - reminderMinutes * 60000);
    const fmt = formatInTimezone(remindDt, tz);
    try {
      createReminder({
        title: `${capitalize(eventType)}: ${title}`,
        description: input.location ? `Location: ${input.location}` : (input.description || ''),
        date: fmt.date,
        time: fmt.time,
        remind_at: fmt.iso,
        recurrence: 'none',
        related_event_id: id,
        related_task_id: input.related_task_id || null
      }, { skipDiary: true });
    } catch { /* ignore duplicate */ }
  }

  if (!opts.skipDiary) {
    logDiary({
      description: `Scheduled ${eventType}: "${title}" on ${startDate} at ${startTime}`,
      category: 'schedule',
      action_type: 'created',
      related_entity_type: 'schedule_event',
      related_entity_id: id
    });
  }

  return getScheduleEventById(id);
}

function updateScheduleEvent(id, input, opts = {}) {
  const existing = getScheduleEventById(id);
  if (!existing) throw new Error('Schedule event not found.');

  const tz = getTimezone();
  const nowIso = new Date().toISOString();
  const title = input.title !== undefined ? String(input.title).trim() : existing.title;
  const description = input.description !== undefined ? String(input.description).trim() : existing.description;
  const eventType = ['appointment', 'meeting', 'personal', 'task'].includes(input.event_type)
    ? input.event_type
    : existing.event_type;
  const startDate = input.start_date || existing.start_date;
  const startTime = input.start_time || existing.start_time;
  const endTime = input.end_time !== undefined ? input.end_time : existing.end_time;
  const startAt = localToUtcIso(startDate, startTime, tz);
  const endAt = endTime ? localToUtcIso(startDate, endTime, tz) : '';
  const location = input.location !== undefined ? String(input.location).trim() : existing.location;
  const status = ['scheduled', 'completed', 'cancelled'].includes(input.status) ? input.status : existing.status;

  const isRescheduled = startDate !== existing.start_date || startTime !== existing.start_time;

  db.prepare(`
    UPDATE schedule_events SET
      title = ?, description = ?, event_type = ?, start_date = ?, start_time = ?, end_time = ?,
      start_at = ?, end_at = ?, location = ?, status = ?, updated_at = ?
    WHERE id = ?
  `).run(title, description, eventType, startDate, startTime, endTime, startAt, endAt, location, status, nowIso, id);

  if (isRescheduled) {
    const remindDt = new Date(new Date(startAt).getTime() - (existing.reminder_minutes || 15) * 60000);
    const fmt = formatInTimezone(remindDt, tz);
    db.prepare(`
      UPDATE reminders SET date = ?, time = ?, remind_at = ?, status = 'upcoming', snoozed_until = '', updated_at = ?
      WHERE related_event_id = ? AND status IN ('upcoming','overdue','snoozed')
    `).run(fmt.date, fmt.time, fmt.iso, nowIso, id);
  }

  if (!opts.skipDiary) {
    logDiary({
      description: isRescheduled
        ? `Rescheduled ${eventType} "${title}" to ${startDate} at ${startTime}`
        : `Updated ${eventType}: "${title}"`,
      category: 'schedule',
      action_type: isRescheduled ? 'rescheduled' : 'edited',
      related_entity_type: 'schedule_event',
      related_entity_id: id
    });
  }

  return getScheduleEventById(id);
}

function deleteScheduleEvent(id) {
  const existing = getScheduleEventById(id);
  if (!existing) throw new Error('Schedule event not found.');
  db.prepare('DELETE FROM schedule_events WHERE id = ?').run(id);
  logDiary({
    description: `Deleted ${existing.event_type}: "${existing.title}"`,
    category: 'schedule',
    action_type: 'deleted',
    related_entity_type: 'schedule_event',
    related_entity_id: id
  });
  return existing;
}

/* ===================== DIARY ===================== */
function listDiaryEntries(filters = {}) {
  const where = [];
  const params = [];

  if (filters.date) {
    where.push('entry_date = ?');
    params.push(filters.date);
  }
  if (filters.from) {
    where.push('entry_date >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('entry_date <= ?');
    params.push(filters.to);
  }
  if (filters.category && filters.category !== 'all') {
    where.push('category = ?');
    params.push(filters.category);
  }
  if (filters.source && filters.source !== 'all') {
    where.push('source = ?');
    params.push(filters.source);
  }
  if (filters.q) {
    const q = `%${String(filters.q).trim().toLowerCase()}%`;
    where.push('(LOWER(description) LIKE ? OR LOWER(category) LIKE ? OR LOWER(action_type) LIKE ?)');
    params.push(q, q, q);
  }

  const limit = Math.min(500, Math.max(1, Number(filters.limit) || 200));
  const sql = `SELECT * FROM diary_entries ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY entry_date DESC, timestamp DESC LIMIT ?`;
  return db.prepare(sql).all(...params, limit);
}

function addManualDiaryEntry({ description, category = 'manual', entry_date, entry_time }) {
  const tz = getTimezone();
  const now = formatInTimezone(new Date(), tz);
  const desc = String(description || '').trim();
  if (!desc) throw new Error('Diary entry description is required.');

  const date = entry_date || now.date;
  const time = entry_time || now.time;
  const iso = localToUtcIso(date, time, tz) || now.iso;

  return logDiary({
    description: desc,
    category: ['task', 'reminder', 'note', 'schedule', 'ai', 'manual', 'general'].includes(category) ? category : 'manual',
    action_type: 'manual',
    source: 'manual',
    timestamp: iso
  });
}

/* ===================== DASHBOARD & PRODUCTIVITY ===================== */
function getDashboardData() {
  syncOverdueStatuses();
  const tz = getTimezone();
  const now = formatInTimezone(new Date(), tz);
  const todayStr = now.date;

  const allTasks = db.prepare('SELECT * FROM tasks').all();
  const todayTasks = allTasks.filter(t => t.due_date === todayStr || (t.status === 'completed' && t.completed_at && formatInTimezone(t.completed_at, tz).date === todayStr));
  const pendingCount = allTasks.filter(t => t.status === 'pending' || t.status === 'in_progress').length;
  const completedCount = allTasks.filter(t => t.status === 'completed').length;
  const overdueTasks = allTasks.filter(t => t.status === 'overdue');

  const todayCompleted = todayTasks.filter(t => t.status === 'completed').length;
  const todayActiveTotal = todayTasks.filter(t => t.status !== 'cancelled').length;
  const dailyProductivity = todayActiveTotal > 0 ? Math.round((todayCompleted / todayActiveTotal) * 100) : 0;

  const upcomingReminders = db.prepare(`
    SELECT * FROM reminders
    WHERE status IN ('upcoming','snoozed','overdue')
    ORDER BY CASE status WHEN 'overdue' THEN 1 WHEN 'snoozed' THEN 2 ELSE 3 END ASC, remind_at ASC
    LIMIT 8
  `).all();

  const todaySchedule = db.prepare(`
    SELECT * FROM schedule_events
    WHERE start_date = ? AND status != 'cancelled'
    ORDER BY start_time ASC
  `).all(todayStr);

  const recentNotes = listNotes({}).slice(0, 6);

  // 7-day real completion trend
  const trend = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDaysToDateStr(todayStr, -i);
    const completedOnDay = allTasks.filter(t => t.status === 'completed' && t.completed_at && formatInTimezone(t.completed_at, tz).date === d).length;
    const dueOnDay = allTasks.filter(t => t.due_date === d && t.status !== 'cancelled').length;
    const createdOnDay = allTasks.filter(t => formatInTimezone(t.created_at, tz).date === d).length;
    trend.push({ date: d, completed: completedOnDay, due: dueOnDay, created: createdOnDay });
  }

  return {
    now,
    timezone: tz,
    stats: {
      totalTasks: allTasks.length,
      pendingTasks: pendingCount,
      completedTasks: completedCount,
      overdueTasks: overdueTasks.length,
      todayTasksCount: todayTasks.length,
      todayCompletedCount: todayCompleted,
      dailyProductivity,
      upcomingRemindersCount: db.prepare("SELECT COUNT(*) as c FROM reminders WHERE status IN ('upcoming','snoozed','overdue')").get().c,
      totalNotes: db.prepare('SELECT COUNT(*) as c FROM notes').get().c
    },
    todayTasks: todayTasks.sort((a, b) => (a.status === 'completed' ? 1 : 0) - (b.status === 'completed' ? 1 : 0) || (a.due_time || '99:99').localeCompare(b.due_time || '99:99')),
    overdueTasks,
    upcomingReminders,
    todaySchedule,
    recentNotes,
    trend
  };
}

function getProductivityStats() {
  syncOverdueStatuses();
  const tz = getTimezone();
  const todayStr = formatInTimezone(new Date(), tz).date;
  const weekAgo = addDaysToDateStr(todayStr, -6);

  const tasks = db.prepare('SELECT * FROM tasks').all();
  const diary = db.prepare('SELECT * FROM diary_entries WHERE entry_date >= ? ORDER BY timestamp DESC').all(weekAgo);
  const reminders = db.prepare('SELECT * FROM reminders').all();

  const completed = tasks.filter(t => t.status === 'completed');
  const pending = tasks.filter(t => t.status === 'pending' || t.status === 'in_progress');
  const overdue = tasks.filter(t => t.status === 'overdue');
  const activeTotal = tasks.filter(t => t.status !== 'cancelled').length;
  const overallRate = activeTotal > 0 ? Math.round((completed.length / activeTotal) * 100) : 0;

  const byCategory = {};
  for (const t of tasks) {
    const c = t.category || 'General';
    if (!byCategory[c]) byCategory[c] = { total: 0, completed: 0, pending: 0, overdue: 0 };
    byCategory[c].total++;
    if (t.status === 'completed') byCategory[c].completed++;
    else if (t.status === 'overdue') byCategory[c].overdue++;
    else if (t.status !== 'cancelled') byCategory[c].pending++;
  }

  const byPriority = { high: { total: 0, completed: 0 }, medium: { total: 0, completed: 0 }, low: { total: 0, completed: 0 } };
  for (const t of tasks) {
    const p = byPriority[t.priority] || byPriority.medium;
    p.total++;
    if (t.status === 'completed') p.completed++;
  }

  const dailyTrend = [];
  for (let i = 13; i >= 0; i--) {
    const d = addDaysToDateStr(todayStr, -i);
    const comp = completed.filter(t => t.completed_at && formatInTimezone(t.completed_at, tz).date === d).length;
    const due = tasks.filter(t => t.due_date === d && t.status !== 'cancelled').length;
    const diaryCount = diary.filter(e => e.entry_date === d).length;
    dailyTrend.push({ date: d, completed: comp, due, activities: diaryCount });
  }

  const savedReports = db.prepare("SELECT * FROM ai_reports WHERE report_type IN ('daily_productivity','weekly_productivity') ORDER BY created_at DESC LIMIT 10").all()
    .map(r => ({ ...r, content: safeParseJson(r.content_json, {}) }));

  return {
    today: todayStr,
    timezone: tz,
    summary: {
      totalTasks: tasks.length,
      completedTasks: completed.length,
      pendingTasks: pending.length,
      overdueTasks: overdue.length,
      overallCompletionRate: overallRate,
      remindersCompleted: reminders.filter(r => r.status === 'completed').length,
      remindersOverdue: reminders.filter(r => r.status === 'overdue').length,
      weekActivities: diary.length
    },
    byCategory,
    byPriority,
    dailyTrend,
    unfinishedTasks: [...overdue, ...pending].slice(0, 15),
    savedReports
  };
}

/* ===================== SETTINGS & ENV ===================== */
function getPublicSettings() {
  const s = getSettings();
  const key = process.env.GEMINI_API_KEY || '';
  return {
    ...s,
    gemini_configured: Boolean(key && key.trim().length > 10),
    gemini_key_masked: key && key.trim().length > 6 ? `${key.slice(0, 4)}••••${key.slice(-4)}` : ''
  };
}

function updateSettings(updates = {}) {
  const allowed = [
    'crm_name', 'user_name', 'timezone', 'language', 'theme',
    'notifications_enabled', 'sound_enabled', 'sound_tone',
    'voice_enabled', 'voice_auto_speak', 'voice_lang', 'voice_rate',
    'gemini_model'
  ];
  for (const key of allowed) {
    if (updates[key] !== undefined) {
      setSetting(key, String(updates[key]));
    }
  }

  // Securely save GEMINI_API_KEY to server-side .env file (never stored in browser localStorage)
  if (typeof updates.gemini_api_key === 'string' && updates.gemini_api_key.trim()) {
    const newKey = updates.gemini_api_key.trim();
    process.env.GEMINI_API_KEY = newKey;
    persistEnvVar('GEMINI_API_KEY', newKey);
  }
  if (typeof updates.gemini_model === 'string' && updates.gemini_model.trim()) {
    process.env.GEMINI_MODEL = updates.gemini_model.trim();
    persistEnvVar('GEMINI_MODEL', updates.gemini_model.trim());
  }

  return getPublicSettings();
}

function persistEnvVar(key, value) {
  const envPath = path.resolve(process.cwd(), '.env');
  let lines = [];
  if (fs.existsSync(envPath)) {
    lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  }
  const cleanVal = String(value).replace(/[\r\n]/g, '');
  let found = false;
  lines = lines.map(line => {
    if (line.startsWith(`${key}=`)) {
      found = true;
      return `${key}=${cleanVal}`;
    }
    return line;
  });
  if (!found) lines.push(`${key}=${cleanVal}`);
  fs.writeFileSync(envPath, lines.filter((l, i, arr) => i < arr.length - 1 || l !== '').join('\n') + '\n', 'utf8');
}

/* ===================== EXPORT & RESTORE ===================== */
function exportAllData() {
  return {
    exportedAt: new Date().toISOString(),
    version: 1,
    settings: getSettings(),
    tasks: db.prepare('SELECT * FROM tasks').all(),
    reminders: db.prepare('SELECT * FROM reminders').all(),
    notes: db.prepare('SELECT * FROM notes').all(),
    schedule_events: db.prepare('SELECT * FROM schedule_events').all(),
    diary_entries: db.prepare('SELECT * FROM diary_entries').all(),
    ai_messages: db.prepare('SELECT * FROM ai_messages').all(),
    ai_action_logs: db.prepare('SELECT * FROM ai_action_logs').all(),
    ai_reports: db.prepare('SELECT * FROM ai_reports').all()
  };
}

function restoreBackupData(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.tasks)) {
    throw new Error('Invalid backup file format.');
  }
  runTransaction(() => {
    db.exec(`
      DELETE FROM reminders;
      DELETE FROM schedule_events;
      DELETE FROM tasks;
      DELETE FROM notes;
      DELETE FROM diary_entries;
      DELETE FROM ai_messages;
      DELETE FROM ai_action_logs;
      DELETE FROM ai_reports;
    `);

    const insTask = db.prepare(`INSERT INTO tasks (id,title,description,due_date,due_time,due_at,priority,category,status,notes,snoozed_until,created_at,updated_at,completed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const t of data.tasks || []) {
      insTask.run(t.id, t.title, t.description || '', t.due_date || '', t.due_time || '', t.due_at || '', t.priority || 'medium', t.category || 'General', t.status || 'pending', t.notes || '', t.snoozed_until || '', t.created_at, t.updated_at || t.created_at, t.completed_at || '');
    }

    const insEvt = db.prepare(`INSERT INTO schedule_events (id,title,description,event_type,start_date,start_time,end_time,start_at,end_at,location,status,related_task_id,reminder_minutes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const e of data.schedule_events || []) {
      insEvt.run(e.id, e.title, e.description || '', e.event_type || 'appointment', e.start_date, e.start_time, e.end_time || '', e.start_at, e.end_at || '', e.location || '', e.status || 'scheduled', e.related_task_id || null, e.reminder_minutes ?? 15, e.created_at, e.updated_at || e.created_at);
    }

    const insRem = db.prepare(`INSERT INTO reminders (id,title,description,remind_at,date,time,recurrence,recurrence_interval,recurrence_days,status,snoozed_until,last_notified_at,sound_enabled,related_task_id,related_event_id,dedupe_key,created_at,updated_at,completed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const r of data.reminders || []) {
      insRem.run(r.id, r.title, r.description || '', r.remind_at, r.date, r.time, r.recurrence || 'none', r.recurrence_interval || 1, r.recurrence_days || '[]', r.status || 'upcoming', r.snoozed_until || '', r.last_notified_at || '', r.sound_enabled ?? 1, r.related_task_id || null, r.related_event_id || null, r.dedupe_key || null, r.created_at, r.updated_at || r.created_at, r.completed_at || '');
    }

    const insNote = db.prepare(`INSERT INTO notes (id,title,content,plain_text,category,tags,pinned,source,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`);
    for (const n of data.notes || []) {
      const tags = Array.isArray(n.tags) ? JSON.stringify(n.tags) : (n.tags || '[]');
      insNote.run(n.id, n.title, n.content || '', n.plain_text || stripHtml(n.content || ''), n.category || 'General', tags, n.pinned ? 1 : 0, n.source || 'manual', n.created_at, n.updated_at || n.created_at);
    }

    const insDiary = db.prepare(`INSERT INTO diary_entries (id,description,entry_date,entry_time,timestamp,category,action_type,source,related_entity_type,related_entity_id,dedupe_key,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const d of data.diary_entries || []) {
      insDiary.run(d.id, d.description, d.entry_date, d.entry_time, d.timestamp, d.category || 'general', d.action_type || 'activity', d.source || 'auto', d.related_entity_type || '', d.related_entity_id || '', d.dedupe_key || null, d.created_at);
    }

    if (data.settings && typeof data.settings === 'object') {
      for (const [k, v] of Object.entries(data.settings)) {
        setSetting(k, String(v));
      }
    }
  });
  logDiary({
    description: 'Restored CRM data from backup file',
    category: 'general',
    action_type: 'restored',
    source: 'auto'
  });
  return { restored: true };
}

/* ===================== HELPERS ===================== */
function safeParseJson(str, fallback) {
  try { return JSON.parse(str); } catch { return fallback; }
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) return [...new Set(tags.map(t => String(t).trim()).filter(Boolean))];
  if (typeof tags === 'string') return [...new Set(tags.split(',').map(t => t.trim()).filter(Boolean))];
  return [];
}

function capitalize(s = '') {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

module.exports = {
  syncOverdueStatuses,
  listTasks,
  getTaskById,
  findTaskByQuery,
  createTask,
  updateTask,
  completeTask,
  snoozeTask,
  deleteTask,
  bulkRescheduleTasks,
  listReminders,
  getReminderById,
  createReminder,
  updateReminder,
  snoozeReminder,
  completeReminder,
  deleteReminder,
  listNotes,
  getNoteById,
  createNote,
  updateNote,
  deleteNote,
  listScheduleEvents,
  getScheduleEventById,
  createScheduleEvent,
  updateScheduleEvent,
  deleteScheduleEvent,
  listDiaryEntries,
  addManualDiaryEntry,
  getDashboardData,
  getProductivityStats,
  getPublicSettings,
  updateSettings,
  exportAllData,
  restoreBackupData
};
