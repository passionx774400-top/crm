// Gemini AI backend endpoint (/api/ai) — keeps GEMINI_API_KEY strictly on the server.
// Supports:
//   action: "status"    -> { configured, model }
//   action: "test"      -> verifies Gemini API connectivity
//   action: "chat"      -> multi-turn natural-language assistant with structured function calling
//   action: "summarize" -> AI summary of real learning / activity records
const { GoogleGenAI } = require('@google/genai');
const { env, auth, send, readBody, keyHeaders } = require('./_supa');

const DEFAULT_MODEL = (process.env.GEMINI_MODEL || '').trim() || 'gemini-2.5-flash';

function getKey() {
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
}

// Verify admin when Supabase cloud mode is active.
async function verifyAdmin(req) {
  const e = env();
  if (!e.ok) return { mode: 'demo' };
  const h = String(req.headers.authorization || '');
  const m = h.match(/^Bearer\s+(.+)$/i);
  if (!m) throw Object.assign(new Error('Please sign in first.'), { status: 401 });
  const token = m[1];
  const u = await auth('GET', '/user', null, token);
  if (!u.ok || !u.data || !u.data.id) throw Object.assign(new Error('Session expired. Please sign in again.'), { status: 401 });
  const r = await fetch(`${e.url}/rest/v1/profiles?id=eq.${encodeURIComponent(u.data.id)}&select=role,name`, {
    headers: keyHeaders(e.anon, token),
  });
  const rows = r.ok ? await r.json() : [];
  if (!rows[0] || rows[0].role !== 'admin') throw Object.assign(new Error('Admin access required.'), { status: 403 });
  return { mode: 'cloud', user: u.data, profile: rows[0] };
}

// ---- Structured Function Declarations for Gemini ----
const S = (description, extra = {}) => ({ type: 'STRING', description, ...extra });
const N = (description) => ({ type: 'INTEGER', description });
const B = (description) => ({ type: 'BOOLEAN', description });
const OBJ = (properties, required = []) => ({ type: 'OBJECT', properties, required });

const DECLARATIONS = [
  {
    name: 'get_tasks',
    description: 'List or search saved tasks and reminders. Use before updating/completing/deleting a task by name.',
    parameters: OBJ({
      status: S('Filter by status', { enum: ['all', 'open', 'in_progress', 'done', 'overdue', 'cancelled'] }),
      priority: S('Filter by priority', { enum: ['high', 'normal', 'low'] }),
      search: S('Keywords to match in title or details'),
      due_date: S('Filter by YYYY-MM-DD due date'),
    }),
  },
  {
    name: 'create_task',
    description: 'Create a new task in the CRM. Checks for duplicates automatically.',
    parameters: OBJ({
      title: S('Short task title'),
      details: S('Optional description or notes'),
      due_date: S('YYYY-MM-DD due date'),
      remind_at: S('Optional reminder ISO timestamp or YYYY-MM-DDTHH:MM in local time'),
      priority: S('Priority (default normal)', { enum: ['high', 'normal', 'low'] }),
      category: S('Category like Work, Personal, Client, Follow-up, General'),
      client_name: S('Optional client name to link this task to'),
      recurrence: S('Optional repeat schedule', { enum: ['none', 'daily', 'weekly', 'monthly'] }),
    }, ['title']),
  },
  {
    name: 'create_reminder',
    description: 'Set a reminder or follow-up reminder for a specific date and time.',
    parameters: OBJ({
      title: S('What to remind about'),
      date: S('Local date YYYY-MM-DD (resolve today/tomorrow/kal/etc. from the date reference)'),
      time: S('Local 24h time HH:MM (e.g. 10:00 for 10 AM, 18:00 for 6 PM)'),
      details: S('Optional details'),
      priority: S('Priority (default normal)', { enum: ['high', 'normal', 'low'] }),
      recurrence: S('Repeat option (default none)', { enum: ['none', 'daily', 'weekly', 'monthly'] }),
      client_name: S('Optional client name'),
    }, ['title', 'date', 'time']),
  },
  {
    name: 'update_task',
    description: 'Update an existing task or reminder (title, details, due_date, remind_at, priority, status, recurrence).',
    parameters: OBJ({
      task_id: S('Task ID if known'),
      title_query: S('Task title keywords if ID is unknown'),
      title: S('New title'),
      details: S('New details'),
      due_date: S('New due date YYYY-MM-DD'),
      remind_at: S('New reminder YYYY-MM-DDTHH:MM'),
      priority: S('New priority', { enum: ['high', 'normal', 'low'] }),
      status: S('New status', { enum: ['open', 'in_progress', 'done', 'cancelled'] }),
      recurrence: S('Repeat', { enum: ['none', 'daily', 'weekly', 'monthly'] }),
    }),
  },
  {
    name: 'complete_task',
    description: 'Mark a task or reminder as completed.',
    parameters: OBJ({
      task_id: S('Task ID if known'),
      title_query: S('Keywords from the task title'),
    }),
  },
  {
    name: 'snooze_reminder',
    description: 'Snooze an active reminder by a number of minutes.',
    parameters: OBJ({
      task_id: S('Task/reminder ID if known'),
      title_query: S('Keywords from the reminder title'),
      minutes: N('Number of minutes to snooze (e.g. 15, 30, 60)'),
    }, ['minutes']),
  },
  {
    name: 'delete_task',
    description: 'Delete a task or reminder. Creates a confirmation prompt for the user before deleting.',
    parameters: OBJ({
      task_id: S('Task ID if known'),
      title_query: S('Keywords from the task title'),
    }),
  },
  {
    name: 'save_learning',
    description: 'Save a daily learning entry (e.g. "Today I learned about marketing").',
    parameters: OBJ({
      title: S('Short topic/title of what was learned'),
      content: S('Detailed notes of what was learned'),
      date: S('YYYY-MM-DD (defaults to today)'),
      tags: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Topic tags' },
    }, ['title']),
  },
  {
    name: 'search_learning',
    description: 'Search or list daily learning entries by keyword or date range.',
    parameters: OBJ({
      query: S('Keywords to search'),
      from_date: S('Start date YYYY-MM-DD'),
      to_date: S('End date YYYY-MM-DD'),
    }),
  },
  {
    name: 'create_note',
    description: 'Save a general or client note.',
    parameters: OBJ({
      title: S('Note title'),
      content: S('Note body'),
      category: S('Category (General, Work, Ideas, Meetings, Learning)'),
      pinned: B('Pin this note'),
    }, ['title']),
  },
  {
    name: 'search_notes',
    description: 'Search saved notes.',
    parameters: OBJ({
      query: S('Keywords to search'),
    }),
  },
  {
    name: 'find_clients',
    description: 'Find CRM clients and their platforms/contact details.',
    parameters: OBJ({
      query: S('Client name, company, or contact keywords (omit to list all)'),
    }),
  },
  {
    name: 'create_client',
    description: 'Create a new customer/client in the CRM.',
    parameters: OBJ({
      name: S('Client or brand name'),
      company: S('Company name'),
      contact: S('Email, phone, or handle'),
      notes: S('Optional notes'),
      platforms: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Platforms: facebook, instagram, tiktok, youtube, linkedin, x, other' },
    }, ['name']),
  },
  {
    name: 'get_activities',
    description: 'Get recorded social media daily activities from the CRM.',
    parameters: OBJ({
      client_name: S('Filter by client name'),
      from_date: S('Start date YYYY-MM-DD'),
      to_date: S('End date YYYY-MM-DD'),
    }),
  },
];

// ---- Helpers for date/time and matching against the CRM snapshot ----
function pad(n) { return String(n).padStart(2, '0'); }
function localNowParts(tz) {
  const d = new Date();
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz || 'Asia/Karachi',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', weekday: 'long', hour12: false,
    });
    const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
    const today = `${parts.year}-${parts.month}-${parts.day}`;
    const time = `${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}`;
    return { today, time, weekday: parts.weekday };
  } catch (_) {
    return { today: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16), weekday: '' };
  }
}

function nextDaysTable(today) {
  const [y, m, d] = today.split('-').map(Number);
  const base = new Date(Date.UTC(y, m - 1, d));
  const out = [];
  for (let i = 0; i < 8; i++) {
    const dt = new Date(base.getTime() + i * 86400000);
    const iso = dt.toISOString().slice(0, 10);
    const wd = dt.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
    out.push(`${i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : wd}: ${iso} (${wd})`);
  }
  return out.join(' | ');
}

function norm(s) { return String(s || '').trim().toLowerCase(); }

function findTaskInSnap(snap, id, query) {
  const list = snap.tasks || [];
  if (id) {
    const exact = list.find((t) => t.id === id);
    if (exact) return { match: exact };
  }
  if (!query) return { error: 'Please specify which task or reminder.' };
  const q = norm(query);
  const words = q.split(/\s+/).filter((w) => w.length > 1);
  let matches = list.filter((t) => norm(t.title) === q);
  if (!matches.length) matches = list.filter((t) => norm(t.title).includes(q) || norm(t.details).includes(q));
  if (!matches.length && words.length) {
    matches = list.filter((t) => words.every((w) => norm(t.title + ' ' + t.details).includes(w)));
  }
  if (!matches.length) return { error: `No matching task found for "${query}".` };
  if (matches.length > 1) {
    const open = matches.filter((t) => t.status !== 'done' && t.status !== 'cancelled');
    if (open.length === 1) return { match: open[0] };
    return { ambiguous: matches.slice(0, 5).map((t) => ({ id: t.id, title: t.title, status: t.status, dueDate: t.dueDate })) };
  }
  return { match: matches[0] };
}

function findClientInSnap(snap, nameOrId) {
  if (!nameOrId) return null;
  const q = norm(nameOrId);
  return (snap.clients || []).find((c) => c.id === nameOrId || norm(c.name) === q || norm(c.name).includes(q)) || null;
}

// Execute a tool call against the provided snapshot + queue clientActions for real persistence.
function runTool(name, args, snap, today, clientActions, pendingConfirmations) {
  args = args || {};
  const tasks = snap.tasks || [];
  const clients = snap.clients || [];
  const learning = snap.learning || [];
  const notes = snap.notes || [];
  const acts = snap.activities || [];

  switch (name) {
    case 'get_tasks': {
      let res = tasks.slice();
      if (args.status && args.status !== 'all') {
        if (args.status === 'overdue') res = res.filter((t) => (t.status === 'open' || t.status === 'in_progress') && t.dueDate && t.dueDate < today);
        else res = res.filter((t) => t.status === args.status);
      }
      if (args.priority) res = res.filter((t) => t.priority === args.priority);
      if (args.due_date) res = res.filter((t) => t.dueDate === args.due_date);
      if (args.search) {
        const q = norm(args.search);
        res = res.filter((t) => norm(t.title + ' ' + t.details + ' ' + t.category).includes(q));
      }
      return { count: res.length, tasks: res.slice(0, 25) };
    }

    case 'create_task': {
      const title = String(args.title || '').trim();
      if (!title) return { error: 'Task title is required.' };
      const dup = tasks.find((t) => t.status !== 'done' && t.status !== 'cancelled' && norm(t.title) === norm(title) && (t.dueDate || '') === (args.due_date || ''));
      if (dup) return { duplicate: true, message: `An open task "${dup.title}" already exists.`, existing: dup };
      const client = findClientInSnap(snap, args.client_name);
      const payload = {
        type: 'create_task',
        data: {
          title,
          details: args.details || '',
          dueDate: args.due_date || null,
          remindAt: args.remind_at || null,
          priority: args.priority || 'normal',
          category: args.category || 'General',
          clientId: client ? client.id : null,
          recurrence: args.recurrence || 'none',
          source: 'ai',
        },
      };
      clientActions.push(payload);
      // Optimistically add to snapshot so follow-up calls in the same turn see it
      tasks.unshift({ id: 'pending-' + clientActions.length, ...payload.data, status: 'open' });
      return { created: true, task: payload.data };
    }

    case 'create_reminder': {
      const title = String(args.title || '').trim();
      if (!title || !args.date || !args.time) return { error: 'Title, date, and time are required for a reminder.' };
      const remindAt = `${args.date}T${args.time}:00`;
      const dup = tasks.find((t) => t.status !== 'done' && t.status !== 'cancelled' && norm(t.title) === norm(title) && String(t.remindAt || '').startsWith(`${args.date}T${args.time}`));
      if (dup) return { duplicate: true, message: `A reminder "${dup.title}" is already set for ${args.date} at ${args.time}.`, existing: dup };
      const client = findClientInSnap(snap, args.client_name);
      const payload = {
        type: 'create_task',
        data: {
          title,
          details: args.details || '',
          dueDate: args.date,
          remindAt,
          priority: args.priority || 'normal',
          category: 'Reminder',
          clientId: client ? client.id : null,
          recurrence: args.recurrence || 'none',
          source: 'ai',
        },
      };
      clientActions.push(payload);
      tasks.unshift({ id: 'pending-' + clientActions.length, ...payload.data, status: 'open' });
      return { created: true, reminder: payload.data };
    }

    case 'update_task': {
      const found = findTaskInSnap(snap, args.task_id, args.title_query);
      if (found.error) return { error: found.error };
      if (found.ambiguous) return { ambiguous: true, candidates: found.ambiguous };
      const patch = {};
      if (args.title) patch.title = args.title;
      if (args.details !== undefined) patch.details = args.details;
      if (args.due_date) patch.dueDate = args.due_date;
      if (args.remind_at) patch.remindAt = args.remind_at;
      if (args.priority) patch.priority = args.priority;
      if (args.status) patch.status = args.status;
      if (args.recurrence) patch.recurrence = args.recurrence;
      clientActions.push({ type: 'update_task', id: found.match.id, data: patch });
      Object.assign(found.match, patch);
      return { updated: true, task: found.match };
    }

    case 'complete_task': {
      const found = findTaskInSnap(snap, args.task_id, args.title_query);
      if (found.error) return { error: found.error };
      if (found.ambiguous) return { ambiguous: true, candidates: found.ambiguous };
      if (found.match.status === 'done') return { alreadyDone: true, task: found.match };
      clientActions.push({ type: 'complete_task', id: found.match.id });
      found.match.status = 'done';
      return { completed: true, task: found.match };
    }

    case 'snooze_reminder': {
      const found = findTaskInSnap(snap, args.task_id, args.title_query);
      if (found.error) return { error: found.error };
      if (found.ambiguous) return { ambiguous: true, candidates: found.ambiguous };
      const mins = Math.max(1, Math.min(10080, Number(args.minutes) || 15));
      clientActions.push({ type: 'snooze_task', id: found.match.id, minutes: mins });
      return { snoozed: true, task: found.match, minutes: mins };
    }

    case 'delete_task': {
      const found = findTaskInSnap(snap, args.task_id, args.title_query);
      if (found.error) return { error: found.error };
      if (found.ambiguous) return { ambiguous: true, candidates: found.ambiguous };
      pendingConfirmations.push({
        type: 'delete_task',
        id: found.match.id,
        label: `Delete task "${found.match.title}"`,
      });
      return { status: 'AWAITING_USER_CONFIRMATION', message: `Ask the user to confirm deleting "${found.match.title}" using the Confirm button.` };
    }

    case 'save_learning': {
      const title = String(args.title || '').trim();
      if (!title) return { error: 'Learning topic/title is required.' };
      const date = args.date || today;
      const dup = learning.find((l) => l.date === date && norm(l.title) === norm(title));
      if (dup) return { duplicate: true, message: `You already saved "${dup.title}" for ${date}.`, existing: dup };
      const payload = {
        type: 'save_learning',
        data: {
          title,
          content: args.content || title,
          date,
          tags: Array.isArray(args.tags) ? args.tags : [],
          source: 'ai',
        },
      };
      clientActions.push(payload);
      learning.unshift({ id: 'pending-' + clientActions.length, ...payload.data });
      return { saved: true, learning: payload.data };
    }

    case 'search_learning': {
      let res = learning.slice();
      if (args.from_date) res = res.filter((l) => l.date >= args.from_date);
      if (args.to_date) res = res.filter((l) => l.date <= args.to_date);
      if (args.query) {
        const q = norm(args.query);
        res = res.filter((l) => norm(l.title + ' ' + l.content + ' ' + (l.tags || []).join(' ')).includes(q));
      }
      return { count: res.length, entries: res.slice(0, 25) };
    }

    case 'create_note': {
      const title = String(args.title || '').trim();
      if (!title) return { error: 'Note title is required.' };
      const payload = {
        type: 'create_note',
        data: {
          title,
          content: args.content || '',
          category: args.category || 'General',
          pinned: !!args.pinned,
          source: 'ai',
        },
      };
      clientActions.push(payload);
      notes.unshift({ id: 'pending-' + clientActions.length, ...payload.data });
      return { created: true, note: payload.data };
    }

    case 'search_notes': {
      let res = notes.slice();
      if (args.query) {
        const q = norm(args.query);
        res = res.filter((n) => norm(n.title + ' ' + n.content + ' ' + n.category).includes(q));
      }
      return { count: res.length, notes: res.slice(0, 20) };
    }

    case 'find_clients': {
      let res = clients.slice();
      if (args.query) {
        const q = norm(args.query);
        res = res.filter((c) => norm(c.name + ' ' + (c.company || '') + ' ' + (c.contact || '') + ' ' + (c.notes || '')).includes(q));
      }
      return { count: res.length, clients: res.slice(0, 25) };
    }

    case 'create_client': {
      const name = String(args.name || '').trim();
      if (name.length < 2) return { error: 'Client name must be at least 2 characters.' };
      const dup = clients.find((c) => norm(c.name) === norm(name));
      if (dup) return { duplicate: true, message: `Client "${dup.name}" already exists.`, existing: dup };
      const validPlats = ['facebook', 'instagram', 'tiktok', 'youtube', 'linkedin', 'x', 'other'];
      const plats = Array.isArray(args.platforms) ? args.platforms.filter((p) => validPlats.includes(p)) : [];
      const payload = {
        type: 'create_client',
        data: {
          name,
          company: args.company || '',
          contact: args.contact || '',
          notes: args.notes || '',
          platforms: plats.length ? plats : ['instagram'],
        },
      };
      clientActions.push(payload);
      clients.push({ id: 'pending-' + clientActions.length, ...payload.data });
      return { created: true, client: payload.data };
    }

    case 'get_activities': {
      let res = acts.slice();
      if (args.client_name) {
        const c = findClientInSnap(snap, args.client_name);
        if (c) res = res.filter((a) => a.clientId === c.id);
        else return { count: 0, activities: [], message: `No client found matching "${args.client_name}".` };
      }
      if (args.from_date) res = res.filter((a) => a.date >= args.from_date);
      if (args.to_date) res = res.filter((a) => a.date <= args.to_date);
      return { count: res.length, activities: res.slice(0, 30) };
    }

    default:
      return { error: `Unknown function: ${name}` };
  }
}

function buildSystemPrompt(tz, langHint) {
  const { today, time, weekday } = localNowParts(tz);
  return `You are the built-in AI CRM & Productivity Assistant for MA Social CRM.
Current local date/time (${tz || 'Asia/Karachi'}): ${today} ${time} (${weekday}).
Date reference: ${nextDaysTable(today)}.

Capabilities:
- You manage real CRM data via function calling: tasks, reminders (one-time & recurring), daily learning journal, notes, clients, and daily social media activities.
- NEVER invent or fake tasks, clients, learning entries, or activities. Always call the appropriate read function first when answering questions about user data.
- Understand commands in English, Urdu, Hindi, and Roman Urdu (e.g. "kal subah 10 baje yaad dilana", "aaj ke pending tasks dikhao", "aaj maine marketing seekhi"). Reply in the same language the user used (unless language preference is explicitly set: ${langHint || 'auto'}).
- Resolve relative dates/times accurately using the date reference above (e.g. "tomorrow at 10 AM" -> next day 10:00, "shaam 6 baje" -> 18:00).
- If a command is ambiguous or missing a key detail (like which task when multiple match, or no time for a reminder), ask a concise clarifying question.
- For destructive actions (like deleting a task), call delete_task which creates a confirmation prompt; tell the user to click Confirm.
- Keep responses concise, helpful, and natural (especially when spoken aloud).`;
}

function friendlyGeminiError(err) {
  const msg = String((err && err.message) || err || 'AI request failed');
  const status = err && (err.status || err.statusCode);
  if (status === 401 || status === 403 || /API_KEY_INVALID|API key not valid/i.test(msg)) {
    return { status: 400, error: 'Invalid Gemini API key. Check GEMINI_API_KEY in your environment variables.' };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) {
    return { status: 429, error: 'Gemini API rate limit or quota reached. Please wait a moment and try again.' };
  }
  return { status: 500, error: 'Gemini AI error: ' + msg };
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });

  try {
    await verifyAdmin(req);
  } catch (e) {
    return send(res, e.status || 401, { error: e.message });
  }

  const body = await readBody(req);
  const action = body.action || 'chat';
  const apiKey = getKey();
  const model = (body.model && /^[a-zA-Z0-9._-]+$/.test(body.model)) ? body.model : DEFAULT_MODEL;

  if (action === 'status') {
    return send(res, 200, { configured: Boolean(apiKey), model });
  }

  if (!apiKey) {
    return send(res, 400, {
      error: 'Gemini API key is not configured. Add GEMINI_API_KEY to your .env file (local) or Vercel Environment Variables (cloud).',
      configured: false,
    });
  }

  const ai = new GoogleGenAI({ apiKey });

  if (action === 'test') {
    try {
      const r = await ai.models.generateContent({
        model,
        contents: 'Reply with exactly: OK',
      });
      return send(res, 200, { ok: true, model, reply: (r.text || 'OK').trim() });
    } catch (err) {
      const fe = friendlyGeminiError(err);
      return send(res, fe.status, { error: fe.error });
    }
  }

  if (action === 'summarize') {
    try {
      const kind = body.kind || 'learning';
      const period = body.period || 'weekly';
      const records = Array.isArray(body.records) ? body.records.slice(0, 100) : [];
      if (!records.length) {
        return send(res, 200, { summary: 'No records found for this period yet.' });
      }
      const prompt = `Summarize the user's real ${period} ${kind} records below. Be accurate, concise, and highlight key themes and progress. Do NOT invent anything not present in the records.\n\nRecords:\n${JSON.stringify(records)}`;
      const r = await ai.models.generateContent({ model, contents: prompt });
      return send(res, 200, { summary: r.text || 'No summary generated.', model });
    } catch (err) {
      const fe = friendlyGeminiError(err);
      return send(res, fe.status, { error: fe.error });
    }
  }

  if (action === 'chat') {
    const message = String(body.message || '').trim();
    if (!message) return send(res, 400, { error: 'Message cannot be empty.' });

    const tz = body.tz || 'Asia/Karachi';
    const { today } = localNowParts(tz);
    const snap = body.snapshot && typeof body.snapshot === 'object' ? JSON.parse(JSON.stringify(body.snapshot)) : {};
    const history = Array.isArray(body.history) ? body.history.slice(-12) : [];

    const contents = [];
    for (const h of history) {
      if (!h || !h.content) continue;
      contents.push({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(h.content) }] });
    }
    contents.push({ role: 'user', parts: [{ text: message }] });

    const clientActions = [];
    const pendingConfirmations = [];
    const executedTools = [];

    try {
      let response = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction: buildSystemPrompt(tz, body.lang),
          tools: [{ functionDeclarations: DECLARATIONS }],
          temperature: 0.3,
        },
      });

      // Multi-turn function calling loop (up to 5 rounds)
      let rounds = 0;
      while (response.functionCalls && response.functionCalls.length > 0 && rounds < 5) {
        rounds++;
        const modelParts = (response.candidates && response.candidates[0] && response.candidates[0].content && response.candidates[0].content.parts) || [];
        contents.push({ role: 'model', parts: modelParts });

        const fnResponses = [];
        for (const call of response.functionCalls) {
          const result = runTool(call.name, call.args, snap, today, clientActions, pendingConfirmations);
          executedTools.push({ name: call.name, args: call.args || {}, ok: !result.error });
          fnResponses.push({
            functionResponse: {
              name: call.name,
              response: result,
            },
          });
        }
        contents.push({ role: 'user', parts: fnResponses });

        response = await ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction: buildSystemPrompt(tz, body.lang),
            tools: [{ functionDeclarations: DECLARATIONS }],
            temperature: 0.3,
          },
        });
      }

      const reply = (response.text || '').trim() || (clientActions.length ? 'Done! I updated your CRM.' : 'I processed your request.');
      return send(res, 200, {
        reply,
        model,
        clientActions,
        pendingConfirmations,
        executedTools,
      });
    } catch (err) {
      const fe = friendlyGeminiError(err);
      return send(res, fe.status, { error: fe.error });
    }
  }

  return send(res, 400, { error: 'Unknown action.' });
};
