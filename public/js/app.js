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

  function shadeHex(hex, amt) {
    const m = String(hex || '').match(/^#?([0-9a-f]{6})$/i);
    if (!m) return '#1b37ad';
    const n = parseInt(m[1], 16);
    const c = s => Math.max(0, Math.min(255, ((n >> s) & 255) + amt));
    return '#' + [c(16), c(8), c(0)].map(x => x.toString(16).padStart(2, '0')).join('');
  }

  function hexToRgba(hex, a) {
    const m = String(hex || '').match(/^#?([0-9a-f]{6})$/i);
    if (!m) return `rgba(35,70,216,${a})`;
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  function applyThemeAndBrand(override) {
    const s = { ...CRM.state.settings, ...(override || {}) };
    const root = document.documentElement;
    const isDark = s.theme === 'dark';
    root.dataset.theme = isDark ? 'dark' : 'light';

    const pc = /^#[0-9a-f]{6}$/i.test(s.primary_color || '') ? s.primary_color : '#2346d8';
    const sb = /^#[0-9a-f]{6}$/i.test(s.sidebar_bg || '') ? s.sidebar_bg : '#0f1322';
    const st = /^#[0-9a-f]{6}$/i.test(s.sidebar_text || '') ? s.sidebar_text : '#c9d0de';
    root.style.setProperty('--acc', pc);
    root.style.setProperty('--acc2', shadeHex(pc, isDark ? 28 : -24));
    root.style.setProperty('--accs', hexToRgba(pc, isDark ? 0.18 : 0.11));
    root.style.setProperty('--side-bg', sb);
    root.style.setProperty('--side-text', st);
    const tc = document.querySelector('meta[name=theme-color]');
    if (tc) tc.content = pc;

    const crmName = s.crm_name || 'MA Personal CRM';
    const authUser = CRM.auth && CRM.auth.user;
    const userName = (authUser && authUser.name) || s.user_name || 'User';
    const userEmail = (authUser && authUser.email) || '';
    document.title = crmName;
    $$('.bName').forEach(el => (el.textContent = crmName));

    const logoSrc = s.crm_logo || '/icons/icon-192.png';
    $$('.bLogo').forEach(el => (el.src = logoSrc));
    if ($('#favicon')) $('#favicon').href = logoSrc;
    if ($('#appleIcon')) $('#appleIcon').href = logoSrc;

    $$('.aName').forEach(el => (el.textContent = userName));
    if ($('#aEmailDd')) $('#aEmailDd').textContent = userEmail;
    const av = s.admin_avatar || initialsImg(userName, pc);
    $$('.aAv').forEach(el => (el.src = av));
    if ($('#tzLabel')) $('#tzLabel').textContent = s.timezone || 'Asia/Karachi';
    const showOut = Boolean(CRM.auth && CRM.auth.configured);
    if ($('#logoutDdBtn')) $('#logoutDdBtn').hidden = !showOut;
    if ($('#logoutSideBtn')) $('#logoutSideBtn').hidden = !showOut;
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
    if (CRM.auth && CRM.auth.configured && !CRM.auth.accessToken) {
      showAuthView();
      return;
    }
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
      const isSchemaErr = /PGRST205|schema cache|Could not find the table/i.test(ex.message || '');
      if (isSchemaErr) {
        V.innerHTML = `<div class="card cb" style="max-width:680px;margin:24px auto;border-color:var(--warn)">
          <h2 style="margin-bottom:8px">Database Setup Required</h2>
          <p style="color:var(--ink2);margin:0 0 12px">Your Supabase database tables (<code>pcrm_*</code>) are missing or the schema cache needs a refresh.</p>
          <p class="hint" style="margin-bottom:14px">${esc(ex.message)}</p>
          <div class="box" style="margin-bottom:14px">
            Open <b>Supabase → SQL Editor → New query</b>, paste and run <code>supabase/personal_crm_schema.sql</code>, then click Retry Connection below.
          </div>
          <button class="btn pri" id="retryConnBtn">${I('check')} Retry Connection</button>
        </div>`;
        const rb = $('#retryConnBtn', V);
        if (rb) rb.onclick = () => refresh();
      } else {
        V.innerHTML = `<div class="card empty"><b>Could not load this view</b>${esc(ex.message)}</div>`;
      }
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
    logout: async () => {
      if (!CRM.auth || !CRM.auth.supabase) return;
      if (!await confirmBox('Sign out of your Personal CRM?', { title: 'Sign out', ok: 'Sign out', danger: false })) return;
      await CRM.auth.supabase.auth.signOut();
      clearSessionAndShowAuth();
      toast('Signed out');
    },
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
  function openDrawer() {
    const d = $('#sideDrawer'), bd = $('#drawerBackdrop'), mb = $('#menuBtn');
    if (d) d.classList.add('open');
    if (bd) bd.hidden = false;
    if (mb) mb.setAttribute('aria-expanded', 'true');
  }
  function closeDrawer() {
    const d = $('#sideDrawer'), bd = $('#drawerBackdrop'), mb = $('#menuBtn');
    if (d) d.classList.remove('open');
    if (bd) bd.hidden = true;
    if (mb) mb.setAttribute('aria-expanded', 'false');
  }

  if ($('#menuBtn')) $('#menuBtn').onclick = () => ($('#sideDrawer')?.classList.contains('open') ? closeDrawer() : openDrawer());
  if ($('#drawerCloseBtn')) $('#drawerCloseBtn').onclick = closeDrawer;
  if ($('#drawerBackdrop')) $('#drawerBackdrop').onclick = closeDrawer;
  if ($('#snav')) $('#snav').addEventListener('click', e => { if (e.target.closest('a')) closeDrawer(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawer(); });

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
    if (CRM.auth && CRM.auth.configured && !CRM.auth.accessToken) {
      clearSessionAndShowAuth();
      return;
    }
    render();
    window.scrollTo(0, 0);
  });

  window.addEventListener('popstate', () => {
    if (CRM.auth && CRM.auth.configured && !CRM.auth.accessToken) {
      clearSessionAndShowAuth();
    }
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

  function stopRealtime() {
    if (CRM._remPoll) { clearInterval(CRM._remPoll); CRM._remPoll = null; }
    if (CRM._sse) { try { CRM._sse.close(); } catch {} CRM._sse = null; }
  }

  function setAuthUserFromSession(session) {
    if (!session || !session.user) {
      CRM.auth.accessToken = '';
      CRM.auth.user = null;
      return false;
    }
    const u = session.user;
    const meta = u.user_metadata || {};
    CRM.auth.accessToken = session.access_token || '';
    CRM.auth.user = {
      id: u.id,
      email: u.email || '',
      name: meta.full_name || meta.name || (u.email ? u.email.split('@')[0] : 'User')
    };
    return true;
  }

  function clearSessionAndShowAuth(msg) {
    stopRealtime();
    CRM.auth.accessToken = '';
    CRM.auth.user = null;
    if ($('#view')) $('#view').innerHTML = '';
    showAuthView(msg);
  }

  function showAuthView(initialErr = '') {
    $('#bootsplash')?.remove();
    $('#appShell').hidden = true;
    const av = $('#authView');
    if (!av) return;
    av.hidden = false;
    if (location.pathname !== '/login' || location.hash) {
      history.replaceState(null, '', '/login');
    }

    const brand = CRM.state.settings || {};
    av.innerHTML = `<div class="login-wrap">
      <form class="lcard fade" id="authForm" novalidate>
        <img class="llogo" src="${esc(brand.crm_logo || '/icons/icon-192.png')}" alt="">
        <h1>${esc(brand.crm_name || 'MA Personal CRM')}</h1>
        <p>Administrator Sign In</p>
        <label class="f"><span>Email Address</span><input name="email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" placeholder="admin@example.com" required></label>
        <label class="f"><span>Password</span>
          <div class="pw-wrap">
            <input name="password" type="password" autocomplete="current-password" minlength="6" placeholder="••••••••" required>
            <button type="button" class="ib" id="togglePwBtn" aria-label="Show or hide password">${I('eye')}</button>
          </div>
        </label>
        <p class="err" id="authErr" role="alert">${esc(initialErr)}</p>
        <button class="btn pri" type="submit" id="authSubmitBtn" style="width:100%;min-height:46px;margin-top:6px">
          Sign In
        </button>
        ${CRM.auth.configured ? `<p class="hint" style="text-align:center;margin-top:14px"><button type="button" class="lnk" id="forgotPwBtn">Forgot Password?</button></p>` : ''}
      </form>
    </div>`;

    const F = $('#authForm', av);
    $('#togglePwBtn', F).onclick = () => {
      F.password.type = F.password.type === 'password' ? 'text' : 'password';
    };

    if ($('#forgotPwBtn', F)) {
      $('#forgotPwBtn', F).onclick = async () => {
        const email = F.email.value.trim();
        const errEl = $('#authErr', F);
        errEl.textContent = '';
        if (!email) { errEl.textContent = 'Enter your administrator email address above first.'; return; }
        try {
          const { error } = await CRM.auth.supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
          if (error) throw error;
          toast('Password reset link sent to your email.', 'ok');
        } catch (ex) {
          errEl.textContent = ex.message || 'Could not send reset email.';
        }
      };
    }

    F.onsubmit = async e => {
      e.preventDefault();
      if (!CRM.auth.configured || !CRM.auth.supabase) {
        $('#authErr', F).textContent = 'Supabase Authentication is not configured.';
        return;
      }
      const errEl = $('#authErr', F);
      const btn = $('#authSubmitBtn', F);
      errEl.textContent = '';
      const email = F.email.value.trim();
      const password = F.password.value;

      if (!email || !password) { errEl.textContent = 'Email address and password are required.'; return; }

      btn.disabled = true;
      btn.innerHTML = '<span class="spin"></span> Signing in…';
      try {
        const { data, error } = await CRM.auth.supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        if (!setAuthUserFromSession(data.session)) {
          throw new Error('Could not establish an active session. Please try again.');
        }
        await enterDashboard();
      } catch (ex) {
        if ($('#authView')) $('#authView').hidden = false;
        errEl.textContent = /invalid login/i.test(ex.message || '') ? 'Invalid email address or password.' : (ex.message || 'Authentication failed.');
        btn.disabled = false;
        btn.textContent = 'Sign In';
      }
    };
  }

  async function enterDashboard() {
    // Keep #authView / #bootsplash visible until auth + settings succeed so the screen never goes blank white
    const me = await api('/auth/me', { skipAuthRedirect: true });
    if (me && me.user && me.user.isAdmin === false) {
      await CRM.onForbidden('Access denied: administrator privileges are required.');
      return;
    }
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
    const targetHash = (!location.hash || location.hash === '#login') ? '#dashboard' : location.hash;
    if (location.pathname === '/login' || location.hash !== targetHash) {
      history.replaceState(null, '', '/' + targetHash);
    }
    $('#bootsplash')?.remove();
    if ($('#authView')) $('#authView').hidden = true;
    $('#appShell').hidden = false;
    await render();
  }

  CRM.onUnauthorized = msg => {
    if (CRM.auth && CRM.auth.configured) {
      clearSessionAndShowAuth(msg || 'Please sign in to continue.');
    }
  };

  CRM.onForbidden = async msg => {
    if (CRM.auth && CRM.auth.supabase) {
      try { await CRM.auth.supabase.auth.signOut(); } catch {}
    }
    clearSessionAndShowAuth(msg || 'Access denied: administrator privileges are required.');
  };

  function openResetPasswordModal() {
    CRM.modal({
      title: 'Set a New Password',
      body: `<form id="resetPwForm" novalidate>
        <p class="hint" style="margin-bottom:12px">You opened a password reset link. Enter your new password below.</p>
        <label class="f"><span>New Password</span><input type="password" name="pw1" minlength="6" autocomplete="new-password" required></label>
        <label class="f"><span>Confirm New Password</span><input type="password" name="pw2" minlength="6" autocomplete="new-password" required></label>
        <p class="err" id="resetPwErr"></p>
      </form>`,
      foot: `<button class="btn ghost" data-x>Cancel</button><button class="btn pri" type="submit" form="resetPwForm" id="resetPwBtn">${I('check')} Update Password</button>`,
      onMount: w => {
        const F = $('#resetPwForm', w);
        F.onsubmit = async e => {
          e.preventDefault();
          const err = $('#resetPwErr', w), btn = $('#resetPwBtn', w);
          err.textContent = '';
          if (F.pw1.value.length < 6) { err.textContent = 'Password must be at least 6 characters.'; return; }
          if (F.pw1.value !== F.pw2.value) { err.textContent = 'Passwords do not match.'; return; }
          btn.disabled = true;
          try {
            const { error } = await CRM.auth.supabase.auth.updateUser({ password: F.pw1.value });
            if (error) throw error;
            w.close();
            toast('Password updated successfully!', 'ok');
          } catch (ex) {
            err.textContent = ex.message || 'Could not update password.';
            btn.disabled = false;
          }
        };
      }
    });
  }

  async function boot() {
    try {
      const cfg = await api('/auth/config', { skipAuthRedirect: true });
      if (cfg && cfg.branding) {
        Object.assign(CRM.state.settings, cfg.branding);
        applyThemeAndBrand();
      }
      CRM.auth.configured = Boolean(cfg && cfg.supabaseConfigured && cfg.supabaseUrl && cfg.supabaseAnonKey);

      if (!CRM.auth.configured && cfg && cfg.isVercel) {
        showAuthView('Supabase Authentication is not configured on Vercel. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in Vercel Environment Variables.');
        return;
      }

      if (CRM.auth.configured) {
        if (!window.supabase || typeof window.supabase.createClient !== 'function') {
          throw new Error('Supabase Auth library failed to load. Check your internet connection.');
        }
        const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
          auth: { persistSession: true, autoRefreshToken: true }
        });
        CRM.auth.supabase = sb;

        let recoveryPending = /type=recovery/i.test(location.hash);
        sb.auth.onAuthStateChange((event, session) => {
          if (event === 'SIGNED_OUT') {
            clearSessionAndShowAuth();
          } else if (event === 'PASSWORD_RECOVERY') {
            if (session) setAuthUserFromSession(session);
            recoveryPending = true;
            setTimeout(() => openResetPasswordModal(), 200);
          } else if (session && event === 'TOKEN_REFRESHED') {
            setAuthUserFromSession(session);
          }
        });

        const { data: { session } } = await sb.auth.getSession();
        if (!setAuthUserFromSession(session)) {
          showAuthView();
          return;
        }
        if (recoveryPending) setTimeout(() => openResetPasswordModal(), 300);
      }

      try {
        await enterDashboard();
      } catch (dashErr) {
        if (CRM.auth.configured) {
          showAuthView(dashErr.message || 'Please sign in to continue.');
          return;
        }
        throw dashErr;
      }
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
