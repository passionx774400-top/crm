'use strict';

window.CRM = window.CRM || {};

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ================= SVG Icons (matching source project) ================= */
const IP = {
  grid: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  tasks: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20h4"/>',
  note: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 13h6M9 17h6"/>',
  cal: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  spark: '<path d="M12 3l2.2 6.2L20 12l-5.8 2.8L12 21l-2.2-6.2L4 12l5.8-2.8z"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  pin: '<path d="M12 17v5M9 4h6l1 7 3 2v2H5v-2l3-2 1-7z"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 19v3M8 22h8"/>',
  send: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/>',
  vol: '<path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  dl: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  ul: '<path d="M12 16V5M7 10l5-5 5 5M5 20h14"/>',
  alert: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  snooze: '<path d="M4 6h7l-7 8h7M14 10h6l-6 8h6"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  out: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>'
};
const I = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IP[n] || ''}</svg>`;

/* ================= API Client (with timeout + Supabase Bearer auth) ================= */
async function api(path, opts = {}) {
  const ac = new AbortController();
  const timeoutMs = opts.timeoutMs || 20000;
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (CRM.auth && CRM.auth.accessToken && !headers.Authorization) {
      headers.Authorization = `Bearer ${CRM.auth.accessToken}`;
    }
    const res = await fetch('/api' + path, {
      signal: ac.signal,
      ...opts,
      headers,
      body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body
    });
    let data = {};
    try { data = await res.json(); } catch {}
    if (res.status === 401 && !opts.skipAuthRedirect && CRM.onUnauthorized) {
      CRM.onUnauthorized(data.error);
    }
    if (res.status === 403 && !opts.skipAuthRedirect && CRM.onForbidden) {
      CRM.onForbidden(data.error);
    }
    if (!res.ok) throw new Error(data.error || `Server error (${res.status})`);
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Request timed out. Please check your connection and try again.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/* ================= Date & Format Helpers ================= */
function todayStr() {
  const tz = CRM.state.settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date()).map(p => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

function fmtDate(s) {
  if (!s) return 'No date';
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtDateTime(iso) {
  if (!iso) return '—';
  const tz = CRM.state.settings.timezone || undefined;
  try {
    return new Date(iso).toLocaleString('en-GB', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return new Date(iso).toLocaleString();
  }
}

function initialsImg(name, color = '#11141a', size = 120) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  x.fillStyle = color;
  x.fillRect(0, 0, size, size);
  x.fillStyle = '#fff';
  x.font = `600 ${Math.round(size * 0.38)}px "Inter Tight", Inter, sans-serif`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  const ini = String(name || 'U').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'U';
  x.fillText(ini, size / 2, size / 2 + 2);
  return c.toDataURL('image/png');
}

function resizeImageFile(file, maxSize = 256, mime = 'image/png', quality = 0.88) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('No file selected'));
    if (!file.type.startsWith('image/')) return reject(new Error('Please select an image file'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL(mime, quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* ================= Toasts, Modals, Confirm ================= */
function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.innerHTML = I(kind === 'bad' ? 'info' : kind === 'ok' ? 'check' : 'bell') + '<span></span>';
  t.querySelector('span').textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 220);
  }, kind === 'bad' ? 4600 : 3200);
}

function modal({ title, body, foot = '', wide = false, onMount }) {
  const ov = document.createElement('div');
  ov.className = 'ov';
  ov.innerHTML = `<div class="md${wide ? ' wide' : ''}" role="dialog" aria-modal="true"><div class="mh"><h3>${esc(title)}</h3><button class="ib" data-x aria-label="Close">${I('x')}</button></div><div class="mb">${body}</div>${foot ? `<div class="mf">${foot}</div>` : ''}</div>`;
  const close = () => {
    ov.classList.remove('in');
    ov.classList.add('out');
    setTimeout(() => ov.remove(), 200);
  };
  ov.close = close;
  ov.addEventListener('click', e => {
    if (e.target === ov || e.target.closest('[data-x]')) close();
  });
  const onKey = e => { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); } };
  document.addEventListener('keydown', onKey);
  $('#modals').appendChild(ov);
  requestAnimationFrame(() => ov.classList.add('in'));
  if (onMount) onMount(ov);
  return ov;
}

function confirmBox(htmlMsg, { title = 'Please confirm', ok = 'Delete', danger = true } = {}) {
  return new Promise(resolve => {
    let settled = false;
    const done = val => { if (!settled) { settled = true; resolve(val); } };
    const ov = modal({
      title,
      body: `<p style="margin:4px 0 8px;color:var(--ink2);line-height:1.6">${htmlMsg}</p>`,
      foot: `<button class="btn ghost" id="cNo">Cancel</button><button class="btn ${danger ? 'danger' : 'pri'}" id="cYes">${esc(ok)}</button>`,
      onMount: w => {
        $('#cNo', w).onclick = () => { w.close(); done(false); };
        $('#cYes', w).onclick = () => { w.close(); done(true); };
        w.addEventListener('click', e => { if (e.target === w || e.target.closest('[data-x]')) done(false); });
      }
    });
  });
}

/* ================= Notification Sound (Web Audio API) ================= */
function playNotificationSound() {
  if (CRM.state.settings.sound_enabled === 'false') return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [587.33, 880.0, 1174.66]; // D5 -> A5 -> D6 crisp chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.12;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.38);
    });
  } catch {}
}

function showBrowserNotification(title, body) {
  if (CRM.state.settings.notifications_enabled === 'false') return;
  if (!('Notification' in window)) return;
  if (Notification.permission === 'granted') {
    try {
      new Notification(title, { body, icon: '/icons/icon-192.png' });
    } catch {}
  }
}

function showReminderBanner(rem) {
  const b = $('#reminderBanner');
  if (!b) return;
  b.hidden = false;
  b.innerHTML = `
    <span class="pill warn">${I('bell')} Reminder Due</span>
    <div style="flex:1;min-width:180px">
      <b>${esc(rem.title)}</b>
      <span class="hint" style="margin-left:8px">${esc(rem.date)} ${esc(rem.time)}</span>
    </div>
    <button class="btn xs ok" data-act="completeRem" data-id="${rem.id}">${I('check')} Complete</button>
    <button class="btn xs" data-act="snoozeRem" data-id="${rem.id}">${I('clock')} Snooze</button>
    <button class="ib" id="closeRemBanner" aria-label="Dismiss">${I('x')}</button>
  `;
  $('#closeRemBanner', b).onclick = () => { b.hidden = true; };
}

function connectReminderStream() {
  if (CRM._sse) return;
  try {
    const tok = CRM.auth && CRM.auth.accessToken ? `?token=${encodeURIComponent(CRM.auth.accessToken)}` : '';
    const es = new EventSource('/api/events/stream' + tok);
    CRM._sse = es;
    es.addEventListener('reminder_due', e => {
      try {
        const rem = JSON.parse(e.data);
        if (rem.sound_enabled !== false) playNotificationSound();
        showBrowserNotification(`Reminder: ${rem.title}`, rem.description || `${rem.date} at ${rem.time}`);
        showReminderBanner(rem);
        toast(`Reminder due: ${rem.title}`, 'ok');
        if (CRM.refresh) CRM.refresh();
      } catch {}
    });
  } catch {}
}

Object.assign(CRM, {
  $, $$, esc, I, api, todayStr, addDays, fmtDate, fmtDateTime,
  initialsImg, resizeImageFile, toast, modal, confirmBox,
  playNotificationSound, showBrowserNotification, showReminderBanner, connectReminderStream,
  auth: { supabase: null, configured: false, accessToken: '', user: null },
  state: {
    settings: {},
    route: 'dashboard',
    taskFilter: 'all',
    taskSort: 'due_date',
    taskQuery: '',
    remFilter: 'active',
    noteQuery: '',
    noteCategory: 'all',
    calView: 'month',
    calDate: '',
    diaryView: 'daily',
    diaryDate: '',
    diaryCategory: 'all',
    diaryQuery: ''
  }
});
