'use strict';

const { db } = require('./db');
const { syncOverdueStatuses } = require('./services');

const sseClients = new Set();

function addSseClient(res) {
  sseClients.add(res);
  res.on('close', () => sseClients.delete(res));
}

function broadcastEvent(eventName, payload) {
  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch {
      sseClients.delete(res);
    }
  }
}

/**
 * Server-side reminder scheduler loop.
 * Runs every 15 seconds to:
 * 1. Sync overdue task & reminder statuses based on UTC timestamps.
 * 2. Find due reminders not yet notified and push real-time SSE notifications.
 */
function checkDueReminders() {
  try {
    syncOverdueStatuses();
    const nowIso = new Date().toISOString();

    const due = db.prepare(`
      SELECT * FROM reminders
      WHERE status IN ('upcoming', 'snoozed', 'overdue')
        AND (
          (status = 'snoozed' AND snoozed_until != '' AND snoozed_until <= ?)
          OR (status IN ('upcoming', 'overdue') AND remind_at <= ?)
        )
        AND (last_notified_at = '' OR last_notified_at < ?)
    `).all(nowIso, nowIso, new Date(Date.now() - 5 * 60000).toISOString());

    for (const rem of due) {
      db.prepare('UPDATE reminders SET last_notified_at = ?, updated_at = ? WHERE id = ?')
        .run(nowIso, nowIso, rem.id);

      broadcastEvent('reminder_due', {
        id: rem.id,
        title: rem.title,
        description: rem.description,
        date: rem.date,
        time: rem.time,
        recurrence: rem.recurrence,
        sound_enabled: Boolean(rem.sound_enabled),
        related_task_id: rem.related_task_id
      });
    }
  } catch (err) {
    console.error('[scheduler] checkDueReminders error:', err.message);
  }
}

let intervalHandle = null;

function startScheduler() {
  if (intervalHandle) return;
  checkDueReminders();
  intervalHandle = setInterval(checkDueReminders, 15000);
}

function stopScheduler() {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}

module.exports = {
  addSseClient,
  broadcastEvent,
  checkDueReminders,
  startScheduler,
  stopScheduler
};
