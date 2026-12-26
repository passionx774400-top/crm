'use strict';

const svc = require('./services');

const sseClients = new Set();

function addSseClient(res) {
  sseClients.add(res);
  res.on('close', () => sseClients.delete(res));
}

function broadcastEvent(eventName, payload) {
  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try { res.write(data); } catch { sseClients.delete(res); }
  }
}

async function checkDueReminders() {
  try {
    const due = await svc.getDueRemindersToNotify();
    for (const rem of due) {
      broadcastEvent('reminder_due', rem);
    }
  } catch (err) {
    console.error('[scheduler] checkDueReminders error:', err.message);
  }
}

let intervalHandle = null;
function startScheduler() {
  if (intervalHandle || process.env.VERCEL) return;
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
