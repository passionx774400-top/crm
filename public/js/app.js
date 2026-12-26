'use strict';

(function () {
  const { $, $$, esc, I, api, todayStr, addDays, initialsImg, toast, confirmBox } = window.CRM;

  CRM._cache = {};

  const NAV_ITEMS = [
    ['dashboard', '#dashboard', 'Dashboard', 'grid'],
    ['tasks', '#tasks', 'Tasks', 'tasks'],
    ['reminders', '#reminders', 'Reminders', 'bell'],
    ['notes', '#notes', 'Notes', 'note'],
    ['schedule', '#schedule', 'Schedule', 'cal'],
    ['diary', '#diary', 'Daily Diary', 'book'],
    ['assistant', '#assistant', 'AI Assistant', 'spark'],
    ['productivity', '#productivity', 'Productivity', 'chart'],
    ['settings', '#settings', 'Settings', 'gear']
  ];

  const MOBILE_NAV = NAV_ITEMS.slice(0, 5).concat([NAV_ITEMS[6]]); // Dashboard, Tasks, Reminders, Notes, Schedule, AI

  function applyThemeAndBrand() {
    const s = CRM.state.settings;
    document.documentElement.dataset.theme = s.theme === 'dark' ? 'dark' : 'light';
    const crmName = s.crm_name || 'MA Personal CRM';
    const userName = s.user_name || 'Muhammad Anas';
    document.title = crmName;
    $$('.bName').forEach(el => (el.textContent = crmName));
    $$('.aName').forEach(el => (el.textContent = userName));
    const av = initialsImg(userName, '#2346d8');
    $$('.aAv').forEach(el => (el.src = av));
    if ($('#tzLabel')) $('#tzLabel').textContent = s.timezone || 'Asia/Karachi';
  }

  function renderNav(route) {
    $('#snav').innerHTML = NAV_ITEMS.map(([k, href, lbl, ic]) =>
      `<a href="${href}" class="${k === route ? 'on' : ''}"${k === route ? ' aria-current="page"' : ''}>${I(ic)}<span class="lbl">${lbl}</span></a>`
    ).join('');
    $('#bnav').innerHTML = MOBILE_NAV.map(([k, href, lbl, ic]) =>
      `<a href="${href}" class="${k === route ? 'on' : ''}">${I(ic)}<span>${lbl.split(' ')[0]}</span></a>`
    ).join('');

    const current = NAV_ITEMS.find(n => n[0] === route) || NAV_ITEMS[0];
    $('#pcrumb').textContent = CRM.state.settings.crm_name || 'Personal CRM';
    $('#ptxt').textContent = current[2];
  }

  async function render(opts = {}) {
    const raw = (location.hash || '#dashboard').slice(1);
    const route = NAV_ITEMS.some(n => n[0] === raw) ? raw : 'dashboard';
    CRM.state.route = route;
    renderNav(route);
    CRM.destroyCharts();

    const V = $('#view');
    try {
      switch (route) {
        case 'dashboard': await CRM.renderDashboard(V); break;
        case 'tasks': await CRM.renderTasks(V); break;
        case 'reminders': await CRM.renderReminders(V); break;
        case 'notes': await CRM.renderNotes(V); break;
        case 'schedule': await CRM.renderSchedule(V); break;
        case 'diary': await CRM.renderDiary(V); break;
        case 'assistant': await CRM.renderAssistant(V, opts); break;
        case 'productivity': await CRM.renderProductivity(V); break;
        case 'settings': await CRM.renderSettings(V); break;
      }
    } catch (ex) {
      console.error(ex);
      V.innerHTML = `<div class="card empty"><b>Could not load this view</b>${esc(ex.message)}</div>`;
    }
  }

  function refresh() {
    const y = window.scrollY;
    render().then(() => window.scrollTo(0, y));
  }

  /* ===================== GLOBAL ACTIONS ===================== */
  const ACT = {
    addTask: () => CRM.openTaskModal(null),
    editTask: async d => {
      const { tasks } = await api('/tasks');
      const t = tasks.find(x => x.id === d.id);
      if (t) CRM.openTaskModal(t);
    },
    completeTask: async d => {
      await api(`/tasks/${d.id}/complete`, { method: 'POST' });
      toast('Task completed & logged in Daily Diary', 'ok');
      refresh();
    },
    snoozeTask: async d => {
      const { tasks } = await api('/tasks');
      const t = tasks.find(x => x.id === d.id);
      if (t) CRM.openSnoozeModal('task', t);
    },
    rescheduleTask: async d => {
      const { tasks } = await api('/tasks');
      const t = tasks.find(x => x.id === d.id);
      if (t) CRM.openRescheduleTaskModal(t);
    },
    deleteTask: async d => {
      if (!await confirmBox('Delete this task permanently?')) return;
      await api(`/tasks/${d.id}`, { method: 'DELETE' });
      toast('Task deleted', 'ok');
      refresh();
    },
    taskFilter: d => { CRM.state.taskFilter = d.v; refresh(); },

    addReminder: () => CRM.openReminderModal(null),
    editRem: async d => {
      const { reminders } = await api('/reminders?status=all');
      const r = reminders.find(x => x.id === d.id);
      if (r) CRM.openReminderModal(r);
    },
    completeRem: async d => {
      await api(`/reminders/${d.id}/complete`, { method: 'POST' });
      if ($('#reminderBanner')) $('#reminderBanner').hidden = true;
      toast('Reminder marked as completed', 'ok');
      refresh();
    },
    snoozeRem: async d => {
      const { reminders } = await api('/reminders?status=all');
      const r = reminders.find(x => x.id === d.id);
      if (r) CRM.openSnoozeModal('reminder', r);
    },
    deleteRem: async d => {
      if (!await confirmBox('Delete this reminder permanently?')) return;
      await api(`/reminders/${d.id}`, { method: 'DELETE' });
      toast('Reminder deleted', 'ok');
      refresh();
    },
    remFilter: d => { CRM.state.remFilter = d.v; refresh(); },

    addNote: () => CRM.openNoteModal(null),
    editNote: async d => {
      const { notes } = await api('/notes');
      const n = notes.find(x => x.id === d.id);
      if (n) CRM.openNoteModal(n);
    },
    pinNote: async d => {
      await api(`/notes/${d.id}/pin`, { method: 'POST' });
      toast('Note pin updated', 'ok');
      refresh();
    },
    deleteNote: async d => {
      if (!await confirmBox('Delete this note permanently?')) return;
      await api(`/notes/${d.id}`, { method: 'DELETE' });
      toast('Note deleted', 'ok');
      refresh();
    },

    addEvent: d => CRM.openEventModal(null, d.date || CRM.state.calDate || todayStr()),
    editEvent: async d => {
      const { events } = await api('/schedule');
      const ev = events.find(x => x.id === d.id);
      if (ev) CRM.openEventModal(ev);
    },
    calView: d => { CRM.state.calView = d.v; refresh(); },
    calNav: d => {
      const dir = Number(d.dir);
      const cur = CRM.state.calDate || todayStr();
      if (dir === 0) CRM.state.calDate = todayStr();
      else if (CRM.state.calView === 'daily') CRM.state.calDate = addDays(cur, dir);
      else if (CRM.state.calView === 'weekly') CRM.state.calDate = addDays(cur, dir * 7);
      else {
        const [y, m] = cur.split('-').map(Number);
        const dt = new Date(Date.UTC(y, m - 1 + dir, 1));
        CRM.state.calDate = dt.toISOString().slice(0, 10);
      }
      refresh();
    },

    diaryView: d => { CRM.state.diaryView = d.v; refresh(); },
    addManualDiary: () => CRM.openManualDiaryModal(),

    quickVoice: () => {
      if (location.hash !== '#assistant') {
        location.hash = '#assistant';
        setTimeout(() => render({ autoStartVoice: true }), 80);
      } else {
        render({ autoStartVoice: true });
      }
    },
    goSettings: () => { location.hash = '#settings'; },
    speakMsg: d => CRM.speakText(d.text),
    confirmAi: async (d, btn) => {
      const approved = d.ok === '1';
      btn.disabled = true;
      try {
        const res = await api(`/ai/confirm/${d.id}`, { method: 'POST', body: { approved } });
        toast(res.message || (approved ? 'Action confirmed' : 'Action cancelled'), approved ? 'ok' : '');
        refresh();
      } catch (ex) {
        toast(ex.message, 'bad');
        btn.disabled = false;
      }
    }
  };

  /* ===================== EVENTS ===================== */
  const closeDD = () => {
    $('#dd').classList.remove('open');
    $('#pbtn').setAttribute('aria-expanded', 'false');
  };
  $('#pbtn').onclick = e => {
    e.stopPropagation();
    const o = $('#dd').classList.toggle('open');
    $('#pbtn').setAttribute('aria-expanded', String(o));
  };

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (b) {
      e.stopPropagation();
      const fn = ACT[b.dataset.act];
      if (fn) {
        closeDD();
        Promise.resolve(fn(b.dataset, b, e)).catch(ex => toast(ex.message, 'bad'));
      }
      return;
    }
    if (!e.target.closest('.prof')) closeDD();
  });

  window.addEventListener('hashchange', () => {
    render();
    window.scrollTo(0, 0);
  });

  // Live clock on Dashboard
  setInterval(() => {
    const el = $('#liveClock');
    if (!el) return;
    const tz = CRM.state.settings.timezone || undefined;
    try {
      el.textContent = `${new Date().toLocaleString('en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })} · ${tz || ''}`;
    } catch {}
  }, 1000);

  /* ===================== BOOT ===================== */
  function startReminderPolling() {
    if (CRM._remPoll) return;
    CRM._remPoll = setInterval(async () => {
      try {
        const { due } = await api('/reminders/due', { timeoutMs: 8000 });
        for (const rem of due || []) {
          if (rem.sound_enabled !== false) CRM.playNotificationSound();
          CRM.showBrowserNotification(`Reminder: ${rem.title}`, rem.description || `${rem.date} at ${rem.time}`);
          CRM.showReminderBanner(rem);
          toast(`Reminder due: ${rem.title}`, 'ok');
          refresh();
        }
      } catch {}
    }, 30000);
  }

  async function boot() {
    try {
      const { settings } = await api('/settings');
      CRM.state.settings = settings;
      applyThemeAndBrand();
      const note = $('#dbStatusNote');
      if (note) {
        note.textContent = settings.database_mode === 'supabase'
          ? 'Connected to Supabase PostgreSQL.'
          : 'Connected to local SQLite database.';
      }
      CRM.connectReminderStream();
      startReminderPolling();
      $('#bootsplash').remove();
      $('#appShell').hidden = false;
      if (!location.hash) history.replaceState(null, '', '#dashboard');
      await render();
    } catch (ex) {
      const sp = $('#bootsplash');
      if (sp) {
        sp.querySelector('.ring')?.remove();
        $('#bootTitle').textContent = 'Could not connect to CRM server';
        $('#bootMsg').textContent = ex.message;
        const btn = document.createElement('button');
        btn.className = 'btn pri';
        btn.textContent = 'Retry Connection';
        btn.onclick = () => location.reload();
        sp.querySelector('.bx').appendChild(btn);
      }
    }
  }

  Object.assign(CRM, { render, refresh, applyThemeAndBrand });
  boot();
})();
