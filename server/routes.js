'use strict';

const express = require('express');
const { z } = require('zod');
const store = require('./store');
const svc = require('./services');
const aiSvc = require('./ai');
const auth = require('./auth');
const emailSvc = require('./email');
const { addSseClient } = require('./scheduler');
const { logDiary } = require('./utils');

const router = express.Router();

const wrap = fn => async (req, res) => {
  try {
    const data = await fn(req, res);
    if (!res.headersSent) res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.errors.map(e => `${e.path.join('.')}: ${e.message}`).join('; ') });
    }
    const status = /not found/i.test(err.message) ? 404 : /table .* not found/i.test(err.message) ? 503 : 400;
    res.status(status).json({ error: err.message || 'Request failed.' });
  }
};

/* ===================== PUBLIC AUTH & HEALTH ===================== */
router.get('/auth/config', async (req, res) => {
  res.json(await auth.getPublicAuthConfig());
});

router.get('/health', async (req, res) => {
  try {
    const health = await store.checkHealth();
    res.status(health.ok ? 200 : 503).json(health);
  } catch (err) {
    res.status(503).json({ ok: false, backend: 'online', error: err.message });
  }
});

/* All routes below require a valid Supabase session AND administrator authorization */
router.use(auth.requireAuth);
router.use(auth.requireAdmin);

router.get('/auth/me', (req, res) => {
  res.json({ user: req.user });
});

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

router.get('/tasks', wrap(async req => ({ tasks: await svc.listTasks(req.query) })));
router.post('/tasks', wrap(async req => ({ task: await svc.createTask(taskSchema.parse(req.body)) })));
router.put('/tasks/:id', wrap(async req => ({ task: await svc.updateTask(req.params.id, taskSchema.partial().parse(req.body)) })));
router.post('/tasks/:id/complete', wrap(async req => ({ task: await svc.completeTask(req.params.id) })));
router.post('/tasks/:id/snooze', wrap(async req => ({ task: await svc.snoozeTask(req.params.id, req.body || {}) })));
router.post('/tasks/:id/reschedule', wrap(async req => {
  const schema = z.object({ due_date: z.string().min(1), due_time: z.string().optional() });
  const { due_date, due_time } = schema.parse(req.body);
  return { task: await svc.updateTask(req.params.id, { due_date, due_time: due_time || '' }) };
}));
router.delete('/tasks/:id', wrap(async req => ({ deleted: await svc.deleteTask(req.params.id) })));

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

router.get('/reminders', wrap(async req => ({ reminders: await svc.listReminders(req.query) })));
router.get('/reminders/due', wrap(async () => ({ due: await svc.getDueRemindersToNotify() })));
router.post('/reminders', wrap(async req => ({ reminder: await svc.createReminder(reminderSchema.parse(req.body)) })));
router.put('/reminders/:id', wrap(async req => ({ reminder: await svc.updateReminder(req.params.id, reminderSchema.partial().parse(req.body)) })));
router.post('/reminders/:id/snooze', wrap(async req => ({ reminder: await svc.snoozeReminder(req.params.id, req.body || {}) })));
router.post('/reminders/:id/complete', wrap(async req => ({ reminder: await svc.completeReminder(req.params.id) })));
router.delete('/reminders/:id', wrap(async req => ({ deleted: await svc.deleteReminder(req.params.id) })));

/* ===================== NOTES ===================== */
const noteSchema = z.object({
  title: z.string().min(1, 'Title is required').max(240),
  content: z.string().max(50000).optional(),
  category: z.string().max(80).optional(),
  tags: z.union([z.array(z.string()), z.string()]).optional(),
  pinned: z.boolean().optional(),
  source: z.enum(['manual', 'ai', 'voice']).optional()
});

router.get('/notes', wrap(async req => ({ notes: await svc.listNotes(req.query) })));
router.post('/notes', wrap(async req => ({ note: await svc.createNote(noteSchema.parse(req.body)) })));
router.put('/notes/:id', wrap(async req => ({ note: await svc.updateNote(req.params.id, noteSchema.partial().parse(req.body)) })));
router.post('/notes/:id/pin', wrap(async req => {
  const existing = await svc.getNoteById(req.params.id);
  if (!existing) throw new Error('Note not found.');
  return { note: await svc.updateNote(req.params.id, { pinned: !existing.pinned }, { skipDiary: true }) };
}));
router.delete('/notes/:id', wrap(async req => ({ deleted: await svc.deleteNote(req.params.id) })));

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
  events: await svc.listScheduleEvents(req.query),
  tasks: (await svc.listTasks({ status: 'all' })).filter(t => t.due_date)
})));
router.post('/schedule', wrap(async req => ({ event: await svc.createScheduleEvent(eventSchema.parse(req.body)) })));
router.put('/schedule/:id', wrap(async req => ({ event: await svc.updateScheduleEvent(req.params.id, eventSchema.partial().parse(req.body)) })));
router.delete('/schedule/:id', wrap(async req => ({ deleted: await svc.deleteScheduleEvent(req.params.id) })));

/* ===================== DIARY ===================== */
router.get('/diary', wrap(async req => ({ entries: await svc.listDiaryEntries(req.query) })));
router.post('/diary/manual', wrap(async req => {
  const schema = z.object({
    description: z.string().min(1, 'Description is required').max(2000),
    category: z.string().optional(),
    entry_date: z.string().optional(),
    entry_time: z.string().optional()
  });
  return { entry: await svc.addManualDiaryEntry(schema.parse(req.body)) };
}));
router.post('/diary/summary', wrap(async req => {
  const { period = 'daily', date = null } = req.body || {};
  return aiSvc.generateDiaryAiSummary(period, date);
}));

/* ===================== AI ASSISTANT ===================== */
router.get('/ai/history', wrap(async req => ({
  messages: await aiSvc.getChatHistory(req.query.session_id || 'default'),
  actionLogs: await aiSvc.getAiActionLogs(50)
})));
router.delete('/ai/history', wrap(async req => {
  await aiSvc.clearChatHistory(req.query.session_id || 'default');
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

/* ===================== EMAIL ===================== */
router.post('/email/test', wrap(async req => {
  const to = (req.body && req.body.to) || (req.user && req.user.email && req.user.mode === 'supabase' ? req.user.email : '') || store.cleanEnv(process.env.EMAIL_USER);
  const res = await emailSvc.sendEmail({
    to,
    subject: 'MA Personal CRM — Email Integration Test',
    text: `Hello ${req.user?.name || 'there'},\n\nYour Personal CRM email integration (SMTP) is working correctly.\nSent at: ${new Date().toISOString()}`
  });
  await logDiary({
    description: `Test email sent to ${res.to}`,
    category: 'general',
    action_type: 'email_test',
    source: 'auto',
    dedupeKey: `email:test:${Date.now()}`
  });
  return res;
}));

router.post('/email/send', wrap(async req => {
  const schema = z.object({
    to: z.string().email('Enter a valid recipient email'),
    subject: z.string().min(1, 'Subject is required').max(300),
    text: z.string().min(1, 'Message body is required').max(20000)
  });
  const payload = schema.parse(req.body);
  const res = await emailSvc.sendEmail(payload);
  await logDiary({
    description: `Email sent to ${res.to}: "${res.subject}"`,
    category: 'general',
    action_type: 'email_sent',
    source: 'auto',
    dedupeKey: `email:send:${Date.now()}:${res.to}`
  });
  return res;
}));

/* ===================== SETTINGS & BACKUP ===================== */
router.get('/settings', wrap(async () => ({ settings: await svc.getPublicSettings() })));
router.put('/settings', auth.requireAdmin, wrap(async req => ({ settings: await svc.updateSettings(req.body || {}) })));
router.get('/export', async (req, res) => {
  try {
    const payload = await svc.exportAllData();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="personal-crm-backup-${new Date().toISOString().slice(0, 10)}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
router.post('/restore', wrap(async req => svc.restoreBackupData(req.body)));

module.exports = router;
