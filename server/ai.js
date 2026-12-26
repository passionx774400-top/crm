'use strict';

const { GoogleGenAI, Type } = require('@google/genai');
const store = require('./store');
const svc = require('./services');
const { uid, getTimezone, formatInTimezone, addDaysToDateStr, logDiary } = require('./utils');

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-2.5-pro', 'gemini-2.0-flash'];
const DEPRECATED_MODELS = new Set(['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash']);

function getApiKey() {
  return store.cleanEnv(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
}

async function getModelName() {
  const configured = (await store.getSetting('gemini_model', process.env.GEMINI_MODEL || DEFAULT_MODEL)) || DEFAULT_MODEL;
  return DEPRECATED_MODELS.has(configured) ? DEFAULT_MODEL : configured;
}

async function generateWithFallback(ai, primaryModel, params) {
  const candidates = [primaryModel, ...FALLBACK_MODELS.filter(m => m !== primaryModel)];
  let lastErr = null;
  for (const m of candidates) {
    try {
      const response = await ai.models.generateContent({ ...params, model: m });
      return { response, modelUsed: m };
    } catch (err) {
      lastErr = err;
      const is404 = err?.status === 404 || err?.statusCode === 404 || /NOT_FOUND|no longer available|not found/i.test(err?.message || '');
      if (!is404) throw err;
    }
  }
  throw lastErr;
}

function getClient() {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings or Vercel Environment Variables.');
  }
  return new GoogleGenAI({ apiKey });
}

function formatGeminiError(err) {
  const msg = String(err?.message || err || 'Gemini API request failed.');
  const status = err?.status || err?.statusCode;
  if (status === 401 || status === 403 || /API_KEY_INVALID|API key not valid/i.test(msg)) {
    return new Error('Invalid Gemini API key. Please check GEMINI_API_KEY in Vercel Environment Variables or Settings.');
  }
  if (status === 404 || /NOT_FOUND|is not found|no longer available/i.test(msg)) {
    return new Error(`Gemini model not found (${msg}). Please select ${DEFAULT_MODEL} in Settings.`);
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) {
    return new Error('Gemini API rate limit or quota reached. Please wait a moment and try again.');
  }
  return new Error(msg);
}

function safeJson(str, fallback) {
  try { return JSON.parse(str); } catch { return fallback; }
}

const CRM_TOOLS = [
  {
    functionDeclarations: [
      {
        name: 'createTask',
        description: 'Create a new task in the CRM database.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            description: { type: Type.STRING },
            due_date: { type: Type.STRING, description: 'YYYY-MM-DD' },
            due_time: { type: Type.STRING, description: 'HH:MM' },
            priority: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
            category: { type: Type.STRING },
            notes: { type: Type.STRING },
            create_reminder: { type: Type.BOOLEAN }
          },
          required: ['title']
        }
      },
      {
        name: 'updateTask',
        description: 'Update or reschedule an existing task by id or title query.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            task_id: { type: Type.STRING },
            title_query: { type: Type.STRING },
            title: { type: Type.STRING },
            description: { type: Type.STRING },
            due_date: { type: Type.STRING },
            due_time: { type: Type.STRING },
            priority: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
            category: { type: Type.STRING },
            status: { type: Type.STRING, enum: ['pending', 'in_progress', 'completed', 'overdue', 'cancelled'] },
            notes: { type: Type.STRING }
          }
        }
      },
      {
        name: 'completeTask',
        description: 'Mark a task as completed in the database and log it in the daily diary.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            task_id: { type: Type.STRING },
            title_query: { type: Type.STRING, description: 'Task title or "last" for most recent pending task' }
          }
        }
      },
      {
        name: 'deleteTask',
        description: 'Request user confirmation to delete a task permanently.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            task_id: { type: Type.STRING },
            title_query: { type: Type.STRING }
          }
        }
      },
      {
        name: 'getTasks',
        description: 'Fetch real tasks from the database.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            status: { type: Type.STRING, enum: ['all', 'pending', 'in_progress', 'completed', 'overdue', 'cancelled', 'high_priority'] },
            due_date: { type: Type.STRING },
            priority: { type: Type.STRING, enum: ['all', 'high', 'medium', 'low'] },
            q: { type: Type.STRING }
          }
        }
      },
      {
        name: 'bulkRescheduleTasks',
        description: 'Propose moving multiple unfinished tasks to a new date (requires user confirmation).',
        parameters: {
          type: Type.OBJECT,
          properties: {
            from_date: { type: Type.STRING },
            new_date: { type: Type.STRING },
            new_time: { type: Type.STRING }
          },
          required: ['new_date']
        }
      },
      {
        name: 'createReminder',
        description: 'Create a one-time or recurring reminder.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            description: { type: Type.STRING },
            date: { type: Type.STRING },
            time: { type: Type.STRING },
            recurrence: { type: Type.STRING, enum: ['none', 'daily', 'weekly', 'monthly', 'custom'] },
            recurrence_interval: { type: Type.INTEGER }
          },
          required: ['title', 'date', 'time']
        }
      },
      {
        name: 'updateReminder',
        description: 'Update or reschedule an existing reminder.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            reminder_id: { type: Type.STRING },
            title_query: { type: Type.STRING },
            title: { type: Type.STRING },
            date: { type: Type.STRING },
            time: { type: Type.STRING },
            recurrence: { type: Type.STRING, enum: ['none', 'daily', 'weekly', 'monthly', 'custom'] }
          }
        }
      },
      {
        name: 'snoozeReminder',
        description: 'Snooze an existing reminder by a number of minutes.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            reminder_id: { type: Type.STRING },
            title_query: { type: Type.STRING },
            minutes: { type: Type.INTEGER }
          }
        }
      },
      {
        name: 'createNote',
        description: 'Create and save a note in the CRM database.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            content: { type: Type.STRING },
            category: { type: Type.STRING },
            tags: { type: Type.ARRAY, items: { type: Type.STRING } },
            pinned: { type: Type.BOOLEAN }
          },
          required: ['title', 'content']
        }
      },
      {
        name: 'searchNotes',
        description: 'Search saved notes in the database.',
        parameters: {
          type: Type.OBJECT,
          properties: { q: { type: Type.STRING }, category: { type: Type.STRING } }
        }
      },
      {
        name: 'createScheduleEvent',
        description: 'Create a single appointment, meeting, or personal schedule event.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            description: { type: Type.STRING },
            event_type: { type: Type.STRING, enum: ['appointment', 'meeting', 'personal', 'task'] },
            start_date: { type: Type.STRING },
            start_time: { type: Type.STRING },
            end_time: { type: Type.STRING },
            location: { type: Type.STRING }
          },
          required: ['title', 'start_date', 'start_time']
        }
      },
      {
        name: 'updateScheduleEvent',
        description: 'Update or reschedule an existing schedule event.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            event_id: { type: Type.STRING },
            title_query: { type: Type.STRING },
            title: { type: Type.STRING },
            start_date: { type: Type.STRING },
            start_time: { type: Type.STRING },
            end_time: { type: Type.STRING },
            location: { type: Type.STRING },
            status: { type: Type.STRING, enum: ['scheduled', 'completed', 'cancelled'] }
          }
        }
      },
      {
        name: 'getSchedule',
        description: 'Fetch scheduled events and tasks for a date or range.',
        parameters: {
          type: Type.OBJECT,
          properties: { date: { type: Type.STRING }, from: { type: Type.STRING }, to: { type: Type.STRING } }
        }
      },
      {
        name: 'proposeSchedule',
        description: 'Propose a multi-event daily schedule for user confirmation before saving.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            date: { type: Type.STRING },
            events: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  event_type: { type: Type.STRING, enum: ['appointment', 'meeting', 'personal', 'task'] },
                  start_time: { type: Type.STRING },
                  end_time: { type: Type.STRING },
                  description: { type: Type.STRING }
                },
                required: ['title', 'start_time']
              }
            }
          },
          required: ['date', 'events']
        }
      },
      {
        name: 'getDiary',
        description: 'Read real activity diary entries.',
        parameters: {
          type: Type.OBJECT,
          properties: { date: { type: Type.STRING }, from: { type: Type.STRING }, to: { type: Type.STRING }, category: { type: Type.STRING } }
        }
      },
      {
        name: 'generateDailySummary',
        description: 'Fetch real diary entries and tasks for a day to summarize accomplishments.',
        parameters: { type: Type.OBJECT, properties: { date: { type: Type.STRING } } }
      },
      {
        name: 'generateWeeklySummary',
        description: 'Fetch real diary entries and stats for the last 7 days.',
        parameters: { type: Type.OBJECT, properties: { end_date: { type: Type.STRING } } }
      }
    ]
  }
];

async function logAiAction(functionName, args, result, status, inputMode = 'text') {
  const id = uid('act');
  await store.insertRow('ai_action_logs', {
    id,
    function_name: functionName,
    args_json: JSON.stringify(args || {}),
    result_json: JSON.stringify(result || {}),
    status,
    input_mode: inputMode,
    created_at: new Date().toISOString()
  });
  return id;
}

async function executeToolCall(name, args = {}, inputMode = 'text') {
  const tz = await getTimezone();
  const todayStr = formatInTimezone(new Date(), tz).date;

  try {
    switch (name) {
      case 'createTask': {
        const task = await svc.createTask(args);
        await logAiAction(name, args, { id: task.id, title: task.title }, 'executed', inputMode);
        return { ok: true, task };
      }
      case 'updateTask': {
        const target = args.task_id ? await svc.getTaskById(args.task_id) : await svc.findTaskByQuery(args.title_query);
        if (!target) {
          const res = { ok: false, error: 'Matching task not found in database.' };
          await logAiAction(name, args, res, 'failed', inputMode);
          return res;
        }
        const updated = await svc.updateTask(target.id, args);
        await logAiAction(name, args, { id: updated.id, title: updated.title }, 'executed', inputMode);
        return { ok: true, task: updated };
      }
      case 'completeTask': {
        let target = null;
        if (args.task_id) target = await svc.getTaskById(args.task_id);
        else if (!args.title_query || /^(last|latest|recent|akhri|pichla)$/i.test(args.title_query.trim())) {
          const pending = (await svc.listTasks({ sort: 'created_at' })).filter(t => ['pending', 'in_progress', 'overdue'].includes(t.status));
          target = pending[0] || null;
        } else {
          target = await svc.findTaskByQuery(args.title_query);
        }
        if (!target) {
          const res = { ok: false, error: 'No matching pending task found.' };
          await logAiAction(name, args, res, 'failed', inputMode);
          return res;
        }
        const completed = await svc.completeTask(target.id);
        await logAiAction(name, args, { id: completed.id, title: completed.title }, 'executed', inputMode);
        return { ok: true, task: completed };
      }
      case 'deleteTask': {
        const target = args.task_id ? await svc.getTaskById(args.task_id) : await svc.findTaskByQuery(args.title_query);
        if (!target) {
          const res = { ok: false, error: 'Matching task not found.' };
          await logAiAction(name, args, res, 'failed', inputMode);
          return res;
        }
        const confirmation = {
          type: 'deleteTask',
          title: 'Confirm Task Deletion',
          summary: `Delete task "${target.title}"${target.due_date ? ` (due ${target.due_date})` : ''}?`,
          payload: { task_id: target.id, title: target.title }
        };
        const actionLogId = await logAiAction(name, args, confirmation, 'pending_confirmation', inputMode);
        return { ok: true, requiresConfirmation: true, actionLogId, confirmation };
      }
      case 'getTasks': {
        const tasks = await svc.listTasks(args);
        await logAiAction(name, args, { count: tasks.length }, 'executed', inputMode);
        return { ok: true, count: tasks.length, tasks };
      }
      case 'bulkRescheduleTasks': {
        await svc.syncOverdueStatuses();
        const allUnfinished = (await store.listAll('tasks')).filter(t => ['pending', 'in_progress', 'overdue'].includes(t.status));
        const affected = args.from_date ? allUnfinished.filter(t => !t.due_date || t.due_date <= args.from_date) : allUnfinished;
        if (!affected.length) {
          const res = { ok: false, error: 'There are no unfinished tasks to reschedule.' };
          await logAiAction(name, args, res, 'executed', inputMode);
          return res;
        }
        const confirmation = {
          type: 'bulkRescheduleTasks',
          title: 'Confirm Bulk Task Reschedule',
          summary: `Move ${affected.length} unfinished task(s) to ${args.new_date}${args.new_time ? ' at ' + args.new_time : ''}:`,
          items: affected.map(t => ({ id: t.id, title: t.title, current_due: t.due_date || 'No date' })),
          payload: { task_ids: affected.map(t => t.id), new_date: args.new_date, new_time: args.new_time || '' }
        };
        const actionLogId = await logAiAction(name, args, confirmation, 'pending_confirmation', inputMode);
        return { ok: true, requiresConfirmation: true, actionLogId, confirmation };
      }
      case 'createReminder': {
        const reminder = await svc.createReminder(args);
        await logAiAction(name, args, { id: reminder.id, title: reminder.title }, 'executed', inputMode);
        return { ok: true, reminder };
      }
      case 'updateReminder': {
        let target = args.reminder_id ? await svc.getReminderById(args.reminder_id) : null;
        if (!target && args.title_query) {
          target = (await store.listAll('reminders')).find(r => r.title.toLowerCase().includes(String(args.title_query).toLowerCase())) || null;
        }
        if (!target) {
          const res = { ok: false, error: 'Matching reminder not found.' };
          await logAiAction(name, args, res, 'failed', inputMode);
          return res;
        }
        const updated = await svc.updateReminder(target.id, args);
        await logAiAction(name, args, { id: updated.id, title: updated.title }, 'executed', inputMode);
        return { ok: true, reminder: updated };
      }
      case 'snoozeReminder': {
        let target = args.reminder_id ? await svc.getReminderById(args.reminder_id) : null;
        const active = (await svc.listReminders({ status: 'active' }));
        if (!target && args.title_query) target = active.find(r => r.title.toLowerCase().includes(String(args.title_query).toLowerCase())) || null;
        if (!target) target = active[0] || null;
        if (!target) {
          const res = { ok: false, error: 'No active reminder found to snooze.' };
          await logAiAction(name, args, res, 'failed', inputMode);
          return res;
        }
        const snoozed = await svc.snoozeReminder(target.id, { minutes: args.minutes || 15 });
        await logAiAction(name, args, { id: snoozed.id, title: snoozed.title }, 'executed', inputMode);
        return { ok: true, reminder: snoozed };
      }
      case 'createNote': {
        const note = await svc.createNote({ ...args, source: inputMode === 'voice' ? 'voice' : 'ai' });
        await logAiAction(name, args, { id: note.id, title: note.title }, 'executed', inputMode);
        return { ok: true, note };
      }
      case 'searchNotes': {
        const notes = await svc.listNotes(args);
        await logAiAction(name, args, { count: notes.length }, 'executed', inputMode);
        return { ok: true, count: notes.length, notes: notes.slice(0, 15) };
      }
      case 'createScheduleEvent': {
        const event = await svc.createScheduleEvent(args);
        await logAiAction(name, args, { id: event.id, title: event.title }, 'executed', inputMode);
        return { ok: true, event };
      }
      case 'updateScheduleEvent': {
        let target = args.event_id ? await svc.getScheduleEventById(args.event_id) : null;
        if (!target && args.title_query) {
          target = (await store.listAll('schedule_events')).find(e => e.status !== 'cancelled' && e.title.toLowerCase().includes(String(args.title_query).toLowerCase())) || null;
        }
        if (!target) {
          const res = { ok: false, error: 'Matching schedule event not found.' };
          await logAiAction(name, args, res, 'failed', inputMode);
          return res;
        }
        const updated = await svc.updateScheduleEvent(target.id, args);
        await logAiAction(name, args, { id: updated.id, title: updated.title }, 'executed', inputMode);
        return { ok: true, event: updated };
      }
      case 'getSchedule': {
        const events = await svc.listScheduleEvents(args);
        const tasks = await svc.listTasks({ due_date: args.date || undefined });
        await logAiAction(name, args, { eventsCount: events.length }, 'executed', inputMode);
        return { ok: true, date: args.date || args.from || todayStr, events, scheduledTasks: tasks };
      }
      case 'proposeSchedule': {
        const events = Array.isArray(args.events) ? args.events : [];
        if (!events.length) return { ok: false, error: 'No events provided.' };
        const confirmation = {
          type: 'proposeSchedule',
          title: `Confirm Schedule for ${args.date}`,
          summary: `Save ${events.length} scheduled item(s) for ${args.date}:`,
          items: events.map(e => ({ title: e.title, time: `${e.start_time}${e.end_time ? '–' + e.end_time : ''}`, type: e.event_type || 'task' })),
          payload: { date: args.date, events }
        };
        const actionLogId = await logAiAction(name, args, confirmation, 'pending_confirmation', inputMode);
        return { ok: true, requiresConfirmation: true, actionLogId, confirmation };
      }
      case 'getDiary': {
        const entries = await svc.listDiaryEntries(args);
        await logAiAction(name, args, { count: entries.length }, 'executed', inputMode);
        return { ok: true, count: entries.length, entries };
      }
      case 'generateDailySummary': {
        const d = args.date || todayStr;
        const [entries, tasks] = await Promise.all([svc.listDiaryEntries({ date: d }), svc.listTasks({ due_date: d })]);
        await logAiAction(name, args, { date: d, entriesCount: entries.length }, 'executed', inputMode);
        return { ok: true, date: d, entries, tasks };
      }
      case 'generateWeeklySummary': {
        const end = args.end_date || todayStr;
        const start = addDaysToDateStr(end, -6);
        const [entries, prod] = await Promise.all([svc.listDiaryEntries({ from: start, to: end, limit: 300 }), svc.getProductivityStats()]);
        await logAiAction(name, args, { from: start, to: end, entriesCount: entries.length }, 'executed', inputMode);
        return { ok: true, from: start, to: end, entries, stats: prod.summary };
      }
      default:
        return { ok: false, error: `Unknown function: ${name}` };
    }
  } catch (err) {
    await logAiAction(name, args, { error: err.message }, 'failed', inputMode);
    return { ok: false, error: err.message };
  }
}

async function confirmPendingAction(actionLogId, approved) {
  const row = await store.getById('ai_action_logs', actionLogId);
  if (!row) throw new Error('Action confirmation record not found.');
  if (row.status !== 'pending_confirmation') throw new Error(`This action was already ${row.status}.`);

  const conf = safeJson(row.result_json, {});
  if (!approved) {
    await store.updateRow('ai_action_logs', actionLogId, { status: 'rejected' });
    const msg = `Cancelled: ${conf.title || row.function_name}. No changes were made.`;
    await saveAiMessage('assistant', msg, 'auto', 'text', [], null);
    return { ok: true, status: 'rejected', message: msg };
  }

  let outcomeText = '', resultData = {};
  if (conf.type === 'deleteTask') {
    const deleted = await svc.deleteTask(conf.payload.task_id);
    outcomeText = `Deleted task "${deleted.title}".`;
    resultData = { deletedId: deleted.id };
  } else if (conf.type === 'bulkRescheduleTasks') {
    const updated = await svc.bulkRescheduleTasks(conf.payload.task_ids, conf.payload.new_date, conf.payload.new_time);
    outcomeText = `Rescheduled ${updated.length} task(s) to ${conf.payload.new_date}${conf.payload.new_time ? ' at ' + conf.payload.new_time : ''}.`;
    resultData = { count: updated.length };
  } else if (conf.type === 'proposeSchedule') {
    const created = [];
    for (const ev of conf.payload.events || []) {
      created.push(await svc.createScheduleEvent({
        title: ev.title, description: ev.description || '', event_type: ev.event_type || 'task',
        start_date: conf.payload.date, start_time: ev.start_time, end_time: ev.end_time || ''
      }));
    }
    outcomeText = `Saved ${created.length} scheduled item(s) for ${conf.payload.date}.`;
    resultData = { count: created.length };
  } else {
    throw new Error('Unsupported confirmation action type.');
  }

  await store.updateRow('ai_action_logs', actionLogId, { status: 'confirmed', result_json: JSON.stringify(resultData) });
  await logDiary({ description: `AI confirmed action: ${outcomeText}`, category: 'ai', action_type: 'ai_action', related_entity_type: 'ai_action', related_entity_id: actionLogId });
  await saveAiMessage('assistant', outcomeText, 'auto', 'text', [{ name: conf.type, confirmed: true }], null);
  return { ok: true, status: 'confirmed', message: outcomeText, result: resultData };
}

async function saveAiMessage(role, content, language = 'auto', inputMode = 'text', toolCalls = [], pendingConfirmation = null, sessionId = 'default') {
  return store.insertRow('ai_messages', {
    id: uid('msg'),
    session_id: sessionId,
    role,
    content: String(content || ''),
    language: language || 'auto',
    input_mode: inputMode || 'text',
    tool_calls_json: JSON.stringify(toolCalls || []),
    pending_confirmation_json: pendingConfirmation ? JSON.stringify(pendingConfirmation) : '',
    created_at: new Date().toISOString()
  });
}

async function getChatHistory(sessionId = 'default', limit = 60) {
  const all = (await store.listAll('ai_messages'))
    .filter(r => r.session_id === sessionId)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    .slice(-limit);
  return all.map(r => ({
    ...r,
    tool_calls: safeJson(r.tool_calls_json, []),
    pending_confirmation: r.pending_confirmation_json ? safeJson(r.pending_confirmation_json, null) : null
  }));
}

async function clearChatHistory(sessionId = 'default') {
  const all = (await store.listAll('ai_messages')).filter(r => r.session_id === sessionId);
  for (const m of all) await store.deleteRow('ai_messages', m.id);
}

async function getAiActionLogs(limit = 60) {
  return (await store.listAll('ai_action_logs'))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, limit)
    .map(r => ({ ...r, args: safeJson(r.args_json, {}), result: safeJson(r.result_json, {}) }));
}

async function buildSystemInstruction() {
  const tz = await getTimezone();
  const now = new Date();
  const fmt = formatInTimezone(now, tz);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(now);
  const tomorrow = addDaysToDateStr(fmt.date, 1);
  const userName = await store.getSetting('user_name', 'User');
  const langPref = await store.getSetting('language', 'auto');

  return `You are the Personal AI CRM Assistant for ${userName}.
Current local date & time: ${weekday}, ${fmt.date} at ${fmt.time} (Timezone: ${tz}).
Tomorrow's date is: ${tomorrow}.

CORE RULES:
1. Manage the user's real CRM database (tasks, reminders, notes, schedule events, automatic daily diary) via function tools.
2. NEVER fabricate records. Always call database tools first.
3. Convert relative dates/times accurately using ${fmt.date}, ${fmt.time}, and timezone ${tz}.
4. Understand and respond in English, Urdu (اردو), and Roman Urdu (${langPref === 'auto' ? 'match the user language' : langPref}).
5. For destructive/bulk/schedule-proposal actions, return pending confirmation and ask the user to confirm.
6. Keep replies concise and clear for both reading and voice playback.`;
}

async function handleChat({ message, sessionId = 'default', inputMode = 'text' }) {
  const cleanMsg = String(message || '').trim();
  if (!cleanMsg) throw new Error('Message cannot be empty.');

  const userRecord = await saveAiMessage('user', cleanMsg, 'auto', inputMode, [], null, sessionId);
  const ai = getClient();
  const model = await getModelName();

  const recent = (await getChatHistory(sessionId, 14));
  // Ensure alternating user/model turns (if a previous turn errored and left consecutive user messages)
  const contents = [];
  for (const r of recent) {
    const role = r.role === 'assistant' ? 'model' : 'user';
    if (contents.length && contents[contents.length - 1].role === role) {
      contents[contents.length - 1].parts[0].text += '\n' + r.content;
    } else {
      contents.push({ role, parts: [{ text: r.content }] });
    }
  }
  const sysInstr = await buildSystemInstruction();

  const executedTools = [];
  let pendingConfirmation = null;
  let finalText = '';

  try {
    for (let turn = 0; turn < 6; turn++) {
      const { response } = await generateWithFallback(ai, model, {
        contents,
        config: { systemInstruction: sysInstr, tools: CRM_TOOLS, temperature: 0.3 }
      });

      const fcalls = response.functionCalls;
      if (fcalls && fcalls.length > 0) {
        const modelParts = response.candidates?.[0]?.content?.parts || fcalls.map(fc => ({ functionCall: fc }));
        contents.push({ role: 'model', parts: modelParts });

        const responseParts = [];
        for (const fc of fcalls) {
          const result = await executeToolCall(fc.name, fc.args || {}, inputMode);
          executedTools.push({ name: fc.name, args: fc.args || {}, ok: result.ok, requiresConfirmation: Boolean(result.requiresConfirmation) });
          if (result.requiresConfirmation) {
            pendingConfirmation = { actionLogId: result.actionLogId, ...result.confirmation };
          }
          responseParts.push({ functionResponse: { name: fc.name, response: { result } } });
        }
        contents.push({ role: 'user', parts: responseParts });
        continue;
      }

      finalText = (response.text || '').trim();
      break;
    }
  } catch (err) {
    throw formatGeminiError(err);
  }

  if (!finalText) {
    finalText = executedTools.length ? 'Done. I have processed your request in the CRM.' : 'I could not generate a response right now.';
  }

  const assistantRecord = await saveAiMessage('assistant', finalText, 'auto', inputMode, executedTools, pendingConfirmation, sessionId);
  return {
    userMessage: userRecord,
    assistantMessage: { ...assistantRecord, tool_calls: executedTools, pending_confirmation: pendingConfirmation },
    executedTools,
    pendingConfirmation
  };
}

async function testGeminiConnection() {
  const start = Date.now();
  const ai = getClient();
  const model = await getModelName();
  try {
    const { response, modelUsed } = await generateWithFallback(ai, model, { contents: 'Reply with OK in two words or less.' });
    return { ok: true, model: modelUsed, latencyMs: Date.now() - start, reply: (response.text || 'OK').trim() };
  } catch (err) {
    throw formatGeminiError(err);
  }
}

async function generateDiaryAiSummary(period = 'daily', targetDate = null) {
  const tz = await getTimezone();
  const todayStr = targetDate || formatInTimezone(new Date(), tz).date;
  const start = period === 'weekly' ? addDaysToDateStr(todayStr, -6) : todayStr;
  const end = todayStr;

  const entries = await svc.listDiaryEntries({ from: start, to: end, limit: 300 });
  if (!entries.length) {
    return { period, period_start: start, period_end: end, summary: `No recorded activities were found for ${period === 'weekly' ? `${start} to ${end}` : start}.`, highlights: [], aiPowered: false };
  }

  const apiKey = getApiKey();
  let resultObj;
  if (apiKey) {
    const ai = getClient();
    const model = await getModelName();
    const prompt = `Summarize ONLY these real CRM diary entries from ${start} to ${end}. NEVER fabricate any activity.
Return JSON with keys: "summary", "highlights" (array of strings), "categories_breakdown".
Entries:
${entries.map(e => `- [${e.entry_date} ${e.entry_time}] (${e.category}/${e.source}) ${e.description}`).join('\n')}`;
    const resp = await ai.models.generateContent({ model, contents: prompt, config: { responseMimeType: 'application/json', temperature: 0.2 } });
    const parsed = safeJson(resp.text, null);
    resultObj = {
      period, period_start: start, period_end: end,
      summary: parsed?.summary || resp.text || 'Summary generated.',
      highlights: Array.isArray(parsed?.highlights) ? parsed.highlights : [],
      categories_breakdown: parsed?.categories_breakdown || '',
      entryCount: entries.length, aiPowered: true
    };
  } else {
    const byCat = {};
    for (const e of entries) byCat[e.category] = (byCat[e.category] || 0) + 1;
    resultObj = {
      period, period_start: start, period_end: end,
      summary: `Recorded ${entries.length} real activity entries between ${start} and ${end}. Configure GEMINI_API_KEY in Settings for AI summaries.`,
      highlights: entries.slice(0, 5).map(e => `${e.entry_date} ${e.entry_time}: ${e.description}`),
      categories_breakdown: Object.entries(byCat).map(([k, v]) => `${k}: ${v}`).join(', '),
      entryCount: entries.length, aiPowered: false
    };
  }

  await store.insertRow('ai_reports', {
    id: uid('rep'), report_type: period === 'weekly' ? 'weekly_diary' : 'daily_diary',
    period_start: start, period_end: end, content_json: JSON.stringify(resultObj), created_at: new Date().toISOString()
  });

  return resultObj;
}

async function generateProductivityAiReport(period = 'daily') {
  const stats = await svc.getProductivityStats();
  const start = period === 'weekly' ? addDaysToDateStr(stats.today, -6) : stats.today;
  const end = stats.today;
  const diary = await svc.listDiaryEntries({ from: start, to: end, limit: 200 });

  const apiKey = getApiKey();
  let report;
  if (apiKey) {
    const ai = getClient();
    const model = await getModelName();
    const prompt = `Analyze this user's REAL CRM productivity data for ${period} (${start} to ${end}). Do not fabricate tasks or stats.
Return JSON with keys: "executive_summary", "performance_score", "suggested_priorities" (array), "tomorrow_recommendations" (array), "unfinished_task_advice" (array).
Data: ${JSON.stringify({ summary: stats.summary, byCategory: stats.byCategory, unfinishedTasks: stats.unfinishedTasks.map(t => ({ title: t.title, status: t.status, priority: t.priority, due_date: t.due_date })), recentDiaryCount: diary.length })}`;
    const resp = await ai.models.generateContent({ model, contents: prompt, config: { responseMimeType: 'application/json', temperature: 0.3 } });
    const parsed = safeJson(resp.text, {});
    report = {
      period, period_start: start, period_end: end,
      executive_summary: parsed.executive_summary || 'Productivity report generated from real database records.',
      performance_score: typeof parsed.performance_score === 'number' ? parsed.performance_score : stats.summary.overallCompletionRate,
      suggested_priorities: Array.isArray(parsed.suggested_priorities) ? parsed.suggested_priorities : [],
      tomorrow_recommendations: Array.isArray(parsed.tomorrow_recommendations) ? parsed.tomorrow_recommendations : [],
      unfinished_task_advice: Array.isArray(parsed.unfinished_task_advice) ? parsed.unfinished_task_advice : [],
      aiPowered: true
    };
  } else {
    report = {
      period, period_start: start, period_end: end,
      executive_summary: `Based on real records: ${stats.summary.completedTasks} completed, ${stats.summary.pendingTasks} pending, and ${stats.summary.overdueTasks} overdue tasks (${stats.summary.overallCompletionRate}% completion rate).`,
      performance_score: stats.summary.overallCompletionRate,
      suggested_priorities: stats.unfinishedTasks.filter(t => t.priority === 'high' || t.status === 'overdue').slice(0, 5).map(t => `${t.title} (${t.status}, ${t.priority})`),
      tomorrow_recommendations: [
        stats.summary.overdueTasks > 0 ? `Clear or reschedule ${stats.summary.overdueTasks} overdue task(s) first thing tomorrow.` : 'Keep your schedule clear by reviewing upcoming tasks tonight.',
        'Set reminders for high-priority tasks so nothing slips through.'
      ],
      unfinished_task_advice: stats.unfinishedTasks.slice(0, 5).map(t => `"${t.title}" — ${t.due_date ? 'due ' + t.due_date : 'no due date'}`),
      aiPowered: false
    };
  }

  const id = uid('rep');
  await store.insertRow('ai_reports', {
    id, report_type: period === 'weekly' ? 'weekly_productivity' : 'daily_productivity',
    period_start: start, period_end: end, content_json: JSON.stringify(report), created_at: new Date().toISOString()
  });
  return { id, ...report };
}

module.exports = {
  testGeminiConnection,
  handleChat,
  confirmPendingAction,
  getChatHistory,
  clearChatHistory,
  getAiActionLogs,
  generateDiaryAiSummary,
  generateProductivityAiReport
};
