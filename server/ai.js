'use strict';

const { GoogleGenAI, Type } = require('@google/genai');
const { db, getSetting } = require('./db');
const svc = require('./services');
const { uid, getTimezone, formatInTimezone, addDaysToDateStr, logDiary } = require('./utils');

function getApiKey() {
  return (process.env.GEMINI_API_KEY || '').trim();
}

function getModelName() {
  return getSetting('gemini_model', process.env.GEMINI_MODEL || 'gemini-2.5-flash') || 'gemini-2.5-flash';
}

function getClient() {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings or in the .env file.');
  }
  return new GoogleGenAI({ apiKey });
}

/* ===================== TOOL DECLARATIONS ===================== */
const CRM_TOOLS = [
  {
    functionDeclarations: [
      {
        name: 'createTask',
        description: 'Create a new task in the CRM database.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING, description: 'Concise task title' },
            description: { type: Type.STRING, description: 'Optional detailed description' },
            due_date: { type: Type.STRING, description: 'Due date in YYYY-MM-DD format' },
            due_time: { type: Type.STRING, description: 'Due time in 24-hour HH:MM format' },
            priority: { type: Type.STRING, enum: ['high', 'medium', 'low'], description: 'Task priority' },
            category: { type: Type.STRING, description: 'Category such as Work, Personal, Client, Health, General' },
            notes: { type: Type.STRING, description: 'Optional extra notes' },
            create_reminder: { type: Type.BOOLEAN, description: 'Set true to also create a reminder at due date/time' }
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
            task_id: { type: Type.STRING, description: 'Task ID if known' },
            title_query: { type: Type.STRING, description: 'Task title to search if task_id is unknown' },
            title: { type: Type.STRING, description: 'New title' },
            description: { type: Type.STRING, description: 'New description' },
            due_date: { type: Type.STRING, description: 'New due date YYYY-MM-DD' },
            due_time: { type: Type.STRING, description: 'New due time HH:MM' },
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
            task_id: { type: Type.STRING, description: 'Task ID if known' },
            title_query: { type: Type.STRING, description: 'Task title or keyword (or "last" for the most recent pending task)' }
          }
        }
      },
      {
        name: 'deleteTask',
        description: 'Request user confirmation to delete a task permanently. Does not delete until user confirms.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            task_id: { type: Type.STRING, description: 'Task ID if known' },
            title_query: { type: Type.STRING, description: 'Task title to find if task_id is unknown' }
          }
        }
      },
      {
        name: 'getTasks',
        description: 'Fetch real tasks from the database with optional filters.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            status: { type: Type.STRING, enum: ['all', 'pending', 'in_progress', 'completed', 'overdue', 'cancelled', 'high_priority'] },
            due_date: { type: Type.STRING, description: 'Filter by YYYY-MM-DD' },
            priority: { type: Type.STRING, enum: ['all', 'high', 'medium', 'low'] },
            q: { type: Type.STRING, description: 'Search keyword' }
          }
        }
      },
      {
        name: 'bulkRescheduleTasks',
        description: 'Propose moving multiple unfinished/pending/overdue tasks to a new date (requires user confirmation before applying).',
        parameters: {
          type: Type.OBJECT,
          properties: {
            from_date: { type: Type.STRING, description: 'Optional filter: only tasks due on or before this YYYY-MM-DD date' },
            new_date: { type: Type.STRING, description: 'Target date in YYYY-MM-DD format' },
            new_time: { type: Type.STRING, description: 'Optional new time HH:MM' }
          },
          required: ['new_date']
        }
      },
      {
        name: 'createReminder',
        description: 'Create a one-time or recurring reminder in the database.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING, description: 'Reminder title' },
            description: { type: Type.STRING, description: 'Optional description' },
            date: { type: Type.STRING, description: 'Date in YYYY-MM-DD format' },
            time: { type: Type.STRING, description: 'Time in 24-hour HH:MM format' },
            recurrence: { type: Type.STRING, enum: ['none', 'daily', 'weekly', 'monthly', 'custom'] },
            recurrence_interval: { type: Type.INTEGER, description: 'Interval for recurring reminder (default 1)' }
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
            minutes: { type: Type.INTEGER, description: 'Minutes to snooze (default 15)' }
          }
        }
      },
      {
        name: 'createNote',
        description: 'Create and save a note in the CRM database.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING, description: 'Note title' },
            content: { type: Type.STRING, description: 'Note body content' },
            category: { type: Type.STRING, description: 'Category such as Work, Meeting, Personal, Ideas' },
            tags: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Optional tags' },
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
          properties: {
            q: { type: Type.STRING, description: 'Search query' },
            category: { type: Type.STRING }
          }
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
            start_date: { type: Type.STRING, description: 'YYYY-MM-DD' },
            start_time: { type: Type.STRING, description: 'HH:MM' },
            end_time: { type: Type.STRING, description: 'HH:MM' },
            location: { type: Type.STRING }
          },
          required: ['title', 'start_date', 'start_time']
        }
      },
      {
        name: 'updateScheduleEvent',
        description: 'Update or reschedule an existing meeting/appointment/event.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            event_id: { type: Type.STRING },
            title_query: { type: Type.STRING },
            title: { type: Type.STRING },
            start_date: { type: Type.STRING, description: 'YYYY-MM-DD' },
            start_time: { type: Type.STRING, description: 'HH:MM' },
            end_time: { type: Type.STRING, description: 'HH:MM' },
            location: { type: Type.STRING },
            status: { type: Type.STRING, enum: ['scheduled', 'completed', 'cancelled'] }
          }
        }
      },
      {
        name: 'getSchedule',
        description: 'Fetch scheduled events and tasks for a date or date range.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            date: { type: Type.STRING, description: 'Single date YYYY-MM-DD' },
            from: { type: Type.STRING, description: 'Start date YYYY-MM-DD' },
            to: { type: Type.STRING, description: 'End date YYYY-MM-DD' }
          }
        }
      },
      {
        name: 'proposeSchedule',
        description: 'Propose a multi-event daily schedule for user confirmation before saving to the database.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            date: { type: Type.STRING, description: 'Target date YYYY-MM-DD' },
            events: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  event_type: { type: Type.STRING, enum: ['appointment', 'meeting', 'personal', 'task'] },
                  start_time: { type: Type.STRING, description: 'HH:MM' },
                  end_time: { type: Type.STRING, description: 'HH:MM' },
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
        description: 'Read real activity diary entries for a date or range.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            date: { type: Type.STRING, description: 'YYYY-MM-DD' },
            from: { type: Type.STRING, description: 'YYYY-MM-DD' },
            to: { type: Type.STRING, description: 'YYYY-MM-DD' },
            category: { type: Type.STRING }
          }
        }
      },
      {
        name: 'generateDailySummary',
        description: 'Fetch all real diary entries and completed tasks for a specific day to summarize what was accomplished.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            date: { type: Type.STRING, description: 'YYYY-MM-DD (defaults to today)' }
          }
        }
      },
      {
        name: 'generateWeeklySummary',
        description: 'Fetch real diary entries and task statistics for the last 7 days to generate a weekly summary.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            end_date: { type: Type.STRING, description: 'YYYY-MM-DD (defaults to today)' }
          }
        }
      }
    ]
  }
];

/* ===================== TOOL EXECUTION ===================== */
function logAiAction(functionName, args, result, status, inputMode = 'text') {
  const id = uid('act');
  const nowIso = new Date().toISOString();
  db.prepare(`
    INSERT INTO ai_action_logs (id, function_name, args_json, result_json, status, input_mode, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, functionName, JSON.stringify(args || {}), JSON.stringify(result || {}), status, inputMode, nowIso);
  return id;
}

function executeToolCall(name, args = {}, inputMode = 'text') {
  const tz = getTimezone();
  const todayStr = formatInTimezone(new Date(), tz).date;

  try {
    switch (name) {
      case 'createTask': {
        const task = svc.createTask(args);
        logAiAction(name, args, { id: task.id, title: task.title }, 'executed', inputMode);
        return { ok: true, task };
      }

      case 'updateTask': {
        const target = args.task_id ? svc.getTaskById(args.task_id) : svc.findTaskByQuery(args.title_query);
        if (!target) {
          const res = { ok: false, error: 'Matching task not found in database.' };
          logAiAction(name, args, res, 'failed', inputMode);
          return res;
        }
        const updated = svc.updateTask(target.id, args);
        logAiAction(name, args, { id: updated.id, title: updated.title }, 'executed', inputMode);
        return { ok: true, task: updated };
      }

      case 'completeTask': {
        let target = null;
        if (args.task_id) {
          target = svc.getTaskById(args.task_id);
        } else if (!args.title_query || /^(last|latest|recent|akhri|pichla)$/i.test(args.title_query.trim())) {
          target = db.prepare("SELECT * FROM tasks WHERE status IN ('pending','in_progress','overdue') ORDER BY created_at DESC LIMIT 1").get();
        } else {
          target = svc.findTaskByQuery(args.title_query);
        }
        if (!target) {
          const res = { ok: false, error: 'No matching pending task found.' };
          logAiAction(name, args, res, 'failed', inputMode);
          return res;
        }
        const completed = svc.completeTask(target.id);
        logAiAction(name, args, { id: completed.id, title: completed.title, completed_at: completed.completed_at }, 'executed', inputMode);
        return { ok: true, task: completed };
      }

      case 'deleteTask': {
        const target = args.task_id ? svc.getTaskById(args.task_id) : svc.findTaskByQuery(args.title_query);
        if (!target) {
          const res = { ok: false, error: 'Matching task not found.' };
          logAiAction(name, args, res, 'failed', inputMode);
          return res;
        }
        const confirmation = {
          type: 'deleteTask',
          title: 'Confirm Task Deletion',
          summary: `Delete task "${target.title}"${target.due_date ? ` (due ${target.due_date})` : ''}?`,
          payload: { task_id: target.id, title: target.title }
        };
        const actionLogId = logAiAction(name, args, confirmation, 'pending_confirmation', inputMode);
        return {
          ok: true,
          requiresConfirmation: true,
          actionLogId,
          confirmation
        };
      }

      case 'getTasks': {
        const tasks = svc.listTasks(args);
        logAiAction(name, args, { count: tasks.length }, 'executed', inputMode);
        return { ok: true, count: tasks.length, tasks };
      }

      case 'bulkRescheduleTasks': {
        svc.syncOverdueStatuses();
        const allUnfinished = db.prepare("SELECT * FROM tasks WHERE status IN ('pending','in_progress','overdue')").all();
        const affected = args.from_date
          ? allUnfinished.filter(t => !t.due_date || t.due_date <= args.from_date)
          : allUnfinished;
        if (!affected.length) {
          const res = { ok: false, error: 'There are no unfinished tasks to reschedule.' };
          logAiAction(name, args, res, 'executed', inputMode);
          return res;
        }
        const confirmation = {
          type: 'bulkRescheduleTasks',
          title: 'Confirm Bulk Task Reschedule',
          summary: `Move ${affected.length} unfinished task(s) to ${args.new_date}${args.new_time ? ' at ' + args.new_time : ''}:`,
          items: affected.map(t => ({ id: t.id, title: t.title, current_due: t.due_date || 'No date' })),
          payload: { task_ids: affected.map(t => t.id), new_date: args.new_date, new_time: args.new_time || '' }
        };
        const actionLogId = logAiAction(name, args, confirmation, 'pending_confirmation', inputMode);
        return {
          ok: true,
          requiresConfirmation: true,
          actionLogId,
          confirmation
        };
      }

      case 'createReminder': {
        const reminder = svc.createReminder(args);
        logAiAction(name, args, { id: reminder.id, title: reminder.title, date: reminder.date, time: reminder.time }, 'executed', inputMode);
        return { ok: true, reminder };
      }

      case 'updateReminder': {
        let target = args.reminder_id ? svc.getReminderById(args.reminder_id) : null;
        if (!target && args.title_query) {
          target = db.prepare('SELECT * FROM reminders WHERE LOWER(title) LIKE ? ORDER BY created_at DESC LIMIT 1')
            .get(`%${String(args.title_query).toLowerCase()}%`);
        }
        if (!target) {
          const res = { ok: false, error: 'Matching reminder not found.' };
          logAiAction(name, args, res, 'failed', inputMode);
          return res;
        }
        const updated = svc.updateReminder(target.id, args);
        logAiAction(name, args, { id: updated.id, title: updated.title }, 'executed', inputMode);
        return { ok: true, reminder: updated };
      }

      case 'snoozeReminder': {
        let target = args.reminder_id ? svc.getReminderById(args.reminder_id) : null;
        if (!target && args.title_query) {
          target = db.prepare("SELECT * FROM reminders WHERE LOWER(title) LIKE ? AND status != 'completed' ORDER BY remind_at ASC LIMIT 1")
            .get(`%${String(args.title_query).toLowerCase()}%`);
        }
        if (!target) {
          target = db.prepare("SELECT * FROM reminders WHERE status IN ('overdue','upcoming','snoozed') ORDER BY remind_at ASC LIMIT 1").get();
        }
        if (!target) {
          const res = { ok: false, error: 'No active reminder found to snooze.' };
          logAiAction(name, args, res, 'failed', inputMode);
          return res;
        }
        const snoozed = svc.snoozeReminder(target.id, { minutes: args.minutes || 15 });
        logAiAction(name, args, { id: snoozed.id, title: snoozed.title, date: snoozed.date, time: snoozed.time }, 'executed', inputMode);
        return { ok: true, reminder: snoozed };
      }

      case 'createNote': {
        const note = svc.createNote({
          ...args,
          source: inputMode === 'voice' ? 'voice' : 'ai'
        });
        logAiAction(name, args, { id: note.id, title: note.title }, 'executed', inputMode);
        return { ok: true, note };
      }

      case 'searchNotes': {
        const notes = svc.listNotes(args);
        logAiAction(name, args, { count: notes.length }, 'executed', inputMode);
        return { ok: true, count: notes.length, notes: notes.slice(0, 15) };
      }

      case 'createScheduleEvent': {
        const event = svc.createScheduleEvent(args);
        logAiAction(name, args, { id: event.id, title: event.title, start_date: event.start_date, start_time: event.start_time }, 'executed', inputMode);
        return { ok: true, event };
      }

      case 'updateScheduleEvent': {
        let target = args.event_id ? svc.getScheduleEventById(args.event_id) : null;
        if (!target && args.title_query) {
          target = db.prepare("SELECT * FROM schedule_events WHERE LOWER(title) LIKE ? AND status != 'cancelled' ORDER BY start_date DESC LIMIT 1")
            .get(`%${String(args.title_query).toLowerCase()}%`);
        }
        if (!target) {
          const res = { ok: false, error: 'Matching schedule event not found.' };
          logAiAction(name, args, res, 'failed', inputMode);
          return res;
        }
        const updated = svc.updateScheduleEvent(target.id, args);
        logAiAction(name, args, { id: updated.id, title: updated.title, start_date: updated.start_date, start_time: updated.start_time }, 'executed', inputMode);
        return { ok: true, event: updated };
      }

      case 'getSchedule': {
        const events = svc.listScheduleEvents(args);
        const taskDate = args.date || args.from || todayStr;
        const tasks = svc.listTasks({ due_date: args.date || undefined });
        logAiAction(name, args, { eventsCount: events.length }, 'executed', inputMode);
        return {
          ok: true,
          date: taskDate,
          events,
          scheduledTasks: args.date ? tasks : tasks.filter(t => (!args.from || t.due_date >= args.from) && (!args.to || t.due_date <= args.to))
        };
      }

      case 'proposeSchedule': {
        const events = Array.isArray(args.events) ? args.events : [];
        if (!events.length) {
          return { ok: false, error: 'No events were provided in the proposed schedule.' };
        }
        const confirmation = {
          type: 'proposeSchedule',
          title: `Confirm Schedule for ${args.date}`,
          summary: `Save ${events.length} scheduled item(s) for ${args.date}:`,
          items: events.map(e => ({ title: e.title, time: `${e.start_time}${e.end_time ? '–' + e.end_time : ''}`, type: e.event_type || 'task' })),
          payload: { date: args.date, events }
        };
        const actionLogId = logAiAction(name, args, confirmation, 'pending_confirmation', inputMode);
        return {
          ok: true,
          requiresConfirmation: true,
          actionLogId,
          confirmation
        };
      }

      case 'getDiary': {
        const entries = svc.listDiaryEntries(args);
        logAiAction(name, args, { count: entries.length }, 'executed', inputMode);
        return { ok: true, count: entries.length, entries };
      }

      case 'generateDailySummary': {
        const d = args.date || todayStr;
        const entries = svc.listDiaryEntries({ date: d });
        const tasks = svc.listTasks({ due_date: d });
        logAiAction(name, args, { date: d, entriesCount: entries.length }, 'executed', inputMode);
        return { ok: true, date: d, entries, tasks };
      }

      case 'generateWeeklySummary': {
        const end = args.end_date || todayStr;
        const start = addDaysToDateStr(end, -6);
        const entries = svc.listDiaryEntries({ from: start, to: end, limit: 300 });
        const stats = svc.getProductivityStats().summary;
        logAiAction(name, args, { from: start, to: end, entriesCount: entries.length }, 'executed', inputMode);
        return { ok: true, from: start, to: end, entries, stats };
      }

      default:
        return { ok: false, error: `Unknown function: ${name}` };
    }
  } catch (err) {
    logAiAction(name, args, { error: err.message }, 'failed', inputMode);
    return { ok: false, error: err.message };
  }
}

/* ===================== CONFIRMATION EXECUTION ===================== */
function confirmPendingAction(actionLogId, approved) {
  const row = db.prepare('SELECT * FROM ai_action_logs WHERE id = ?').get(actionLogId);
  if (!row) throw new Error('Action confirmation record not found.');
  if (row.status !== 'pending_confirmation') {
    throw new Error(`This action was already ${row.status}.`);
  }

  const conf = JSON.parse(row.result_json || '{}');
  if (!approved) {
    db.prepare("UPDATE ai_action_logs SET status = 'rejected' WHERE id = ?").run(actionLogId);
    const msg = `Cancelled: ${conf.title || row.function_name}. No changes were made.`;
    saveAiMessage('assistant', msg, 'auto', 'text', [], null);
    return { ok: true, status: 'rejected', message: msg };
  }

  let outcomeText = '';
  let resultData = {};

  if (conf.type === 'deleteTask') {
    const deleted = svc.deleteTask(conf.payload.task_id);
    outcomeText = `Deleted task "${deleted.title}".`;
    resultData = { deletedId: deleted.id };
  } else if (conf.type === 'bulkRescheduleTasks') {
    const updated = svc.bulkRescheduleTasks(conf.payload.task_ids, conf.payload.new_date, conf.payload.new_time);
    outcomeText = `Rescheduled ${updated.length} task(s) to ${conf.payload.new_date}${conf.payload.new_time ? ' at ' + conf.payload.new_time : ''}.`;
    resultData = { count: updated.length };
  } else if (conf.type === 'proposeSchedule') {
    const created = [];
    for (const ev of conf.payload.events || []) {
      created.push(svc.createScheduleEvent({
        title: ev.title,
        description: ev.description || '',
        event_type: ev.event_type || 'task',
        start_date: conf.payload.date,
        start_time: ev.start_time,
        end_time: ev.end_time || ''
      }));
    }
    outcomeText = `Saved ${created.length} scheduled item(s) for ${conf.payload.date}.`;
    resultData = { count: created.length, events: created };
  } else {
    throw new Error('Unsupported confirmation action type.');
  }

  db.prepare("UPDATE ai_action_logs SET status = 'confirmed', result_json = ? WHERE id = ?")
    .run(JSON.stringify(resultData), actionLogId);

  logDiary({
    description: `AI confirmed action: ${outcomeText}`,
    category: 'ai',
    action_type: 'ai_action',
    related_entity_type: 'ai_action',
    related_entity_id: actionLogId
  });

  saveAiMessage('assistant', outcomeText, 'auto', 'text', [{ name: conf.type, confirmed: true }], null);

  return { ok: true, status: 'confirmed', message: outcomeText, result: resultData };
}

/* ===================== CHAT ORCHESTRATION ===================== */
function saveAiMessage(role, content, language = 'auto', inputMode = 'text', toolCalls = [], pendingConfirmation = null, sessionId = 'default') {
  const id = uid('msg');
  const nowIso = new Date().toISOString();
  db.prepare(`
    INSERT INTO ai_messages (id, session_id, role, content, language, input_mode, tool_calls_json, pending_confirmation_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    sessionId,
    role,
    String(content || ''),
    language || 'auto',
    inputMode || 'text',
    JSON.stringify(toolCalls || []),
    pendingConfirmation ? JSON.stringify(pendingConfirmation) : '',
    nowIso
  );
  return db.prepare('SELECT * FROM ai_messages WHERE id = ?').get(id);
}

function getChatHistory(sessionId = 'default', limit = 60) {
  const rows = db.prepare('SELECT * FROM ai_messages WHERE session_id = ? ORDER BY created_at ASC LIMIT ?').all(sessionId, limit);
  return rows.map(r => ({
    ...r,
    tool_calls: safeJson(r.tool_calls_json, []),
    pending_confirmation: r.pending_confirmation_json ? safeJson(r.pending_confirmation_json, null) : null
  }));
}

function getAiActionLogs(limit = 60) {
  return db.prepare('SELECT * FROM ai_action_logs ORDER BY created_at DESC LIMIT ?').all(limit).map(r => ({
    ...r,
    args: safeJson(r.args_json, {}),
    result: safeJson(r.result_json, {})
  }));
}

function buildSystemInstruction() {
  const tz = getTimezone();
  const now = new Date();
  const fmt = formatInTimezone(now, tz);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(now);
  const tomorrow = addDaysToDateStr(fmt.date, 1);
  const userName = getSetting('user_name', 'User');
  const langPref = getSetting('language', 'auto');

  return `You are the Personal AI CRM Assistant for ${userName}.
Current local date & time: ${weekday}, ${fmt.date} at ${fmt.time} (Timezone: ${tz}).
Tomorrow's date is: ${tomorrow}.

CORE RESPONSIBILITIES:
1. You manage the user's real CRM database (tasks, reminders, notes, schedule events, and automatic daily diary) using the provided function tools.
2. NEVER fabricate tasks, reminders, notes, schedules, or diary entries. Always query the database with tools before answering questions about the user's data.
3. Convert relative dates and times accurately using the current local date (${fmt.date}), time (${fmt.time}), and timezone (${tz}).
   - Examples: "tomorrow at 9 AM" / "kal subah 9 baje" -> date: "${tomorrow}", time: "09:00".
   - "6 PM" / "shaam 6 baje" -> time: "18:00".
4. MULTILINGUAL SUPPORT:
   - Fluently understand English, Urdu (اردو), and Roman Urdu (e.g. "Kal subah 9 baje mujhe project yaad dilana", "Aj ke tamam pending tasks dikhao", "Meeting complete kar do", "Kal ka schedule bana do").
   - Respond in the same language the user used (or ${langPref === 'auto' ? 'match the user language' : langPref}).
5. CONFIRMATION SAFETY:
   - For destructive actions (deleteTask), bulk changes (bulkRescheduleTasks), or creating a multi-item schedule (proposeSchedule), call the tool which returns a pending confirmation. Clearly summarize the proposed changes and ask the user to click Confirm or Cancel.
6. Keep responses concise, helpful, clear, and suitable for both reading and voice read-aloud (avoid excessive markdown symbols when replying to voice commands).`;
}

async function handleChat({ message, sessionId = 'default', inputMode = 'text' }) {
  const cleanMsg = String(message || '').trim();
  if (!cleanMsg) throw new Error('Message cannot be empty.');

  const userRecord = saveAiMessage('user', cleanMsg, 'auto', inputMode, [], null, sessionId);

  const ai = getClient();
  const model = getModelName();

  // Build recent conversation contents
  const historyRows = db.prepare('SELECT role, content FROM ai_messages WHERE session_id = ? ORDER BY created_at DESC LIMIT 14').all(sessionId).reverse();
  const contents = historyRows.map(r => ({
    role: r.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: r.content }]
  }));

  const executedTools = [];
  let pendingConfirmation = null;
  let finalText = '';

  for (let turn = 0; turn < 6; turn++) {
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: buildSystemInstruction(),
        tools: CRM_TOOLS,
        temperature: 0.3
      }
    });

    const fcalls = response.functionCalls;
    if (fcalls && fcalls.length > 0) {
      // Append model's function call turn
      const modelParts = response.candidates?.[0]?.content?.parts || fcalls.map(fc => ({ functionCall: fc }));
      contents.push({ role: 'model', parts: modelParts });

      const responseParts = [];
      for (const fc of fcalls) {
        const result = executeToolCall(fc.name, fc.args || {}, inputMode);
        executedTools.push({ name: fc.name, args: fc.args || {}, ok: result.ok, requiresConfirmation: Boolean(result.requiresConfirmation) });
        if (result.requiresConfirmation) {
          pendingConfirmation = {
            actionLogId: result.actionLogId,
            ...result.confirmation
          };
        }
        responseParts.push({
          functionResponse: {
            name: fc.name,
            response: { result }
          }
        });
      }
      contents.push({ role: 'user', parts: responseParts });
      continue;
    }

    finalText = (response.text || '').trim();
    break;
  }

  if (!finalText) {
    finalText = executedTools.length
      ? 'Done. I have processed your request in the CRM.'
      : 'I could not generate a response right now. Please try again.';
  }

  const assistantRecord = saveAiMessage(
    'assistant',
    finalText,
    'auto',
    inputMode,
    executedTools,
    pendingConfirmation,
    sessionId
  );

  return {
    userMessage: userRecord,
    assistantMessage: {
      ...assistantRecord,
      tool_calls: executedTools,
      pending_confirmation: pendingConfirmation
    },
    executedTools,
    pendingConfirmation
  };
}

/* ===================== CONNECTION TEST ===================== */
async function testGeminiConnection() {
  const start = Date.now();
  const ai = getClient();
  const model = getModelName();
  const response = await ai.models.generateContent({
    model,
    contents: 'Reply with OK in two words or less.'
  });
  return {
    ok: true,
    model,
    latencyMs: Date.now() - start,
    reply: (response.text || 'OK').trim()
  };
}

/* ===================== AI SUMMARIES & PRODUCTIVITY REPORTS ===================== */
async function generateDiaryAiSummary(period = 'daily', targetDate = null) {
  const tz = getTimezone();
  const todayStr = targetDate || formatInTimezone(new Date(), tz).date;
  const start = period === 'weekly' ? addDaysToDateStr(todayStr, -6) : todayStr;
  const end = todayStr;

  const entries = svc.listDiaryEntries({ from: start, to: end, limit: 300 });
  if (!entries.length) {
    return {
      period,
      period_start: start,
      period_end: end,
      summary: `No recorded activities were found for ${period === 'weekly' ? `${start} to ${end}` : start}.`,
      highlights: [],
      aiPowered: false
    };
  }

  const apiKey = getApiKey();
  let resultObj;

  if (apiKey) {
    const ai = getClient();
    const model = getModelName();
    const prompt = `Summarize ONLY these real CRM diary entries from ${start} to ${end}. NEVER invent or fabricate any activity not listed here.
Return clean JSON with keys: "summary" (2-4 sentences), "highlights" (array of 3-5 bullet strings), "categories_breakdown" (short sentence).
Entries:
${entries.map(e => `- [${e.entry_date} ${e.entry_time}] (${e.category}/${e.source}) ${e.description}`).join('\n')}`;

    const resp = await ai.models.generateContent({
      model,
      contents: prompt,
      config: { responseMimeType: 'application/json', temperature: 0.2 }
    });
    const parsed = safeJson(resp.text, null);
    resultObj = {
      period,
      period_start: start,
      period_end: end,
      summary: parsed?.summary || resp.text || 'Summary generated.',
      highlights: Array.isArray(parsed?.highlights) ? parsed.highlights : [],
      categories_breakdown: parsed?.categories_breakdown || '',
      entryCount: entries.length,
      aiPowered: true
    };
  } else {
    const byCat = {};
    for (const e of entries) byCat[e.category] = (byCat[e.category] || 0) + 1;
    resultObj = {
      period,
      period_start: start,
      period_end: end,
      summary: `Recorded ${entries.length} real activity entries between ${start} and ${end}. Configure your Gemini API key in Settings for natural-language AI summaries.`,
      highlights: entries.slice(0, 5).map(e => `${e.entry_date} ${e.entry_time}: ${e.description}`),
      categories_breakdown: Object.entries(byCat).map(([k, v]) => `${k}: ${v}`).join(', '),
      entryCount: entries.length,
      aiPowered: false
    };
  }

  db.prepare(`
    INSERT INTO ai_reports (id, report_type, period_start, period_end, content_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(uid('rep'), period === 'weekly' ? 'weekly_diary' : 'daily_diary', start, end, JSON.stringify(resultObj), new Date().toISOString());

  return resultObj;
}

async function generateProductivityAiReport(period = 'daily') {
  const stats = svc.getProductivityStats();
  const start = period === 'weekly' ? addDaysToDateStr(stats.today, -6) : stats.today;
  const end = stats.today;
  const diary = svc.listDiaryEntries({ from: start, to: end, limit: 200 });

  const apiKey = getApiKey();
  let report;

  if (apiKey) {
    const ai = getClient();
    const model = getModelName();
    const prompt = `Analyze this user's REAL CRM productivity data for the ${period} period (${start} to ${end}). Do not fabricate tasks or stats.
Return JSON with keys:
- "executive_summary" (string, 2-3 sentences)
- "performance_score" (number 0-100 based on real completion rate)
- "suggested_priorities" (array of up to 5 actionable strings referencing actual unfinished tasks if any)
- "tomorrow_recommendations" (array of 3-4 practical strings)
- "unfinished_task_advice" (array of strings for overdue/pending items)

Real Database Stats:
${JSON.stringify({ summary: stats.summary, byCategory: stats.byCategory, byPriority: stats.byPriority, unfinishedTasks: stats.unfinishedTasks.map(t => ({ title: t.title, status: t.status, priority: t.priority, due_date: t.due_date })), recentDiaryCount: diary.length })}`;

    const resp = await ai.models.generateContent({
      model,
      contents: prompt,
      config: { responseMimeType: 'application/json', temperature: 0.3 }
    });
    const parsed = safeJson(resp.text, {});
    report = {
      period,
      period_start: start,
      period_end: end,
      executive_summary: parsed.executive_summary || 'Productivity report generated from real database records.',
      performance_score: typeof parsed.performance_score === 'number' ? parsed.performance_score : stats.summary.overallCompletionRate,
      suggested_priorities: Array.isArray(parsed.suggested_priorities) ? parsed.suggested_priorities : [],
      tomorrow_recommendations: Array.isArray(parsed.tomorrow_recommendations) ? parsed.tomorrow_recommendations : [],
      unfinished_task_advice: Array.isArray(parsed.unfinished_task_advice) ? parsed.unfinished_task_advice : [],
      aiPowered: true
    };
  } else {
    report = {
      period,
      period_start: start,
      period_end: end,
      executive_summary: `Based on real records: ${stats.summary.completedTasks} completed, ${stats.summary.pendingTasks} pending, and ${stats.summary.overdueTasks} overdue tasks (${stats.summary.overallCompletionRate}% completion rate). Add your Gemini API key in Settings for personalized AI coaching.`,
      performance_score: stats.summary.overallCompletionRate,
      suggested_priorities: stats.unfinishedTasks.filter(t => t.priority === 'high' || t.status === 'overdue').slice(0, 5).map(t => `${t.title} (${t.status}, ${t.priority} priority)`),
      tomorrow_recommendations: [
        stats.summary.overdueTasks > 0 ? `Clear or reschedule ${stats.summary.overdueTasks} overdue task(s) first thing tomorrow.` : 'Keep your schedule clear by reviewing upcoming tasks tonight.',
        'Set reminders for high-priority tasks so nothing slips through.'
      ],
      unfinished_task_advice: stats.unfinishedTasks.slice(0, 5).map(t => `"${t.title}" — ${t.due_date ? 'due ' + t.due_date : 'no due date set'}`),
      aiPowered: false
    };
  }

  const id = uid('rep');
  db.prepare(`
    INSERT INTO ai_reports (id, report_type, period_start, period_end, content_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, period === 'weekly' ? 'weekly_productivity' : 'daily_productivity', start, end, JSON.stringify(report), new Date().toISOString());

  return { id, ...report };
}

function safeJson(str, fallback) {
  try { return JSON.parse(str); } catch { return fallback; }
}

module.exports = {
  testGeminiConnection,
  handleChat,
  confirmPendingAction,
  getChatHistory,
  getAiActionLogs,
  generateDiaryAiSummary,
  generateProductivityAiReport
};
