'use strict';

const express = require('express');
const { z } = require('zod');
const svc = require('./services');
const aiSvc = require('./ai');
const { addSseClient } = require('./scheduler');
const { db } = require('./db');

const router = express.Router();

const wrap = fn => async (req, res) => {
  try {
    const data = await fn(req, res);
    if (!res.headersSent) res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.errors.map(e => `${e.path.join('.')}: ${e.message}`).join('; ') });
    }
    const status = /not found/i.test(err.message) ? 404 : 400;
    res.status(status).json({ error: err.message || 'Request failed.' });
  }
};

/* ===================== HEALTH & SSE ===================== */
router.get('/health', wrap(async () => ({ ok: true, time: new Date().toISOString() })));

router.get('/events/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
  addSseClient(res);
  const ping = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { clearInterval(ping); }
  }, 25000);
  req.on('close', () => clearInterval(ping));
});

/* ===================== DASHBOARD ===================== */
router.get('/dashboard', wrap(async () => svc.getDashboardData()));

/* ===================== TASKS ===================== */
const taskSchema = z.object({
  title: z.string().min(1, 'Title is required').max(240),
  description: z.string().max(4000).optional(),
  due_date: z.string().max(20).optional(),
  due_time: z.string().max(10).optional(),
  priority: z.enum(['high', 'medium', 'low']).optional(),
  category: z.string().max(80).optional(),
  status: z.enum(['pending', 'in_progress', 'completed', 'overdue', 'cancelled']).optional(),
  notes: z.string().max(4000).optional(),
  create_reminder: z.boolean().optional()
});

router.get('/tasks', wrap(async req => ({ tasks: svc.listTasks(req.query) })));
router.post('/tasks', wrap(async req => ({ task: svc.createTask(taskSchema.parse(req.body)) })));
router.put('/tasks/:id', wrap(async req => ({ task: svc.updateTask(req.params.id, taskSchema.partial().parse(req.body)) })));
router.post('/tasks/:id/complete', wrap(async req => ({ task: svc.completeTask(req.params.id) })));
router.post('/tasks/:id/snooze', wrap(async req => ({ task: svc.snoozeTask(req.params.id, req.body || {}) })));
router.post('/tasks/:id/reschedule', wrap(async req => {
  const schema = z.object({ due_date: z.string().min(1), due_time: z.string().optional() });
  const { due_date, due_time } = schema.parse(req.body);
  return { task: svc.updateTask(req.params.id, { due_date, due_time: due_time || '' }) };
}));
router.delete('/tasks/:id', wrap(async req => ({ deleted: svc.deleteTask(req.params.id) })));

/* ===================== REMINDERS ===================== */
const reminderSchema = z.object({
  title: z.string().min(1, 'Title is required').max(240),
  description: z.string().max(2000).optional(),
  date: z.string().min(1, 'Date is required'),
  time: z.string().min(1, 'Time is required'),
  recurrence: z.enum(['none', 'daily', 'weekly', 'monthly', 'custom']).optional(),
  recurrence_interval: z.coerce.number().int().min(1).max(365).optional(),
  recurrence_days: z.union([z.array(z.number()), z.string()]).optional(),
  sound_enabled: z.boolean().optional(),
  related_task_id: z.string().nullable().optional()
});

router.get('/reminders', wrap(async req => ({ reminders: svc.listReminders(req.query) })));
router.post('/reminders', wrap(async req => ({ reminder: svc.createReminder(reminderSchema.parse(req.body)) })));
router.put('/reminders/:id', wrap(async req => ({ reminder: svc.updateReminder(req.params.id, reminderSchema.partial().parse(req.body)) })));
router.post('/reminders/:id/snooze', wrap(async req => ({ reminder: svc.snoozeReminder(req.params.id, req.body || {}) })));
router.post('/reminders/:id/complete', wrap(async req => ({ reminder: svc.completeReminder(req.params.id) })));
router.delete('/reminders/:id', wrap(async req => ({ deleted: svc.deleteReminder(req.params.id) })));

/* ===================== NOTES ===================== */
const noteSchema = z.object({
  title: z.string().min(1, 'Title is required').max(240),
  content: z.string().max(50000).optional(),
  category: z.string().max(80).optional(),
  tags: z.union([z.array(z.string()), z.string()]).optional(),
  pinned: z.boolean().optional(),
  source: z.enum(['manual', 'ai', 'voice']).optional()
});

router.get('/notes', wrap(async req => ({ notes: svc.listNotes(req.query) })));
router.post('/notes', wrap(async req => ({ note: svc.createNote(noteSchema.parse(req.body)) })));
router.put('/notes/:id', wrap(async req => ({ note: svc.updateNote(req.params.id, noteSchema.partial().parse(req.body)) })));
router.post('/notes/:id/pin', wrap(async req => {
  const existing = svc.getNoteById(req.params.id);
  if (!existing) throw new Error('Note not found.');
  return { note: svc.updateNote(req.params.id, { pinned: !existing.pinned }, { skipDiary: true }) };
}));
router.delete('/notes/:id', wrap(async req => ({ deleted: svc.deleteNote(req.params.id) })));

/* ===================== SCHEDULE ===================== */
const eventSchema = z.object({
  title: z.string().min(1, 'Title is required').max(240),
  description: z.string().max(2000).optional(),
  event_type: z.enum(['appointment', 'meeting', 'personal', 'task']).optional(),
  start_date: z.string().min(1, 'Date is required'),
  start_time: z.string().min(1, 'Start time is required'),
  end_time: z.string().optional(),
  location: z.string().max(240).optional(),
  status: z.enum(['scheduled', 'completed', 'cancelled']).optional(),
  related_task_id: z.string().nullable().optional(),
  reminder_minutes: z.coerce.number().int().min(-1).max(1440).optional(),
  create_reminder: z.boolean().optional()
});

router.get('/schedule', wrap(async req => ({
  events: svc.listScheduleEvents(req.query),
  tasks: svc.listTasks({ status: 'all' }).filter(t => t.due_date)
})));
router.post('/schedule', wrap(async req => ({ event: svc.createScheduleEvent(eventSchema.parse(req.body)) })));
router.put('/schedule/:id', wrap(async req => ({ event: svc.updateScheduleEvent(req.params.id, eventSchema.partial().parse(req.body)) })));
router.delete('/schedule/:id', wrap(async req => ({ deleted: svc.deleteScheduleEvent(req.params.id) })));

/* ===================== DIARY ===================== */
router.get('/diary', wrap(async req => ({ entries: svc.listDiaryEntries(req.query) })));
router.post('/diary/manual', wrap(async req => {
  const schema = z.object({
    description: z.string().min(1, 'Description is required').max(2000),
    category: z.string().optional(),
    entry_date: z.string().optional(),
    entry_time: z.string().optional()
  });
  return { entry: svc.addManualDiaryEntry(schema.parse(req.body)) };
}));
router.post('/diary/summary', wrap(async req => {
  const { period = 'daily', date = null } = req.body || {};
  return aiSvc.generateDiaryAiSummary(period, date);
}));

/* ===================== AI ASSISTANT ===================== */
router.get('/ai/history', wrap(async req => ({
  messages: aiSvc.getChatHistory(req.query.session_id || 'default'),
  actionLogs: aiSvc.getAiActionLogs(50)
})));
router.delete('/ai/history', wrap(async req => {
  db.prepare('DELETE FROM ai_messages WHERE session_id = ?').run(req.query.session_id || 'default');
  return { cleared: true };
}));
router.post('/ai/chat', wrap(async req => {
  const schema = z.object({
    message: z.string().min(1).max(4000),
    session_id: z.string().optional(),
    input_mode: z.enum(['text', 'voice']).optional()
  });
  const { message, session_id, input_mode } = schema.parse(req.body);
  return aiSvc.handleChat({ message, sessionId: session_id || 'default', inputMode: input_mode || 'text' });
}));
router.post('/ai/confirm/:actionLogId', wrap(async req => {
  const approved = Boolean(req.body && req.body.approved);
  return aiSvc.confirmPendingAction(req.params.actionLogId, approved);
}));
router.post('/ai/test', wrap(async () => aiSvc.testGeminiConnection()));

/* ===================== PRODUCTIVITY ===================== */
router.get('/productivity', wrap(async () => svc.getProductivityStats()));
router.post('/productivity/report', wrap(async req => {
  const period = req.body?.period === 'weekly' ? 'weekly' : 'daily';
  return aiSvc.generateProductivityAiReport(period);
}));

/* ===================== SETTINGS & BACKUP ===================== */
router.get('/settings', wrap(async () => ({ settings: svc.getPublicSettings() })));
router.put('/settings', wrap(async req => ({ settings: svc.updateSettings(req.body || {}) })));
router.get('/export', (req, res) => {
  const payload = svc.exportAllData();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="personal-crm-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.send(JSON.stringify(payload, null, 2));
});
router.post('/restore', wrap(async req => svc.restoreBackupData(req.body)));

module.exports = router;
