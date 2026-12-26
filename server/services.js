'use strict';

const fs = require('fs');
const path = require('path');
const store = require('./store');
const emailSvc = require('./email');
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

/* ===================== OVERDUE SYNC ===================== */
async function syncOverdueStatuses() {
  const nowIso = new Date().toISOString();
  const tz = await getTimezone();
  const todayStr = formatInTimezone(new Date(), tz).date;

  const tasks = await store.listAll('tasks');
  for (const t of tasks) {
    if (t.status === 'pending' || t.status === 'in_progress') {
      const overdueByTime = t.due_at && t.due_at < nowIso && (!t.snoozed_until || t.snoozed_until < nowIso);
      const overdueByDate = !t.due_at && t.due_date && t.due_date < todayStr;
      if (overdueByTime || overdueByDate) {
        await store.updateRow('tasks', t.id, { status: 'overdue', updated_at: nowIso });
      }
    }
  }

  const reminders = await store.listAll('reminders');
  for (const r of reminders) {
    if (
      (r.status === 'upcoming' && r.remind_at && r.remind_at < nowIso) ||
      (r.status === 'snoozed' && r.snoozed_until && r.snoozed_until < nowIso)
    ) {
      await store.updateRow('reminders', r.id, { status: 'overdue', updated_at: nowIso });
    }
  }
}

/* ===================== TASKS ===================== */
async function listTasks(filters = {}) {
  await syncOverdueStatuses();
  let rows = await store.listAll('tasks');

  if (filters.status && filters.status !== 'all') {
    if (filters.status === 'high_priority') {
      rows = rows.filter(t => t.priority === 'high' && t.status !== 'completed' && t.status !== 'cancelled');
    } else {
      rows = rows.filter(t => t.status === filters.status);
    }
  }
  if (filters.priority && filters.priority !== 'all') {
    rows = rows.filter(t => t.priority === filters.priority);
  }
  if (filters.category && filters.category !== 'all') {
    rows = rows.filter(t => t.category === filters.category);
  }
  if (filters.due_date) {
    rows = rows.filter(t => t.due_date === filters.due_date);
  }
  if (filters.q) {
    const q = String(filters.q).trim().toLowerCase();
    rows = rows.filter(t => `${t.title} ${t.description} ${t.category} ${t.notes}`.toLowerCase().includes(q));
  }

  const prioRank = { high: 1, medium: 2, low: 3 };
  const sort = filters.sort || 'due_date';
  rows.sort((a, b) => {
    if (sort === 'priority') {
      return (prioRank[a.priority] || 2) - (prioRank[b.priority] || 2) || (a.due_date || '9999').localeCompare(b.due_date || '9999');
    }
    if (sort === 'created_at') {
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    }
    const da = a.due_date || '9999-99-99', db2 = b.due_date || '9999-99-99';
    return da.localeCompare(db2) || (a.due_time || '99:99').localeCompare(b.due_time || '99:99') || String(b.created_at).localeCompare(String(a.created_at));
  });

  return rows;
}

async function getTaskById(id) {
  return store.getById('tasks', id);
}

async function findTaskByQuery(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return null;
  const rows = (await store.listAll('tasks')).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return rows.find(t => t.title.toLowerCase() === q && t.status !== 'completed')
    || rows.find(t => t.title.toLowerCase().includes(q) && t.status !== 'completed')
    || rows.find(t => t.title.toLowerCase().includes(q))
    || null;
}

async function createTask(input, opts = {}) {
  const tz = await getTimezone();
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

  const task = await store.insertRow('tasks', {
    id,
    title,
    description: String(input.description || '').trim(),
    due_date: dueDate,
    due_time: dueTime,
    due_at: dueAt,
    priority,
    category,
    status,
    notes: String(input.notes || '').trim(),
    snoozed_until: '',
    created_at: nowIso,
    updated_at: nowIso,
    completed_at: status === 'completed' ? nowIso : ''
  });

  if (input.create_reminder && dueDate) {
    try {
      await createReminder({
        title: `Task due: ${title}`,
        description: input.description || '',
        date: dueDate,
        time: dueTime || '09:00',
        recurrence: 'none',
        related_task_id: id
      }, { skipDiary: true });
    } catch {}
  }

  if (!opts.skipDiary) {
    await logDiary({
      description: `Created task: "${title}"${dueDate ? ` (due ${dueDate}${dueTime ? ' ' + dueTime : ''})` : ''}`,
      category: 'task',
      action_type: 'created',
      related_entity_type: 'task',
      related_entity_id: id
    });
  }

  return task;
}

async function updateTask(id, input, opts = {}) {
  const existing = await getTaskById(id);
  if (!existing) throw new Error('Task not found.');

  const tz = await getTimezone();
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

  const isRescheduled = dueDate !== existing.due_date || dueTime !== existing.due_time;
  if (isRescheduled && status === 'overdue' && dueAt && dueAt > nowIso) {
    status = 'pending';
  }
  const completedAt = status === 'completed' ? (existing.completed_at || nowIso) : '';

  const updated = await store.updateRow('tasks', id, {
    title, description, due_date: dueDate, due_time: dueTime, due_at: dueAt,
    priority, category, status, notes,
    snoozed_until: isRescheduled ? '' : existing.snoozed_until,
    updated_at: nowIso, completed_at: completedAt
  });

  if (isRescheduled && dueDate) {
    const newRemindAt = localToUtcIso(dueDate, dueTime || '09:00', tz);
    const rems = (await store.listAll('reminders')).filter(r => r.related_task_id === id && ['upcoming', 'overdue', 'snoozed'].includes(r.status));
    for (const r of rems) {
      await store.updateRow('reminders', r.id, { date: dueDate, time: dueTime || '09:00', remind_at: newRemindAt, status: 'upcoming', snoozed_until: '', updated_at: nowIso });
    }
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

    await logDiary({ description: desc, category: 'task', action_type: actionType, related_entity_type: 'task', related_entity_id: id });
  }

  return updated;
}

async function completeTask(id, opts = {}) {
  const existing = await getTaskById(id);
  if (!existing) throw new Error('Task not found.');
  if (existing.status === 'completed') return existing;

  const nowIso = new Date().toISOString();
  const updated = await store.updateRow('tasks', id, { status: 'completed', completed_at: nowIso, updated_at: nowIso });

  const rems = (await store.listAll('reminders')).filter(r => r.related_task_id === id && ['upcoming', 'overdue', 'snoozed'].includes(r.status));
  for (const r of rems) {
    await store.updateRow('reminders', r.id, { status: 'completed', completed_at: nowIso, updated_at: nowIso });
  }

  if (!opts.skipDiary) {
    await logDiary({
      description: `Completed task: "${existing.title}"`,
      category: 'task',
      action_type: 'completed',
      related_entity_type: 'task',
      related_entity_id: id,
      dedupe_key: `task_complete_${id}_${nowIso.slice(0, 16)}`
    });
  }

  return updated;
}

async function snoozeTask(id, { minutes, until_iso } = {}) {
  const existing = await getTaskById(id);
  if (!existing) throw new Error('Task not found.');

  const tz = await getTimezone();
  const targetDate = until_iso
    ? new Date(until_iso)
    : new Date(Date.now() + (Math.max(1, Number(minutes) || 30) * 60000));
  if (Number.isNaN(targetDate.getTime())) throw new Error('Invalid snooze time.');

  const { date, time, iso } = formatInTimezone(targetDate, tz);
  const nowIso = new Date().toISOString();

  const updated = await store.updateRow('tasks', id, {
    snoozed_until: iso,
    due_date: date,
    due_time: time,
    due_at: iso,
    status: existing.status === 'overdue' ? 'pending' : existing.status,
    updated_at: nowIso
  });

  const linked = (await store.listAll('reminders')).find(r => r.related_task_id === id && r.status !== 'completed');
  if (linked) {
    await store.updateRow('reminders', linked.id, { date, time, remind_at: iso, snoozed_until: iso, status: 'snoozed', updated_at: nowIso });
  } else {
    try {
      await createReminder({
        title: `Snoozed task: ${existing.title}`,
        description: existing.description || '',
        date, time, recurrence: 'none', related_task_id: id
      }, { skipDiary: true });
    } catch {}
  }

  await logDiary({
    description: `Snoozed task "${existing.title}" until ${date} ${time}`,
    category: 'task',
    action_type: 'snoozed',
    related_entity_type: 'task',
    related_entity_id: id
  });

  return updated;
}

async function deleteTask(id, opts = {}) {
  const existing = await getTaskById(id);
  if (!existing) throw new Error('Task not found.');
  await store.deleteRow('tasks', id);
  if (!opts.skipDiary) {
    await logDiary({
      description: `Deleted task: "${existing.title}"`,
      category: 'task',
      action_type: 'deleted',
      related_entity_type: 'task',
      related_entity_id: id
    });
  }
  return existing;
}

async function bulkRescheduleTasks(taskIds, newDate, newTime = '') {
  const updated = [];
  for (const id of taskIds) {
    const t = await getTaskById(id);
    if (!t) continue;
    updated.push(await updateTask(id, { due_date: newDate, due_time: newTime || t.due_time || '' }, { skipDiary: true }));
  }
  if (updated.length) {
    await logDiary({
      description: `Bulk rescheduled ${updated.length} task(s) to ${newDate}${newTime ? ' ' + newTime : ''}`,
      category: 'task',
      action_type: 'rescheduled',
      related_entity_type: 'task',
      related_entity_id: updated[0].id
    });
  }
  return updated;
}

/* ===================== REMINDERS ===================== */
async function listReminders(filters = {}) {
  await syncOverdueStatuses();
  let rows = await store.listAll('reminders');

  if (filters.status && filters.status !== 'all') {
    if (filters.status === 'active') {
      rows = rows.filter(r => ['upcoming', 'overdue', 'snoozed'].includes(r.status));
    } else {
      rows = rows.filter(r => r.status === filters.status);
    }
  }
  if (filters.q) {
    const q = String(filters.q).trim().toLowerCase();
    rows = rows.filter(r => `${r.title} ${r.description}`.toLowerCase().includes(q));
  }

  const rank = { overdue: 1, snoozed: 2, upcoming: 3, completed: 4, cancelled: 5 };
  rows.sort((a, b) => (rank[a.status] || 9) - (rank[b.status] || 9) || String(a.remind_at).localeCompare(String(b.remind_at)));
  return rows;
}

async function getReminderById(id) {
  return store.getById('reminders', id);
}

async function createReminder(input, opts = {}) {
  const tz = await getTimezone();
  const nowIso = new Date().toISOString();
  const title = String(input.title || '').trim();
  if (!title) throw new Error('Reminder title is required.');

  const date = input.date || formatInTimezone(new Date(), tz).date;
  const time = input.time || '09:00';
  const remindAt = input.remind_at || localToUtcIso(date, time, tz);
  if (!remindAt) throw new Error('Valid date and time are required.');

  const recurrence = ['none', 'daily', 'weekly', 'monthly', 'custom'].includes(input.recurrence) ? input.recurrence : 'none';
  const interval = Math.max(1, Number(input.recurrence_interval) || 1);
  const days = Array.isArray(input.recurrence_days)
    ? JSON.stringify(input.recurrence_days)
    : (typeof input.recurrence_days === 'string' ? input.recurrence_days : '[]');

  const dedupeKey = `${title.toLowerCase()}|${date}|${time}|${recurrence}`;
  const allRems = await store.listAll('reminders');
  const existing = allRems.find(r => r.dedupe_key === dedupeKey && ['upcoming', 'snoozed', 'overdue'].includes(r.status));
  if (existing) return existing;

  const id = uid('rem');
  const status = remindAt < nowIso ? 'overdue' : 'upcoming';

  const created = await store.insertRow('reminders', {
    id,
    title,
    description: String(input.description || '').trim(),
    remind_at: remindAt,
    date,
    time,
    recurrence,
    recurrence_interval: interval,
    recurrence_days: days,
    status,
    snoozed_until: '',
    last_notified_at: '',
    sound_enabled: input.sound_enabled === false || input.sound_enabled === 0 ? 0 : 1,
    related_task_id: input.related_task_id || null,
    related_event_id: input.related_event_id || null,
    dedupe_key: dedupeKey,
    created_at: nowIso,
    updated_at: nowIso,
    completed_at: ''
  });

  if (!opts.skipDiary) {
    await logDiary({
      description: `Created reminder: "${title}" for ${date} at ${time}${recurrence !== 'none' ? ` (${recurrence})` : ''}`,
      category: 'reminder',
      action_type: 'created',
      related_entity_type: 'reminder',
      related_entity_id: id
    });
  }

  return created;
}

async function updateReminder(id, input, opts = {}) {
  const existing = await getReminderById(id);
  if (!existing) throw new Error('Reminder not found.');

  const tz = await getTimezone();
  const nowIso = new Date().toISOString();
  const title = input.title !== undefined ? String(input.title).trim() : existing.title;
  const description = input.description !== undefined ? String(input.description).trim() : existing.description;
  const date = input.date || existing.date;
  const time = input.time || existing.time;
  const remindAt = input.remind_at || localToUtcIso(date, time, tz);
  const recurrence = ['none', 'daily', 'weekly', 'monthly', 'custom'].includes(input.recurrence) ? input.recurrence : existing.recurrence;
  const interval = input.recurrence_interval !== undefined ? Math.max(1, Number(input.recurrence_interval) || 1) : existing.recurrence_interval;
  const days = input.recurrence_days !== undefined
    ? (Array.isArray(input.recurrence_days) ? JSON.stringify(input.recurrence_days) : String(input.recurrence_days))
    : existing.recurrence_days;
  const soundEnabled = input.sound_enabled !== undefined ? (input.sound_enabled ? 1 : 0) : existing.sound_enabled;
  const status = input.status || (remindAt > nowIso ? 'upcoming' : existing.status);

  const updated = await store.updateRow('reminders', id, {
    title, description, date, time, remind_at: remindAt,
    recurrence, recurrence_interval: interval, recurrence_days: days,
    sound_enabled: soundEnabled, status, snoozed_until: '',
    last_notified_at: '', dedupe_key: null, updated_at: nowIso
  });

  if (!opts.skipDiary) {
    await logDiary({
      description: `Updated reminder: "${title}" (${date} at ${time})`,
      category: 'reminder',
      action_type: 'edited',
      related_entity_type: 'reminder',
      related_entity_id: id
    });
  }

  return updated;
}

async function snoozeReminder(id, { minutes, until_iso } = {}) {
  const existing = await getReminderById(id);
  if (!existing) throw new Error('Reminder not found.');

  const tz = await getTimezone();
  const target = until_iso
    ? new Date(until_iso)
    : new Date(Date.now() + (Math.max(1, Number(minutes) || 15) * 60000));
  if (Number.isNaN(target.getTime())) throw new Error('Invalid snooze time.');

  const { date, time, iso } = formatInTimezone(target, tz);
  const nowIso = new Date().toISOString();

  const updated = await store.updateRow('reminders', id, {
    date, time, remind_at: iso, snoozed_until: iso, status: 'snoozed', last_notified_at: '', updated_at: nowIso
  });

  await logDiary({
    description: `Snoozed reminder "${existing.title}" until ${date} ${time}`,
    category: 'reminder',
    action_type: 'snoozed',
    related_entity_type: 'reminder',
    related_entity_id: id
  });

  return updated;
}

async function completeReminder(id) {
  const existing = await getReminderById(id);
  if (!existing) throw new Error('Reminder not found.');

  const tz = await getTimezone();
  const nowIso = new Date().toISOString();

  if (existing.recurrence && existing.recurrence !== 'none') {
    const next = computeNextReminderTime(existing, tz);
    if (next) {
      const updated = await store.updateRow('reminders', id, {
        date: next.date, time: next.time, remind_at: next.remind_at,
        status: 'upcoming', snoozed_until: '', last_notified_at: '', updated_at: nowIso
      });
      await logDiary({
        description: `Completed recurring reminder: "${existing.title}" (next scheduled for ${next.date} ${next.time})`,
        category: 'reminder',
        action_type: 'completed',
        related_entity_type: 'reminder',
        related_entity_id: id
      });
      return updated;
    }
  }

  const updated = await store.updateRow('reminders', id, {
    status: 'completed', completed_at: nowIso, updated_at: nowIso, dedupe_key: null
  });

  await logDiary({
    description: `Completed reminder: "${existing.title}"`,
    category: 'reminder',
    action_type: 'completed',
    related_entity_type: 'reminder',
    related_entity_id: id
  });

  return updated;
}

async function deleteReminder(id) {
  const existing = await getReminderById(id);
  if (!existing) throw new Error('Reminder not found.');
  await store.deleteRow('reminders', id);
  await logDiary({
    description: `Deleted reminder: "${existing.title}"`,
    category: 'reminder',
    action_type: 'deleted',
    related_entity_type: 'reminder',
    related_entity_id: id
  });
  return existing;
}

async function getDueRemindersToNotify() {
  await syncOverdueStatuses();
  const nowIso = new Date().toISOString();
  const fiveMinAgo = new Date(Date.now() - 5 * 60000).toISOString();
  const all = await store.listAll('reminders');
  const due = all.filter(r =>
    ['upcoming', 'snoozed', 'overdue'].includes(r.status) &&
    ((r.status === 'snoozed' && r.snoozed_until && r.snoozed_until <= nowIso) ||
      (r.status !== 'snoozed' && r.remind_at <= nowIso)) &&
    (!r.last_notified_at || r.last_notified_at < fiveMinAgo)
  );
  for (const r of due) {
    await store.updateRow('reminders', r.id, { last_notified_at: nowIso, updated_at: nowIso });
  }
  return due.map(r => ({
    id: r.id, title: r.title, description: r.description, date: r.date, time: r.time,
    recurrence: r.recurrence, sound_enabled: Boolean(r.sound_enabled), related_task_id: r.related_task_id
  }));
}

/* ===================== NOTES ===================== */
async function listNotes(filters = {}) {
  let rows = await store.listAll('notes');
  if (filters.category && filters.category !== 'all') rows = rows.filter(n => n.category === filters.category);
  if (filters.pinned === 'true' || filters.pinned === true) rows = rows.filter(n => Boolean(n.pinned));
  if (filters.tag) rows = rows.filter(n => String(n.tags || '').toLowerCase().includes(String(filters.tag).toLowerCase()));
  if (filters.q) {
    const q = String(filters.q).trim().toLowerCase();
    rows = rows.filter(n => `${n.title} ${n.plain_text} ${n.tags} ${n.category}`.toLowerCase().includes(q));
  }
  rows.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.updated_at).localeCompare(String(a.updated_at)));
  return rows.map(n => ({ ...n, pinned: Boolean(n.pinned), tags: safeParseJson(n.tags, []) }));
}

async function getNoteById(id) {
  const n = await store.getById('notes', id);
  if (!n) return null;
  return { ...n, pinned: Boolean(n.pinned), tags: safeParseJson(n.tags, []) };
}

async function createNote(input, opts = {}) {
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

  await store.insertRow('notes', {
    id, title, content, plain_text: plainText, category, tags: JSON.stringify(tags),
    pinned, source, created_at: nowIso, updated_at: nowIso
  });

  if (!opts.skipDiary) {
    await logDiary({
      description: `Created note: "${title}"${source !== 'manual' ? ` (via ${source})` : ''}`,
      category: 'note',
      action_type: 'created',
      related_entity_type: 'note',
      related_entity_id: id
    });
  }

  return getNoteById(id);
}

async function updateNote(id, input, opts = {}) {
  const existing = await getNoteById(id);
  if (!existing) throw new Error('Note not found.');

  const nowIso = new Date().toISOString();
  const title = input.title !== undefined ? String(input.title).trim() : existing.title;
  if (!title) throw new Error('Note title cannot be empty.');
  const content = input.content !== undefined ? sanitizeNoteHtml(input.content) : existing.content;
  const plainText = stripHtml(content);
  const category = input.category !== undefined ? (String(input.category).trim() || 'General') : existing.category;
  const tags = input.tags !== undefined ? normalizeTags(input.tags) : existing.tags;
  const pinned = input.pinned !== undefined ? (input.pinned ? 1 : 0) : (existing.pinned ? 1 : 0);

  await store.updateRow('notes', id, {
    title, content, plain_text: plainText, category, tags: JSON.stringify(tags), pinned, updated_at: nowIso
  });

  if (!opts.skipDiary) {
    await logDiary({
      description: `Edited note: "${title}"`,
      category: 'note',
      action_type: 'edited',
      related_entity_type: 'note',
      related_entity_id: id
    });
  }

  return getNoteById(id);
}

async function deleteNote(id) {
  const existing = await getNoteById(id);
  if (!existing) throw new Error('Note not found.');
  await store.deleteRow('notes', id);
  await logDiary({
    description: `Deleted note: "${existing.title}"`,
    category: 'note',
    action_type: 'deleted',
    related_entity_type: 'note',
    related_entity_id: id
  });
  return existing;
}

/* ===================== SCHEDULE EVENTS ===================== */
async function listScheduleEvents(filters = {}) {
  let rows = await store.listAll('schedule_events');
  if (filters.from) rows = rows.filter(e => e.start_date >= filters.from);
  if (filters.to) rows = rows.filter(e => e.start_date <= filters.to);
  if (filters.date) rows = rows.filter(e => e.start_date === filters.date);
  if (filters.event_type && filters.event_type !== 'all') rows = rows.filter(e => e.event_type === filters.event_type);
  if (filters.status && filters.status !== 'all') rows = rows.filter(e => e.status === filters.status);
  rows.sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)) || String(a.start_time).localeCompare(String(b.start_time)));
  return rows;
}

async function getScheduleEventById(id) {
  return store.getById('schedule_events', id);
}

async function createScheduleEvent(input, opts = {}) {
  const tz = await getTimezone();
  const nowIso = new Date().toISOString();
  const title = String(input.title || '').trim();
  if (!title) throw new Error('Event title is required.');

  const startDate = input.start_date || formatInTimezone(new Date(), tz).date;
  const startTime = input.start_time || '09:00';
  const endTime = input.end_time || '';
  const startAt = localToUtcIso(startDate, startTime, tz);
  const endAt = endTime ? localToUtcIso(startDate, endTime, tz) : '';
  const eventType = ['appointment', 'meeting', 'personal', 'task'].includes(input.event_type) ? input.event_type : 'appointment';
  const reminderMinutes = input.reminder_minutes !== undefined ? Number(input.reminder_minutes) : 15;
  const id = uid('evt');

  const created = await store.insertRow('schedule_events', {
    id, title, description: String(input.description || '').trim(), event_type: eventType,
    start_date: startDate, start_time: startTime, end_time: endTime, start_at: startAt, end_at: endAt,
    location: String(input.location || '').trim(), status: 'scheduled',
    related_task_id: input.related_task_id || null,
    reminder_minutes: Number.isFinite(reminderMinutes) ? reminderMinutes : 15,
    created_at: nowIso, updated_at: nowIso
  });

  if (input.create_reminder !== false && reminderMinutes >= 0) {
    const remindDt = new Date(new Date(startAt).getTime() - reminderMinutes * 60000);
    const fmt = formatInTimezone(remindDt, tz);
    try {
      await createReminder({
        title: `${capitalize(eventType)}: ${title}`,
        description: input.location ? `Location: ${input.location}` : (input.description || ''),
        date: fmt.date, time: fmt.time, remind_at: fmt.iso, recurrence: 'none',
        related_event_id: id, related_task_id: input.related_task_id || null
      }, { skipDiary: true });
    } catch {}
  }

  if (!opts.skipDiary) {
    await logDiary({
      description: `Scheduled ${eventType}: "${title}" on ${startDate} at ${startTime}`,
      category: 'schedule',
      action_type: 'created',
      related_entity_type: 'schedule_event',
      related_entity_id: id
    });
  }

  return created;
}

async function updateScheduleEvent(id, input, opts = {}) {
  const existing = await getScheduleEventById(id);
  if (!existing) throw new Error('Schedule event not found.');

  const tz = await getTimezone();
  const nowIso = new Date().toISOString();
  const title = input.title !== undefined ? String(input.title).trim() : existing.title;
  const description = input.description !== undefined ? String(input.description).trim() : existing.description;
  const eventType = ['appointment', 'meeting', 'personal', 'task'].includes(input.event_type) ? input.event_type : existing.event_type;
  const startDate = input.start_date || existing.start_date;
  const startTime = input.start_time || existing.start_time;
  const endTime = input.end_time !== undefined ? input.end_time : existing.end_time;
  const startAt = localToUtcIso(startDate, startTime, tz);
  const endAt = endTime ? localToUtcIso(startDate, endTime, tz) : '';
  const location = input.location !== undefined ? String(input.location).trim() : existing.location;
  const status = ['scheduled', 'completed', 'cancelled'].includes(input.status) ? input.status : existing.status;
  const isRescheduled = startDate !== existing.start_date || startTime !== existing.start_time;

  const updated = await store.updateRow('schedule_events', id, {
    title, description, event_type: eventType, start_date: startDate, start_time: startTime,
    end_time: endTime, start_at: startAt, end_at: endAt, location, status, updated_at: nowIso
  });

  if (isRescheduled) {
    const remindDt = new Date(new Date(startAt).getTime() - (existing.reminder_minutes || 15) * 60000);
    const fmt = formatInTimezone(remindDt, tz);
    const rems = (await store.listAll('reminders')).filter(r => r.related_event_id === id && ['upcoming', 'overdue', 'snoozed'].includes(r.status));
    for (const r of rems) {
      await store.updateRow('reminders', r.id, { date: fmt.date, time: fmt.time, remind_at: fmt.iso, status: 'upcoming', snoozed_until: '', updated_at: nowIso });
    }
  }

  if (!opts.skipDiary) {
    await logDiary({
      description: isRescheduled
        ? `Rescheduled ${eventType} "${title}" to ${startDate} at ${startTime}`
        : `Updated ${eventType}: "${title}"`,
      category: 'schedule',
      action_type: isRescheduled ? 'rescheduled' : 'edited',
      related_entity_type: 'schedule_event',
      related_entity_id: id
    });
  }

  return updated;
}

async function deleteScheduleEvent(id) {
  const existing = await getScheduleEventById(id);
  if (!existing) throw new Error('Schedule event not found.');
  await store.deleteRow('schedule_events', id);
  await logDiary({
    description: `Deleted ${existing.event_type}: "${existing.title}"`,
    category: 'schedule',
    action_type: 'deleted',
    related_entity_type: 'schedule_event',
    related_entity_id: id
  });
  return existing;
}

/* ===================== DIARY ===================== */
async function listDiaryEntries(filters = {}) {
  let rows = await store.listAll('diary_entries');
  if (filters.date) rows = rows.filter(e => e.entry_date === filters.date);
  if (filters.from) rows = rows.filter(e => e.entry_date >= filters.from);
  if (filters.to) rows = rows.filter(e => e.entry_date <= filters.to);
  if (filters.category && filters.category !== 'all') rows = rows.filter(e => e.category === filters.category);
  if (filters.source && filters.source !== 'all') rows = rows.filter(e => e.source === filters.source);
  if (filters.q) {
    const q = String(filters.q).trim().toLowerCase();
    rows = rows.filter(e => `${e.description} ${e.category} ${e.action_type}`.toLowerCase().includes(q));
  }
  rows.sort((a, b) => String(b.entry_date).localeCompare(String(a.entry_date)) || String(b.timestamp).localeCompare(String(a.timestamp)));
  const limit = Math.min(500, Math.max(1, Number(filters.limit) || 200));
  return rows.slice(0, limit);
}

async function addManualDiaryEntry({ description, category = 'manual', entry_date, entry_time }) {
  const tz = await getTimezone();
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
async function getDashboardData() {
  await syncOverdueStatuses();
  const tz = await getTimezone();
  const now = formatInTimezone(new Date(), tz);
  const todayStr = now.date;

  const [allTasks, allReminders, allEvents, recentNotes] = await Promise.all([
    store.listAll('tasks'),
    store.listAll('reminders'),
    store.listAll('schedule_events'),
    listNotes({})
  ]);

  const todayTasks = allTasks.filter(t => t.due_date === todayStr || (t.status === 'completed' && t.completed_at && formatInTimezone(t.completed_at, tz).date === todayStr));
  const pendingCount = allTasks.filter(t => t.status === 'pending' || t.status === 'in_progress').length;
  const completedCount = allTasks.filter(t => t.status === 'completed').length;
  const overdueTasks = allTasks.filter(t => t.status === 'overdue');

  const todayCompleted = todayTasks.filter(t => t.status === 'completed').length;
  const todayActiveTotal = todayTasks.filter(t => t.status !== 'cancelled').length;
  const dailyProductivity = todayActiveTotal > 0 ? Math.round((todayCompleted / todayActiveTotal) * 100) : 0;

  const activeReminders = allReminders.filter(r => ['upcoming', 'snoozed', 'overdue'].includes(r.status))
    .sort((a, b) => String(a.remind_at).localeCompare(String(b.remind_at)));

  const todaySchedule = allEvents
    .filter(e => e.start_date === todayStr && e.status !== 'cancelled')
    .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)));

  const trend = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDaysToDateStr(todayStr, -i);
    trend.push({
      date: d,
      completed: allTasks.filter(t => t.status === 'completed' && t.completed_at && formatInTimezone(t.completed_at, tz).date === d).length,
      due: allTasks.filter(t => t.due_date === d && t.status !== 'cancelled').length,
      created: allTasks.filter(t => formatInTimezone(t.created_at, tz).date === d).length
    });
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
      upcomingRemindersCount: activeReminders.length,
      totalNotes: recentNotes.length
    },
    todayTasks: todayTasks.sort((a, b) => (a.status === 'completed' ? 1 : 0) - (b.status === 'completed' ? 1 : 0) || (a.due_time || '99:99').localeCompare(b.due_time || '99:99')),
    overdueTasks,
    upcomingReminders: activeReminders.slice(0, 8),
    todaySchedule,
    recentNotes: recentNotes.slice(0, 6),
    trend
  };
}

async function getProductivityStats() {
  await syncOverdueStatuses();
  const tz = await getTimezone();
  const todayStr = formatInTimezone(new Date(), tz).date;
  const weekAgo = addDaysToDateStr(todayStr, -6);

  const [tasks, allDiary, reminders, allReports] = await Promise.all([
    store.listAll('tasks'),
    store.listAll('diary_entries'),
    store.listAll('reminders'),
    store.listAll('ai_reports')
  ]);

  const diary = allDiary.filter(e => e.entry_date >= weekAgo);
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
    dailyTrend.push({
      date: d,
      completed: completed.filter(t => t.completed_at && formatInTimezone(t.completed_at, tz).date === d).length,
      due: tasks.filter(t => t.due_date === d && t.status !== 'cancelled').length,
      activities: diary.filter(e => e.entry_date === d).length
    });
  }

  const savedReports = allReports
    .filter(r => ['daily_productivity', 'weekly_productivity'].includes(r.report_type))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 10)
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

/* ===================== SETTINGS & BACKUP ===================== */
async function getPublicSettings() {
  const s = await store.getSettings();
  if (!s.gemini_model || ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'].includes(s.gemini_model)) {
    s.gemini_model = 'gemini-3.5-flash-lite';
  }
  const key = store.cleanEnv(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
  const supa = store.getSupabaseEnv();
  const mail = emailSvc.getEmailStatus();
  return {
    ...s,
    database_mode: store.isSupabaseMode() ? 'supabase' : 'sqlite',
    supabase_configured: supa.configured,
    supabase_url: supa.url || '',
    gemini_configured: Boolean(key && key.length > 5),
    gemini_key_masked: key && key.length > 6 ? `${key.slice(0, 4)}••••${key.slice(-4)}` : '',
    ...mail
  };
}

async function updateSettings(updates = {}) {
  const allowed = [
    'crm_name', 'crm_logo', 'user_name', 'admin_avatar',
    'timezone', 'language', 'theme',
    'primary_color', 'sidebar_bg', 'sidebar_text',
    'notifications_enabled', 'sound_enabled', 'sound_tone',
    'voice_enabled', 'voice_auto_speak', 'voice_lang', 'voice_rate',
    'gemini_model'
  ];
  const colorKeys = ['primary_color', 'sidebar_bg', 'sidebar_text'];
  for (const key of allowed) {
    if (updates[key] !== undefined) {
      const val = String(updates[key]);
      if (colorKeys.includes(key) && !/^#[0-9a-fA-F]{6}$/.test(val)) {
        throw new Error(`Invalid hex color for ${key}`);
      }
      if ((key === 'crm_logo' || key === 'admin_avatar') && val && val.length > 400000) {
        throw new Error('Image is too large. Please upload a smaller image.');
      }
      await store.setSetting(key, val);
    }
  }

  if (typeof updates.gemini_api_key === 'string' && updates.gemini_api_key.trim()) {
    const newKey = updates.gemini_api_key.trim();
    process.env.GEMINI_API_KEY = newKey;
    if (!process.env.VERCEL) persistEnvVar('GEMINI_API_KEY', newKey);
  }
  if (typeof updates.gemini_model === 'string' && updates.gemini_model.trim()) {
    process.env.GEMINI_MODEL = updates.gemini_model.trim();
    if (!process.env.VERCEL) persistEnvVar('GEMINI_MODEL', updates.gemini_model.trim());
  }

  return getPublicSettings();
}

function persistEnvVar(key, value) {
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    let lines = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8').split(/\r?\n/) : [];
    const cleanVal = String(value).replace(/[\r\n]/g, '');
    let found = false;
    lines = lines.map(line => {
      if (line.startsWith(`${key}=`)) { found = true; return `${key}=${cleanVal}`; }
      return line;
    });
    if (!found) lines.push(`${key}=${cleanVal}`);
    fs.writeFileSync(envPath, lines.filter((l, i, arr) => i < arr.length - 1 || l !== '').join('\n') + '\n', 'utf8');
  } catch {}
}

async function exportAllData() {
  const [settings, tasks, reminders, notes, schedule_events, diary_entries, ai_messages, ai_action_logs, ai_reports] = await Promise.all([
    store.getSettings(),
    store.listAll('tasks'),
    store.listAll('reminders'),
    store.listAll('notes'),
    store.listAll('schedule_events'),
    store.listAll('diary_entries'),
    store.listAll('ai_messages'),
    store.listAll('ai_action_logs'),
    store.listAll('ai_reports')
  ]);
  return { exportedAt: new Date().toISOString(), version: 1, settings, tasks, reminders, notes, schedule_events, diary_entries, ai_messages, ai_action_logs, ai_reports };
}

async function restoreBackupData(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.tasks)) {
    throw new Error('Invalid backup file format.');
  }
  for (const t of ['reminders', 'schedule_events', 'tasks', 'notes', 'diary_entries', 'ai_messages', 'ai_action_logs', 'ai_reports']) {
    await store.clearTable(t);
  }
  for (const t of data.tasks || []) await store.insertRow('tasks', t);
  for (const e of data.schedule_events || []) await store.insertRow('schedule_events', e);
  for (const r of data.reminders || []) await store.insertRow('reminders', r);
  for (const n of data.notes || []) {
    await store.insertRow('notes', { ...n, tags: Array.isArray(n.tags) ? JSON.stringify(n.tags) : (n.tags || '[]'), pinned: n.pinned ? 1 : 0 });
  }
  for (const d of data.diary_entries || []) await store.insertRow('diary_entries', d);
  if (data.settings && typeof data.settings === 'object') {
    for (const [k, v] of Object.entries(data.settings)) await store.setSetting(k, String(v));
  }
  await logDiary({ description: 'Restored CRM data from backup file', category: 'general', action_type: 'restored', source: 'auto' });
  return { restored: true };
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
  getDueRemindersToNotify,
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
