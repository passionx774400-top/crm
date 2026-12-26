'use strict';

(function () {
  const { $, esc, I, api, todayStr, addDays, fmtDate, fmtDateTime, toast } = window.CRM;

  let activeCharts = [];
  function destroyCharts() {
    activeCharts.forEach(c => { try { c.destroy(); } catch {} });
    activeCharts = [];
  }

  function statCard(label, val, icon, color, sub = '') {
    return `<div class="card stat" style="--c:${color}">
      <div class="si">${I(icon)}</div>
      <div><p>${esc(label)}</p><b>${esc(val)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>
    </div>`;
  }

  function statusPill(st) {
    const map = {
      pending: ['warn', 'Pending'],
      in_progress: ['acc', 'In Progress'],
      completed: ['ok', 'Completed'],
      overdue: ['bad', 'Overdue'],
      cancelled: ['', 'Cancelled'],
      upcoming: ['acc', 'Upcoming'],
      snoozed: ['warn', 'Snoozed'],
      scheduled: ['acc', 'Scheduled']
    };
    const [cls, lbl] = map[st] || ['', st];
    return `<span class="pill ${cls}">${esc(lbl)}</span>`;
  }

  function priorityPill(p) {
    const map = { high: ['bad', 'High'], medium: ['warn', 'Medium'], low: ['', 'Low'] };
    const [cls, lbl] = map[p] || ['', p];
    return `<span class="pill ${cls}">${esc(lbl)}</span>`;
  }

  function renderTaskRow(t) {
    const isDone = t.status === 'completed' || t.status === 'cancelled';
    return `<div class="task-row${isDone ? ' done' : ''}">
      <div class="task-main">
        <div class="task-top">
          <span class="task-title">${esc(t.title)}</span>
          ${statusPill(t.status)}
          ${priorityPill(t.priority)}
          <span class="pill">${esc(t.category || 'General')}</span>
        </div>
        ${t.description ? `<p class="task-desc">${esc(t.description)}</p>` : ''}
        <div class="task-meta">
          <span>${I('cal')} ${t.due_date ? fmtDate(t.due_date) : 'No due date'}${t.due_time ? ' · ' + esc(t.due_time) : ''}</span>
          ${t.completed_at ? `<span>${I('check')} Completed ${fmtDateTime(t.completed_at)}</span>` : ''}
          ${t.notes ? `<span>Notes: ${esc(t.notes.slice(0, 70))}</span>` : ''}
        </div>
        <div class="task-actions">
          ${!isDone ? `<button class="btn xs ok" data-act="completeTask" data-id="${t.id}">${I('check')} Complete</button>
            <button class="btn xs" data-act="snoozeTask" data-id="${t.id}">${I('clock')} Snooze</button>
            <button class="btn xs" data-act="rescheduleTask" data-id="${t.id}">${I('cal')} Reschedule</button>` : ''}
          <button class="btn xs" data-act="editTask" data-id="${t.id}">${I('edit')} Edit</button>
          <button class="btn xs ghost" style="color:var(--bad)" data-act="deleteTask" data-id="${t.id}">${I('trash')} Delete</button>
        </div>
      </div>
    </div>`;
  }

  /* ===================== 1. DASHBOARD ===================== */
  async function renderDashboard(V) {
    const data = await api('/dashboard');
    CRM._cache = { ...CRM._cache, dashboard: data };
    const s = data.stats;
    const hr = new Date().getHours();
    const greet = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
    const firstName = (CRM.state.settings.user_name || 'User').split(' ')[0];

    V.innerHTML = `<div class="fade">
      <div class="hero">
        <div>
          <h2>${greet}, ${esc(firstName)}</h2>
          <p id="liveClock">${new Date().toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })} · ${esc(data.timezone)}</p>
        </div>
        <span class="sp"></span>
        <div class="quick-bar">
          <button class="btn pri sm" data-act="addTask">${I('plus')} Task</button>
          <button class="btn sm" data-act="addReminder">${I('bell')} Reminder</button>
          <button class="btn sm" data-act="addNote">${I('note')} Note</button>
          <a class="btn sm" href="#assistant" style="border-color:var(--acc);color:var(--acc);background:var(--accs)">${I('spark')} AI Assistant</a>
        </div>
      </div>

      <div class="stats">
        ${statCard('Pending Tasks', s.pendingTasks, 'tasks', '#2346d8', `${s.todayTasksCount} scheduled today`)}
        ${statCard('Completed Tasks', s.completedTasks, 'check', '#0d8a4e', `${s.todayCompletedCount} completed today`)}
        ${statCard('Overdue Tasks', s.overdueTasks, 'alert', '#d4302a', s.overdueTasks ? 'Needs immediate attention' : 'All caught up')}
        ${statCard('Daily Productivity', s.dailyProductivity + '%', 'chart', '#0e7490', s.todayTasksCount ? `${s.todayCompletedCount}/${s.todayTasksCount} today's tasks` : 'No tasks due today')}
      </div>

      <div class="dash-grid">
        <div class="stack-col">
          <div class="card">
            <div class="ch">
              <h2>Today's Tasks</h2>
              <span class="pill acc">${data.todayTasks.length}</span>
              <span class="sp"></span>
              <a class="lnk" href="#tasks">All tasks</a>
            </div>
            <div>
              ${data.todayTasks.length
                ? data.todayTasks.map(renderTaskRow).join('')
                : `<div class="empty"><b>No tasks scheduled for today</b>Click “Task” above or ask the AI Assistant to add your work.</div>`}
            </div>
          </div>

          ${data.overdueTasks.length ? `<div class="card" style="border-color:color-mix(in srgb,var(--bad) 40%,var(--line))">
            <div class="ch">
              <h2>Overdue Tasks</h2>
              <span class="pill bad">${data.overdueTasks.length}</span>
              <span class="sp"></span>
              <a class="lnk" href="#assistant">Ask AI to reschedule</a>
            </div>
            <div>${data.overdueTasks.map(renderTaskRow).join('')}</div>
          </div>` : ''}

          <div class="card">
            <div class="ch"><h2>7-Day Completion Trend</h2><span class="hint">Real completed vs due tasks</span></div>
            <div class="fig"><canvas id="dashChart"></canvas></div>
          </div>
        </div>

        <div class="stack-col">
          <div class="card">
            <div class="ch">
              <h2>Upcoming Reminders</h2>
              <span class="pill">${data.upcomingReminders.length}</span>
              <span class="sp"></span>
              <button class="btn xs" data-act="addReminder">${I('plus')} Add</button>
            </div>
            <div>
              ${data.upcomingReminders.length ? data.upcomingReminders.map(r => `
                <div class="task-row">
                  <div class="task-main">
                    <div class="task-top">
                      <span class="task-title">${esc(r.title)}</span>
                      ${statusPill(r.status)}
                      ${r.recurrence !== 'none' ? `<span class="pill acc">${esc(r.recurrence)}</span>` : ''}
                    </div>
                    <div class="task-meta"><span>${I('clock')} ${fmtDate(r.date)} · ${esc(r.time)}</span></div>
                    <div class="task-actions">
                      <button class="btn xs ok" data-act="completeRem" data-id="${r.id}">${I('check')} Done</button>
                      <button class="btn xs" data-act="snoozeRem" data-id="${r.id}">${I('clock')} Snooze</button>
                    </div>
                  </div>
                </div>`).join('') : '<div class="empty"><b>No upcoming reminders</b>Create a reminder or say "Remind me tomorrow at 9 AM".</div>'}
            </div>
          </div>

          <div class="card">
            <div class="ch">
              <h2>Today's Schedule</h2>
              <span class="pill">${data.todaySchedule.length}</span>
              <span class="sp"></span>
              <button class="btn xs" data-act="addEvent">${I('plus')} Event</button>
            </div>
            <div>
              ${data.todaySchedule.length ? data.todaySchedule.map(e => `
                <div class="task-row">
                  <div class="task-main">
                    <div class="task-top">
                      <span class="task-title">${esc(e.title)}</span>
                      <span class="pill acc">${esc(e.event_type)}</span>
                    </div>
                    <div class="task-meta">
                      <span>${I('clock')} ${esc(e.start_time)}${e.end_time ? ' – ' + esc(e.end_time) : ''}</span>
                      ${e.location ? `<span>${esc(e.location)}</span>` : ''}
                    </div>
                  </div>
                </div>`).join('') : '<div class="empty"><b>No events scheduled today</b>Open Schedule to plan meetings or appointments.</div>'}
            </div>
          </div>

          <div class="card">
            <div class="ch">
              <h2>Recent Notes</h2>
              <span class="pill">${s.totalNotes}</span>
              <span class="sp"></span>
              <a class="lnk" href="#notes">All notes</a>
            </div>
            <div>
              ${data.recentNotes.length ? data.recentNotes.map(n => `
                <div class="task-row" style="cursor:pointer" data-act="editNote" data-id="${n.id}">
                  <div class="task-main">
                    <div class="task-top">
                      <span class="task-title">${n.pinned ? '📌 ' : ''}${esc(n.title)}</span>
                      <span class="pill">${esc(n.category)}</span>
                    </div>
                    <p class="task-desc">${esc((n.plain_text || '').slice(0, 95))}</p>
                  </div>
                </div>`).join('') : '<div class="empty"><b>No notes yet</b>Click “Note” or ask the AI to save a note.</div>'}
            </div>
          </div>
        </div>
      </div>
    </div>`;

    // Render real Chart.js trend
    if (window.Chart && $('#dashChart')) {
      const ctx = $('#dashChart').getContext('2d');
      activeCharts.push(new Chart(ctx, {
        type: 'bar',
        data: {
          labels: data.trend.map(t => t.date.slice(5)),
          datasets: [
            { label: 'Completed', data: data.trend.map(t => t.completed), backgroundColor: '#0d8a4e', borderRadius: 6 },
            { label: 'Due', data: data.trend.map(t => t.due), backgroundColor: '#2346d8', borderRadius: 6 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' } },
          scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } }
        }
      }));
    }
  }

  /* ===================== 2. TASKS ===================== */
  async function renderTasks(V) {
    const st = CRM.state;
    const params = new URLSearchParams({ status: st.taskFilter, sort: st.taskSort, q: st.taskQuery });
    const { tasks } = await api('/tasks?' + params.toString());
    CRM._cache.tasks = tasks;

    const filters = [
      ['all', 'All'],
      ['pending', 'Pending'],
      ['in_progress', 'In Progress'],
      ['completed', 'Completed'],
      ['overdue', 'Overdue'],
      ['high_priority', 'High Priority']
    ];

    V.innerHTML = `<div class="fade">
      <div class="hero">
        <div><h2>Tasks</h2><p>Manage, complete, snooze, and reschedule your daily work</p></div>
        <span class="sp"></span>
        <button class="btn pri" data-act="addTask">${I('plus')} New Task</button>
      </div>
      <div class="card">
        <div class="toolbar">
          <div class="chipsel">
            ${filters.map(([k, l]) => `<button data-act="taskFilter" data-v="${k}" class="${st.taskFilter === k ? 'on' : ''}">${l}</button>`).join('')}
          </div>
          <span style="flex:1"></span>
          <select id="taskSort" aria-label="Sort tasks">
            <option value="due_date"${st.taskSort === 'due_date' ? ' selected' : ''}>Sort: Due Date</option>
            <option value="priority"${st.taskSort === 'priority' ? ' selected' : ''}>Sort: Priority</option>
            <option value="created_at"${st.taskSort === 'created_at' ? ' selected' : ''}>Sort: Created Date</option>
          </select>
          <div class="srch">${I('search')}<input id="taskSearch" placeholder="Search tasks..." value="${esc(st.taskQuery)}"></div>
        </div>
        <div>
          ${tasks.length
            ? tasks.map(renderTaskRow).join('')
            : `<div class="empty"><b>No tasks found</b>${st.taskFilter !== 'all' || st.taskQuery ? 'Try another filter or clear your search.' : 'Create your first task with the “New Task” button.'}</div>`}
        </div>
      </div>
    </div>`;

    $('#taskSort').onchange = e => { st.taskSort = e.target.value; CRM.refresh(); };
    let tmr;
    $('#taskSearch').oninput = e => {
      st.taskQuery = e.target.value;
      clearTimeout(tmr);
      tmr = setTimeout(() => CRM.refresh(), 280);
    };
  }

  /* ===================== 3. REMINDERS ===================== */
  async function renderReminders(V) {
    const st = CRM.state;
    const { reminders } = await api('/reminders?status=' + encodeURIComponent(st.remFilter));
    CRM._cache.reminders = reminders;
    const notifPerm = ('Notification' in window) ? Notification.permission : 'unsupported';

    V.innerHTML = `<div class="fade">
      <div class="hero">
        <div><h2>Smart Reminders</h2><p>One-time and recurring reminders with real-time backend scheduling &amp; alerts</p></div>
        <span class="sp"></span>
        ${notifPerm === 'default' ? `<button class="btn" id="reqNotifBtn">${I('bell')} Enable Browser Notifications</button>` : ''}
        <button class="btn pri" data-act="addReminder">${I('plus')} New Reminder</button>
      </div>
      <div class="card">
        <div class="toolbar">
          <div class="chipsel">
            ${[['active', 'Active'], ['upcoming', 'Upcoming'], ['overdue', 'Overdue'], ['completed', 'Completed'], ['all', 'All']].map(([k, l]) =>
              `<button data-act="remFilter" data-v="${k}" class="${st.remFilter === k ? 'on' : ''}">${l}</button>`).join('')}
          </div>
          <span style="flex:1"></span>
          <span class="pill ${notifPerm === 'granted' ? 'ok' : 'warn'}">Browser Alerts: ${esc(notifPerm)}</span>
        </div>
        <div>
          ${reminders.length ? reminders.map(r => `
            <div class="task-row${r.status === 'completed' ? ' done' : ''}">
              <div class="task-main">
                <div class="task-top">
                  <span class="task-title">${esc(r.title)}</span>
                  ${statusPill(r.status)}
                  ${r.recurrence !== 'none' ? `<span class="pill acc">Repeats ${esc(r.recurrence)}</span>` : '<span class="pill">One-time</span>'}
                </div>
                ${r.description ? `<p class="task-desc">${esc(r.description)}</p>` : ''}
                <div class="task-meta">
                  <span>${I('clock')} ${fmtDate(r.date)} at ${esc(r.time)}</span>
                  <span>Sound: ${r.sound_enabled ? 'On' : 'Off'}</span>
                </div>
                <div class="task-actions">
                  ${r.status !== 'completed' ? `<button class="btn xs ok" data-act="completeRem" data-id="${r.id}">${I('check')} Complete</button>
                    <button class="btn xs" data-act="snoozeRem" data-id="${r.id}">${I('clock')} Snooze</button>` : ''}
                  <button class="btn xs" data-act="editRem" data-id="${r.id}">${I('edit')} Reschedule / Edit</button>
                  <button class="btn xs ghost" style="color:var(--bad)" data-act="deleteRem" data-id="${r.id}">${I('trash')} Delete</button>
                </div>
              </div>
            </div>`).join('') : '<div class="empty"><b>No reminders here</b>Create a one-time or recurring reminder to stay on track.</div>'}
        </div>
      </div>
    </div>`;

    const rb = $('#reqNotifBtn');
    if (rb) {
      rb.onclick = async () => {
        const res = await Notification.requestPermission();
        toast(`Browser notifications: ${res}`, res === 'granted' ? 'ok' : 'bad');
        CRM.refresh();
      };
    }
  }

  /* ===================== 4. NOTES ===================== */
  async function renderNotes(V) {
    const st = CRM.state;
    const params = new URLSearchParams({ q: st.noteQuery, category: st.noteCategory });
    const { notes } = await api('/notes?' + params.toString());
    CRM._cache.notes = notes;
    const cats = ['all', ...new Set(notes.map(n => n.category || 'General'))];

    V.innerHTML = `<div class="fade">
      <div class="hero">
        <div><h2>Notes</h2><p>Rich-text notes, pinned references, categories, and tags</p></div>
        <span class="sp"></span>
        <button class="btn pri" data-act="addNote">${I('plus')} New Note</button>
      </div>
      <div class="card" style="margin-bottom:18px">
        <div class="toolbar">
          <div class="srch" style="width:min(320px,100%)">${I('search')}<input id="noteSearch" placeholder="Search notes, tags, content..." value="${esc(st.noteQuery)}"></div>
          <select id="noteCat" aria-label="Filter category">
            ${cats.map(c => `<option value="${esc(c)}"${st.noteCategory === c ? ' selected' : ''}>${c === 'all' ? 'All Categories' : esc(c)}</option>`).join('')}
          </select>
          <span style="flex:1"></span>
          <span class="hint">${notes.length} note${notes.length === 1 ? '' : 's'}</span>
        </div>
      </div>
      ${notes.length ? `<div class="notes-grid">
        ${notes.map(n => `<div class="card note-card${n.pinned ? ' pinned' : ''}">
          <div class="note-head">
            <h3>${esc(n.title)}</h3>
            <button class="ib" data-act="pinNote" data-id="${n.id}" title="${n.pinned ? 'Unpin' : 'Pin note'}" style="${n.pinned ? 'color:var(--acc)' : ''}">${I('pin')}</button>
            <button class="ib" data-act="editNote" data-id="${n.id}" title="Edit">${I('edit')}</button>
            <button class="ib del" data-act="deleteNote" data-id="${n.id}" title="Delete">${I('trash')}</button>
          </div>
          <div class="note-body">${n.content || '<span class="hint">Empty note</span>'}</div>
          <div class="note-tags">
            <span class="pill acc">${esc(n.category || 'General')}</span>
            ${n.source !== 'manual' ? `<span class="pill ok">via ${esc(n.source)}</span>` : ''}
            ${(n.tags || []).map(tag => `<span class="pill">#${esc(tag)}</span>`).join('')}
          </div>
          <div class="note-foot">
            <span>Updated ${fmtDateTime(n.updated_at)}</span>
            <span>Created ${fmtDateTime(n.created_at)}</span>
          </div>
        </div>`).join('')}
      </div>` : `<div class="card empty"><b>No notes saved yet</b>Create a note manually or ask your AI Assistant via text or voice.</div>`}
    </div>`;

    let tmr;
    $('#noteSearch').oninput = e => { st.noteQuery = e.target.value; clearTimeout(tmr); tmr = setTimeout(() => CRM.refresh(), 280); };
    $('#noteCat').onchange = e => { st.noteCategory = e.target.value; CRM.refresh(); };
  }

  /* ===================== 5. SCHEDULE / CALENDAR ===================== */
  async function renderSchedule(V) {
    const st = CRM.state;
    const baseDate = st.calDate || todayStr();
    st.calDate = baseDate;

    const { events, tasks } = await api('/schedule');
    CRM._cache.events = events;

    const byDate = {};
    const addItem = (d, item) => { if (d) (byDate[d] = byDate[d] || []).push(item); };
    events.forEach(e => addItem(e.start_date, { kind: 'event', ...e }));
    tasks.forEach(t => addItem(t.due_date, { kind: 'task', id: t.id, title: t.title, start_time: t.due_time || '', event_type: 'task', status: t.status }));

    let bodyHtml = '';
    if (st.calView === 'daily') {
      const items = (byDate[baseDate] || []).sort((a, b) => (a.start_time || '99:99').localeCompare(b.start_time || '99:99'));
      bodyHtml = `<div class="cb">
        <h3 style="margin-bottom:12px">${fmtDate(baseDate)}</h3>
        ${items.length ? items.map(it => `<div class="task-row">
          <div class="task-main">
            <div class="task-top">
              <span class="task-title">${esc(it.title)}</span>
              <span class="pill ${it.kind === 'task' ? '' : 'acc'}">${esc(it.event_type)}</span>
              ${statusPill(it.status)}
            </div>
            <div class="task-meta">
              <span>${I('clock')} ${esc(it.start_time || 'All day')}${it.end_time ? ' – ' + esc(it.end_time) : ''}</span>
              ${it.location ? `<span>${esc(it.location)}</span>` : ''}
            </div>
          </div>
          ${it.kind === 'event' ? `<button class="btn xs" data-act="editEvent" data-id="${it.id}">${I('edit')} Edit</button>` : `<button class="btn xs" data-act="editTask" data-id="${it.id}">${I('edit')} Task</button>`}
        </div>`).join('') : '<div class="empty"><b>Nothing scheduled for this day</b>Click “Schedule Event” to add an appointment or meeting.</div>'}
      </div>`;
    } else if (st.calView === 'weekly') {
      const [y, m, d] = baseDate.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      const monday = addDays(baseDate, -((dt.getUTCDay() + 6) % 7));
      const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
      const today = todayStr();
      bodyHtml = `<div class="cb"><div class="week-grid">
        ${days.map(day => {
          const items = (byDate[day] || []).sort((a, b) => (a.start_time || '99:99').localeCompare(b.start_time || '99:99'));
          const lbl = new Date(day + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
          return `<div class="week-col${day === today ? ' today' : ''}">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <b style="font-size:13.5px">${lbl}</b>
              <button class="ib" style="width:28px;height:28px" data-act="addEvent" data-date="${day}" title="Add event">${I('plus')}</button>
            </div>
            ${items.length ? items.map(it => `<div class="cal-chip ${esc(it.event_type)}" style="cursor:pointer" data-act="${it.kind === 'event' ? 'editEvent' : 'editTask'}" data-id="${it.id}">${it.start_time ? esc(it.start_time) + ' ' : ''}${esc(it.title)}</div>`).join('') : '<span class="hint" style="font-size:12px">Free</span>'}
          </div>`;
        }).join('')}
      </div></div>`;
    } else {
      // Monthly grid
      const [y, m] = baseDate.split('-').map(Number);
      const first = new Date(Date.UTC(y, m - 1, 1));
      const startOffset = (first.getUTCDay() + 6) % 7;
      const gridStart = addDays(`${y}-${String(m).padStart(2, '0')}-01`, -startOffset);
      const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
      const today = todayStr();
      const curYm = baseDate.slice(0, 7);

      bodyHtml = `<div class="cal-grid">
        ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(h => `<div class="cal-head">${h}</div>`).join('')}
        ${cells.map(day => {
          const items = byDate[day] || [];
          return `<div class="cal-cell${day.slice(0, 7) !== curYm ? ' other' : ''}${day === today ? ' today' : ''}" data-act="addEvent" data-date="${day}">
            <span class="cal-num">${Number(day.slice(8))}</span>
            ${items.slice(0, 3).map(it => `<div class="cal-chip ${esc(it.event_type)}" data-act="${it.kind === 'event' ? 'editEvent' : 'editTask'}" data-id="${it.id}">${it.start_time ? esc(it.start_time) + ' ' : ''}${esc(it.title)}</div>`).join('')}
            ${items.length > 3 ? `<span class="hint" style="font-size:11px">+${items.length - 3} more</span>` : ''}
          </div>`;
        }).join('')}
      </div>`;
    }

    V.innerHTML = `<div class="fade">
      <div class="hero">
        <div><h2>Smart Schedule &amp; Calendar</h2><p>Appointments, meetings, personal activities, and scheduled tasks</p></div>
        <span class="sp"></span>
        <button class="btn pri" data-act="addEvent" data-date="${baseDate}">${I('plus')} Schedule Event</button>
      </div>
      <div class="card">
        <div class="toolbar">
          <div class="chipsel">
            ${[['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']].map(([k, l]) =>
              `<button data-act="calView" data-v="${k}" class="${st.calView === k ? 'on' : ''}">${l}</button>`).join('')}
          </div>
          <span style="flex:1"></span>
          <button class="btn sm" data-act="calNav" data-dir="-1">← Prev</button>
          <input type="date" id="calDatePick" value="${baseDate}" style="width:auto;min-height:36px">
          <button class="btn sm" data-act="calNav" data-dir="0">Today</button>
          <button class="btn sm" data-act="calNav" data-dir="1">Next →</button>
        </div>
        ${bodyHtml}
      </div>
    </div>`;

    $('#calDatePick').onchange = e => { st.calDate = e.target.value; CRM.refresh(); };
  }

  /* ===================== 6. AUTOMATIC DAILY DIARY ===================== */
  async function renderDiary(V) {
    const st = CRM.state;
    const baseDate = st.diaryDate || todayStr();
    st.diaryDate = baseDate;
    const params = new URLSearchParams({ category: st.diaryCategory, q: st.diaryQuery });
    if (st.diaryView === 'daily') {
      params.set('date', baseDate);
    } else if (st.diaryView === 'weekly') {
      params.set('from', addDays(baseDate, -6));
      params.set('to', baseDate);
    } else {
      params.set('from', baseDate.slice(0, 7) + '-01');
      params.set('to', baseDate.slice(0, 7) + '-31');
    }

    const { entries } = await api('/diary?' + params.toString());
    const byDay = {};
    entries.forEach(e => (byDay[e.entry_date] = byDay[e.entry_date] || []).push(e));
    const days = Object.keys(byDay).sort().reverse();

    V.innerHTML = `<div class="fade">
      <div class="hero">
        <div><h2>Automatic Daily Diary</h2><p>Every real task, reminder, note, schedule, and AI action logged automatically</p></div>
        <span class="sp"></span>
        <button class="btn" id="btnDailySum">${I('spark')} AI Daily Summary</button>
        <button class="btn" id="btnWeeklySum">${I('spark')} AI Weekly Summary</button>
        <button class="btn pri" data-act="addManualDiary">${I('plus')} Manual Entry</button>
      </div>
      <div id="diarySummaryOut"></div>
      <div class="card">
        <div class="toolbar">
          <div class="chipsel">
            ${[['daily', 'Daily'], ['weekly', 'Weekly History'], ['monthly', 'Monthly History']].map(([k, l]) =>
              `<button data-act="diaryView" data-v="${k}" class="${st.diaryView === k ? 'on' : ''}">${l}</button>`).join('')}
          </div>
          <input type="date" id="diaryDatePick" value="${baseDate}" style="width:auto;min-height:36px">
          <select id="diaryCat" aria-label="Filter category">
            ${[['all', 'All Categories'], ['task', 'Tasks'], ['reminder', 'Reminders'], ['note', 'Notes'], ['schedule', 'Schedule'], ['ai', 'AI Actions'], ['manual', 'Manual']].map(([k, l]) =>
              `<option value="${k}"${st.diaryCategory === k ? ' selected' : ''}>${l}</option>`).join('')}
          </select>
          <span style="flex:1"></span>
          <div class="srch">${I('search')}<input id="diarySearch" placeholder="Search diary..." value="${esc(st.diaryQuery)}"></div>
        </div>
        <div>
          ${days.length ? days.map(d => `<div class="diary-day">
            <div class="diary-dh">${fmtDate(d)} <span class="pill">${byDay[d].length} event${byDay[d].length === 1 ? '' : 's'}</span></div>
            ${byDay[d].map(e => `<div class="diary-item">
              <div class="diary-time">${esc(e.entry_time)}</div>
              <div style="flex:1">
                <div style="font-weight:500">${esc(e.description)}</div>
                <div style="display:flex;gap:6px;margin-top:4px;flex-wrap:wrap">
                  <span class="pill acc">${esc(e.category)}</span>
                  <span class="pill ${e.source === 'manual' ? 'warn' : 'ok'}">${e.source === 'manual' ? 'Manually reported' : 'Auto-logged'}</span>
                </div>
              </div>
            </div>`).join('')}
          </div>`).join('') : '<div class="empty"><b>No diary entries for this period</b>Actions you take inside the CRM will appear here automatically.</div>'}
        </div>
      </div>
    </div>`;

    $('#diaryDatePick').onchange = e => { st.diaryDate = e.target.value; CRM.refresh(); };
    $('#diaryCat').onchange = e => { st.diaryCategory = e.target.value; CRM.refresh(); };
    let tmr;
    $('#diarySearch').oninput = e => { st.diaryQuery = e.target.value; clearTimeout(tmr); tmr = setTimeout(() => CRM.refresh(), 280); };

    const runSummary = async (period, btn) => {
      const orig = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span class="spin"></span> Summarizing…';
      try {
        const res = await api('/diary/summary', { method: 'POST', body: { period, date: baseDate } });
        $('#diarySummaryOut').innerHTML = `<div class="card" style="margin-bottom:18px;border-color:var(--acc)">
          <div class="ch">
            <h2>${period === 'weekly' ? 'Weekly' : 'Daily'} Summary (${esc(res.period_start)}${res.period_end !== res.period_start ? ' – ' + esc(res.period_end) : ''})</h2>
            <span class="pill ${res.aiPowered ? 'ok' : 'warn'}">${res.aiPowered ? 'Gemini AI' : 'Database Summary'}</span>
          </div>
          <div class="cb">
            <p style="margin:0 0 10px;line-height:1.6">${esc(res.summary)}</p>
            ${res.highlights?.length ? `<ul style="margin:0;padding-left:18px;color:var(--ink2)">${res.highlights.map(h => `<li style="margin-bottom:4px">${esc(h)}</li>`).join('')}</ul>` : ''}
          </div>
        </div>`;
      } catch (ex) {
        toast(ex.message, 'bad');
      } finally {
        btn.disabled = false;
        btn.innerHTML = orig;
      }
    };
    $('#btnDailySum').onclick = e => runSummary('daily', e.currentTarget);
    $('#btnWeeklySum').onclick = e => runSummary('weekly', e.currentTarget);
  }

  /* ===================== 7. AI PRODUCTIVITY ANALYSIS ===================== */
  async function renderProductivity(V) {
    const data = await api('/productivity');
    const s = data.summary;

    V.innerHTML = `<div class="fade">
      <div class="hero">
        <div><h2>AI Productivity Analysis</h2><p>Real completion trends, patterns, and AI coaching based on your database</p></div>
        <span class="sp"></span>
        <button class="btn pri" id="genDailyProd">${I('spark')} Generate Daily AI Report</button>
        <button class="btn" id="genWeeklyProd">${I('spark')} Generate Weekly AI Report</button>
      </div>

      <div class="stats">
        ${statCard('Completion Rate', s.overallCompletionRate + '%', 'chart', '#2346d8', `${s.completedTasks} of ${s.totalTasks} tasks`)}
        ${statCard('Completed Tasks', s.completedTasks, 'check', '#0d8a4e', 'Real completed records')}
        ${statCard('Pending & Overdue', s.pendingTasks + s.overdueTasks, 'alert', '#d4302a', `${s.overdueTasks} overdue`)}
        ${statCard('7-Day Activities', s.weekActivities, 'book', '#0e7490', `${s.remindersCompleted} reminders done`)}
      </div>

      <div id="prodReportOut" style="margin-top:18px"></div>

      <div class="dash-grid">
        <div class="card">
          <div class="ch"><h2>14-Day Task &amp; Activity Trend</h2></div>
          <div class="fig"><canvas id="prodTrendChart"></canvas></div>
        </div>
        <div class="card">
          <div class="ch"><h2>Saved AI Reports</h2><span class="pill">${data.savedReports.length}</span></div>
          <div class="cb">
            ${data.savedReports.length ? data.savedReports.slice(0, 4).map(r => `
              <div class="box" style="margin-bottom:10px">
                <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:6px">
                  <b>${r.report_type === 'weekly_productivity' ? 'Weekly' : 'Daily'} Report (${esc(r.period_start)})</b>
                  <span class="pill acc">Score ${esc(r.content.performance_score ?? 0)}%</span>
                </div>
                <p style="margin:0">${esc(r.content.executive_summary || '')}</p>
              </div>`).join('') : '<div class="empty"><b>No AI reports generated yet</b>Click “Generate Daily AI Report” above.</div>'}
          </div>
        </div>
      </div>
    </div>`;

    if (window.Chart && $('#prodTrendChart')) {
      const ctx = $('#prodTrendChart').getContext('2d');
      activeCharts.push(new Chart(ctx, {
        type: 'line',
        data: {
          labels: data.dailyTrend.map(d => d.date.slice(5)),
          datasets: [
            { label: 'Completed Tasks', data: data.dailyTrend.map(d => d.completed), borderColor: '#0d8a4e', backgroundColor: 'rgba(13,138,78,.12)', fill: true, tension: .3 },
            { label: 'Diary Activities', data: data.dailyTrend.map(d => d.activities), borderColor: '#2346d8', backgroundColor: 'rgba(35,70,216,.08)', fill: true, tension: .3 }
          ]
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } }, scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } } }
      }));
    }

    const gen = async (period, btn) => {
      const orig = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span class="spin"></span> Analyzing…';
      try {
        const rep = await api('/productivity/report', { method: 'POST', body: { period } });
        $('#prodReportOut').innerHTML = `<div class="card" style="border-color:var(--acc)">
          <div class="ch">
            <h2>${period === 'weekly' ? 'Weekly' : 'Daily'} Productivity Report</h2>
            <span class="pill acc">Performance Score: ${esc(rep.performance_score)}%</span>
            <span class="pill ${rep.aiPowered ? 'ok' : 'warn'}">${rep.aiPowered ? 'Gemini AI' : 'Local Analytics'}</span>
          </div>
          <div class="cb">
            <p style="margin:0 0 14px;line-height:1.6">${esc(rep.executive_summary)}</p>
            <div class="g2" style="gap:14px">
              <div class="box"><b>Suggested Priorities</b><ul>${(rep.suggested_priorities || []).map(x => `<li>${esc(x)}</li>`).join('') || '<li>No urgent priorities found.</li>'}</ul></div>
              <div class="box"><b>Recommendations for Tomorrow</b><ul>${(rep.tomorrow_recommendations || []).map(x => `<li>${esc(x)}</li>`).join('') || '<li>Keep up the momentum!</li>'}</ul></div>
            </div>
            ${rep.unfinished_task_advice?.length ? `<div class="box" style="margin-top:12px"><b>Unfinished Task Suggestions</b><ul>${rep.unfinished_task_advice.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
          </div>
        </div>`;
      } catch (ex) {
        toast(ex.message, 'bad');
      } finally {
        btn.disabled = false;
        btn.innerHTML = orig;
      }
    };
    $('#genDailyProd').onclick = e => gen('daily', e.currentTarget);
    $('#genWeeklyProd').onclick = e => gen('weekly', e.currentTarget);
  }

  /* ===================== 8. SETTINGS ===================== */
  const COLOR_PRESETS = [
    { name: 'Ultramarine', primary: '#2346d8', sideBg: '#0f1322', sideText: '#c9d0de' },
    { name: 'Emerald Slate', primary: '#0d8a4e', sideBg: '#0d1b16', sideText: '#c7ddd4' },
    { name: 'Crimson Exec', primary: '#c82829', sideBg: '#1a1114', sideText: '#dfd0d3' },
    { name: 'Violet Studio', primary: '#6d28d9', sideBg: '#161124', sideText: '#d5cde8' },
    { name: 'Ocean Teal', primary: '#0284c7', sideBg: '#0c1926', sideText: '#c7d9e8' },
    { name: 'Midnight Amber', primary: '#b45309', sideBg: '#1c150c', sideText: '#e6d8c5' }
  ];

  async function renderSettings(V) {
    const { settings } = await api('/settings');
    CRM.state.settings = settings;
    const notifPerm = ('Notification' in window) ? Notification.permission : 'unsupported';
    const authUser = CRM.auth && CRM.auth.user;
    const isSupaAuth = Boolean(CRM.auth && CRM.auth.configured && CRM.auth.supabase);
    const activeSec = CRM.state.settingsTab || 'all';
    const show = sec => activeSec === 'all' || activeSec === sec;

    const tabs = [
      ['all', 'All Sections'],
      ['general', 'General'],
      ['profile', 'Admin Profile'],
      ['branding', 'CRM Branding'],
      ['appearance', 'Appearance & Colors'],
      ['security', 'Security & Password'],
      ['email', 'Email'],
      ['ai', 'AI & Gemini']
    ];

    const curAvatar = settings.admin_avatar || CRM.initialsImg((authUser && authUser.name) || settings.user_name || 'A', settings.primary_color || '#2346d8');
    const curLogo = settings.crm_logo || '/icons/icon-192.png';

    V.innerHTML = `<div class="fade">
      <div class="hero">
        <div><h2>Admin Settings &amp; CRM Customization</h2><p>Manage profile, branding, colors, security, email, Gemini AI, and backups</p></div>
      </div>

      <div class="set-tabs" id="setTabs" role="tablist">
        ${tabs.map(([k, lbl]) => `<button type="button" class="${activeSec === k ? 'on' : ''}" data-sec="${k}">${lbl}</button>`).join('')}
      </div>

      <div class="dash-grid">
        <div class="stack-col">
          ${show('profile') ? `<div class="card">
            <div class="ch"><h2>Admin Profile</h2>${isSupaAuth ? `<span class="pill ok">Supabase Auth</span>` : `<span class="pill">Local Mode</span>`}</div>
            <form class="cb" id="profSetForm">
              <div class="img-prev-row">
                <img src="${esc(curAvatar)}" id="avPreview" class="round" alt="Admin avatar">
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  <label class="btn sm" style="cursor:pointer">${I('ul')} Upload Photo<input type="file" id="avFile" accept="image/*" hidden></label>
                  <button class="btn sm ghost" type="button" id="avRemoveBtn">Remove</button>
                </div>
              </div>
              <div class="g2">
                <label class="f"><span>Administrator Display Name</span><input name="user_name" value="${esc((authUser && authUser.name) || settings.user_name || '')}" required></label>
                <label class="f"><span>Email Address</span><input name="email" type="email" value="${esc((authUser && authUser.email) || '')}" ${isSupaAuth ? '' : 'disabled placeholder="Available in Supabase Auth mode"'}></label>
              </div>
              <p class="hint" style="margin-bottom:12px">${isSupaAuth ? 'Changing your email sends a confirmation link to the new address via Supabase Auth.' : 'Connect Supabase Auth to manage email login.'}</p>
              <button class="btn pri" type="submit" id="saveProfBtn">${I('check')} Save Admin Profile</button>
            </form>
          </div>` : ''}

          ${show('branding') ? `<div class="card">
            <div class="ch"><h2>CRM Branding</h2></div>
            <form class="cb" id="brandSetForm">
              <div class="img-prev-row">
                <img src="${esc(curLogo)}" id="logoPreview" alt="CRM logo">
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  <label class="btn sm" style="cursor:pointer">${I('ul')} Upload CRM Logo<input type="file" id="logoFile" accept="image/*" hidden></label>
                  <button class="btn sm ghost" type="button" id="logoResetBtn">Reset Default</button>
                </div>
              </div>
              <label class="f"><span>CRM Application Name</span><input name="crm_name" maxlength="50" value="${esc(settings.crm_name || 'MA Personal CRM')}" required></label>
              <p class="hint" style="margin-bottom:12px">Updates browser tab title, sidebar, login screen, and app icon permanently.</p>
              <button class="btn pri" type="submit">${I('check')} Save Branding</button>
            </form>
          </div>` : ''}

          ${show('appearance') ? `<div class="card">
            <div class="ch"><h2>Appearance &amp; Colors</h2><span class="pill acc">Live Preview</span></div>
            <form class="cb" id="appearSetForm">
              <div style="font-size:13px;font-weight:600;color:var(--ink2);margin-bottom:8px">Preset Themes</div>
              <div class="preset-grid">
                ${COLOR_PRESETS.map((p, i) => `<button type="button" class="preset-btn" data-preset="${i}"><span class="preset-dots"><i style="background:${p.primary}"></i><i style="background:${p.sideBg}"></i></span><span>${p.name}</span></button>`).join('')}
              </div>
              <div class="g3">
                <label class="f"><span>Primary / Accent Color</span><div class="color-field"><input type="color" name="primary_color" value="${esc(settings.primary_color || '#2346d8')}"><input type="text" id="pcHex" value="${esc(settings.primary_color || '#2346d8')}" readonly></div></label>
                <label class="f"><span>Sidebar Background</span><div class="color-field"><input type="color" name="sidebar_bg" value="${esc(settings.sidebar_bg || '#0f1322')}"><input type="text" id="sbHex" value="${esc(settings.sidebar_bg || '#0f1322')}" readonly></div></label>
                <label class="f"><span>Sidebar Text</span><div class="color-field"><input type="color" name="sidebar_text" value="${esc(settings.sidebar_text || '#c9d0de')}"><input type="text" id="stHex" value="${esc(settings.sidebar_text || '#c9d0de')}" readonly></div></label>
              </div>
              <label class="f"><span>Color Mode</span><select name="theme">
                <option value="light"${settings.theme !== 'dark' ? ' selected' : ''}>Light Mode</option>
                <option value="dark"${settings.theme === 'dark' ? ' selected' : ''}>Dark Mode</option>
              </select></label>
              <div style="display:flex;gap:10px;flex-wrap:wrap">
                <button class="btn pri" type="submit">${I('check')} Save Appearance</button>
                <button class="btn" type="button" id="resetAppearBtn">Reset Preview</button>
              </div>
            </form>
          </div>` : ''}

          ${show('general') ? `<div class="card">
            <div class="ch"><h2>General Settings, Voice &amp; Backup</h2></div>
            <form class="cb" id="genSetForm">
              <div class="g2">
                <label class="f"><span>Timezone</span><select name="timezone">
                  ${['Asia/Karachi', 'UTC', 'Asia/Dubai', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Kolkata', 'Asia/Riyadh'].map(tz =>
                    `<option value="${tz}"${settings.timezone === tz ? ' selected' : ''}>${tz}</option>`).join('')}
                </select></label>
                <label class="f"><span>AI Language Preference</span><select name="language">
                  <option value="auto"${settings.language === 'auto' ? ' selected' : ''}>Auto-detect (English / Urdu / Roman Urdu)</option>
                  <option value="en"${settings.language === 'en' ? ' selected' : ''}>English</option>
                  <option value="ur"${settings.language === 'ur' ? ' selected' : ''}>Urdu (اردو)</option>
                  <option value="roman_ur"${settings.language === 'roman_ur' ? ' selected' : ''}>Roman Urdu</option>
                </select></label>
              </div>
              <label class="sw"><input type="checkbox" name="notifications_enabled"${settings.notifications_enabled !== 'false' ? ' checked' : ''}><span class="tg"></span><span class="tx">Browser Push Notifications (${esc(notifPerm)})</span></label>
              <label class="sw"><input type="checkbox" name="sound_enabled"${settings.sound_enabled !== 'false' ? ' checked' : ''}><span class="tg"></span><span class="tx">Reminder Sound Chime</span></label>
              <label class="sw"><input type="checkbox" name="voice_auto_speak"${settings.voice_auto_speak !== 'false' ? ' checked' : ''}><span class="tg"></span><span class="tx">Speak AI Replies Aloud (Text-to-Speech)</span></label>
              <div class="g2" style="margin-top:10px">
                <label class="f"><span>Voice Recognition Language</span><select name="voice_lang">
                  <option value="en-US"${settings.voice_lang === 'en-US' ? ' selected' : ''}>English (en-US)</option>
                  <option value="ur-PK"${settings.voice_lang === 'ur-PK' ? ' selected' : ''}>Urdu / Roman Urdu (ur-PK)</option>
                  <option value="en-GB"${settings.voice_lang === 'en-GB' ? ' selected' : ''}>English UK (en-GB)</option>
                </select></label>
                <label class="f"><span>Speech Rate</span><input type="number" step="0.1" min="0.6" max="1.6" name="voice_rate" value="${esc(settings.voice_rate || '1.0')}"></label>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
                <button class="btn pri" type="submit">${I('check')} Save General Settings</button>
                <button class="btn" type="button" id="testSoundBtn">${I('vol')} Test Chime</button>
                ${notifPerm !== 'granted' && notifPerm !== 'unsupported' ? `<button class="btn" type="button" id="askNotifBtn">${I('bell')} Request Permission</button>` : ''}
              </div>
              <div style="display:flex;gap:10px;flex-wrap:wrap;padding-top:12px;border-top:1px solid var(--line2)">
                <button class="btn" type="button" id="exportBackupBtn">${I('dl')} Export Backup (JSON)</button>
                <label class="btn" style="cursor:pointer">${I('ul')} Restore Backup<input type="file" id="restoreFile" accept="application/json" hidden></label>
              </div>
            </form>
          </div>` : ''}
        </div>

        <div class="stack-col">
          ${show('security') ? `<div class="card">
            <div class="ch"><h2>Security &amp; Password</h2></div>
            <form class="cb" id="pwSetForm">
              ${isSupaAuth ? `
                <label class="f"><span>Current Password</span><input type="password" name="current_pw" autocomplete="current-password" placeholder="Required to confirm it's you" required></label>
                <div class="g2">
                  <label class="f"><span>New Password</span><input type="password" name="new_pw" minlength="6" autocomplete="new-password" required></label>
                  <label class="f"><span>Confirm New Password</span><input type="password" name="confirm_pw" minlength="6" autocomplete="new-password" required></label>
                </div>
                <p class="err" id="pwSetErr" style="margin-bottom:10px"></p>
                <div style="display:flex;gap:10px;flex-wrap:wrap">
                  <button class="btn pri" type="submit" id="savePwBtn">${I('check')} Change Password</button>
                  <button class="btn" type="button" id="sendResetEmailBtn">Send Reset Email</button>
                  <button class="btn danger" type="button" data-act="logout">Sign Out</button>
                </div>
              ` : `<p class="hint">Password management is handled by Supabase Auth when Supabase is configured.</p>`}
            </form>
          </div>` : ''}

          ${show('email') ? `<div class="card">
            <div class="ch">
              <h2>Email Configuration (SMTP)</h2>
              <span class="pill ${settings.email_configured ? 'ok' : 'warn'}">${settings.email_configured ? 'Configured (' + esc(settings.email_user_masked) + ')' : 'Not configured'}</span>
            </div>
            <div class="cb" style="display:grid;gap:12px">
              <p class="hint">Reads <code>EMAIL_USER</code> and <code>EMAIL_PASSWORD</code> securely from server environment variables (never exposed to the browser).</p>
              <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
                <input type="email" id="testEmailTo" placeholder="Recipient email (defaults to your account email)" style="flex:1;min-width:200px">
                <button class="btn pri" type="button" id="testEmailBtn">${I('check')} Send Test Email</button>
              </div>
              <p class="hint" id="testEmailOut"></p>
            </div>
          </div>` : ''}

          ${show('ai') ? `<div class="card">
            <div class="ch">
              <h2>AI &amp; Gemini Configuration</h2>
              <span class="pill ${settings.gemini_configured ? 'ok' : 'warn'}">${settings.gemini_configured ? 'Configured (' + esc(settings.gemini_key_masked) + ')' : 'Not configured'}</span>
            </div>
            <form class="cb" id="aiSetForm">
              <label class="f">
                <span>Gemini API Key <i>· saved securely on server (never in browser localStorage)</i></span>
                <input type="password" name="gemini_api_key" placeholder="${settings.gemini_configured ? 'Leave blank to keep existing key' : 'Paste your AIza... Gemini API key'}">
              </label>
              <label class="f">
                <span>Gemini Model</span>
                <select name="gemini_model">
                  ${['gemini-3.5-flash-lite', 'gemini-2.5-pro'].map(m => `<option value="${m}"${(settings.gemini_model === m || (m === 'gemini-3.5-flash-lite' && (!settings.gemini_model || settings.gemini_model === 'gemini-2.5-flash' || settings.gemini_model === 'gemini-2.0-flash'))) ? ' selected' : ''}>${m}</option>`).join('')}
                </select>
              </label>
              <div style="display:flex;gap:10px;flex-wrap:wrap">
                <button class="btn pri" type="submit">${I('check')} Save AI Config</button>
                <button class="btn" type="button" id="testAiBtn">${I('spark')} Test Gemini Connection</button>
              </div>
              <p class="hint" id="testAiOut" style="margin-top:10px"></p>
            </form>
          </div>` : ''}
        </div>
      </div>
    </div>`;

    $('#setTabs').onclick = e => {
      const b = e.target.closest('[data-sec]');
      if (!b) return;
      CRM.state.settingsTab = b.dataset.sec;
      CRM.refresh();
    };

    /* ---- Admin Profile ---- */
    if ($('#profSetForm')) {
      let pendingAvatar = settings.admin_avatar || '';
      $('#avFile').onchange = async e => {
        try {
          pendingAvatar = await CRM.resizeImageFile(e.target.files[0], 256, 'image/jpeg', 0.85);
          $('#avPreview').src = pendingAvatar;
        } catch (ex) { toast(ex.message, 'bad'); }
      };
      $('#avRemoveBtn').onclick = () => {
        pendingAvatar = '';
        $('#avPreview').src = CRM.initialsImg((authUser && authUser.name) || settings.user_name || 'A', settings.primary_color || '#2346d8');
      };
      $('#profSetForm').onsubmit = async e => {
        e.preventDefault();
        const F = e.currentTarget, btn = $('#saveProfBtn');
        const newName = F.user_name.value.trim();
        const newEmail = F.email ? F.email.value.trim() : '';
        if (!newName) { toast('Display name is required', 'bad'); return; }
        btn.disabled = true;
        try {
          if (isSupaAuth) {
            const upd = { data: { full_name: newName } };
            const emailChanged = newEmail && authUser && newEmail.toLowerCase() !== authUser.email.toLowerCase();
            if (emailChanged) upd.email = newEmail;
            const { data, error } = await CRM.auth.supabase.auth.updateUser(upd);
            if (error) throw error;
            if (data && data.user) CRM.auth.user.name = newName;
            if (emailChanged) toast('Confirmation link sent to your new email address.', 'ok');
          }
          const res = await api('/settings', { method: 'PUT', body: { user_name: newName, admin_avatar: pendingAvatar } });
          CRM.state.settings = res.settings;
          CRM.applyThemeAndBrand();
          toast('Admin profile updated', 'ok');
          CRM.refresh();
        } catch (ex) {
          toast(ex.message, 'bad');
          btn.disabled = false;
        }
      };
    }

    /* ---- CRM Branding ---- */
    if ($('#brandSetForm')) {
      let pendingLogo = settings.crm_logo || '';
      $('#logoFile').onchange = async e => {
        try {
          pendingLogo = await CRM.resizeImageFile(e.target.files[0], 256, 'image/png', 0.92);
          $('#logoPreview').src = pendingLogo;
        } catch (ex) { toast(ex.message, 'bad'); }
      };
      $('#logoResetBtn').onclick = () => {
        pendingLogo = '';
        $('#logoPreview').src = '/icons/icon-192.png';
      };
      $('#brandSetForm').onsubmit = async e => {
        e.preventDefault();
        const name = e.currentTarget.crm_name.value.trim();
        if (name.length < 2) { toast('CRM name must be at least 2 characters', 'bad'); return; }
        const res = await api('/settings', { method: 'PUT', body: { crm_name: name, crm_logo: pendingLogo } });
        CRM.state.settings = res.settings;
        CRM.applyThemeAndBrand();
        toast('CRM branding saved', 'ok');
        CRM.refresh();
      };
    }

    /* ---- Appearance & Colors (Live Preview) ---- */
    if ($('#appearSetForm')) {
      const AF = $('#appearSetForm');
      const livePreview = () => {
        $('#pcHex').value = AF.primary_color.value;
        $('#sbHex').value = AF.sidebar_bg.value;
        $('#stHex').value = AF.sidebar_text.value;
        CRM.applyThemeAndBrand({
          primary_color: AF.primary_color.value,
          sidebar_bg: AF.sidebar_bg.value,
          sidebar_text: AF.sidebar_text.value,
          theme: AF.theme.value
        });
      };
      AF.primary_color.oninput = livePreview;
      AF.sidebar_bg.oninput = livePreview;
      AF.sidebar_text.oninput = livePreview;
      AF.theme.onchange = livePreview;
      AF.querySelectorAll('[data-preset]').forEach(b => {
        b.onclick = () => {
          const p = COLOR_PRESETS[Number(b.dataset.preset)];
          if (!p) return;
          AF.primary_color.value = p.primary;
          AF.sidebar_bg.value = p.sideBg;
          AF.sidebar_text.value = p.sideText;
          livePreview();
        };
      });
      $('#resetAppearBtn').onclick = () => {
        CRM.applyThemeAndBrand();
        CRM.refresh();
      };
      AF.onsubmit = async e => {
        e.preventDefault();
        const res = await api('/settings', {
          method: 'PUT',
          body: {
            primary_color: AF.primary_color.value,
            sidebar_bg: AF.sidebar_bg.value,
            sidebar_text: AF.sidebar_text.value,
            theme: AF.theme.value
          }
        });
        CRM.state.settings = res.settings;
        CRM.applyThemeAndBrand();
        toast('Appearance saved permanently', 'ok');
      };
    }

    /* ---- Security & Password ---- */
    if ($('#pwSetForm') && isSupaAuth) {
      $('#pwSetForm').onsubmit = async e => {
        e.preventDefault();
        const F = e.currentTarget, err = $('#pwSetErr'), btn = $('#savePwBtn');
        err.textContent = '';
        if (F.new_pw.value.length < 6) { err.textContent = 'New password must be at least 6 characters.'; return; }
        if (F.new_pw.value !== F.confirm_pw.value) { err.textContent = 'New passwords do not match.'; return; }
        btn.disabled = true;
        try {
          const { error: verErr } = await CRM.auth.supabase.auth.signInWithPassword({
            email: authUser.email,
            password: F.current_pw.value
          });
          if (verErr) throw new Error('Current password is incorrect.');
          const { error: updErr } = await CRM.auth.supabase.auth.updateUser({ password: F.new_pw.value });
          if (updErr) throw updErr;
          F.reset();
          toast('Password updated securely!', 'ok');
        } catch (ex) {
          err.textContent = ex.message || 'Could not update password.';
        } finally {
          btn.disabled = false;
        }
      };
      $('#sendResetEmailBtn').onclick = async () => {
        try {
          const { error } = await CRM.auth.supabase.auth.resetPasswordForEmail(authUser.email, { redirectTo: window.location.origin });
          if (error) throw error;
          toast('Password reset email sent to ' + authUser.email, 'ok');
        } catch (ex) {
          toast(ex.message, 'bad');
        }
      };
    }

    /* ---- AI & Gemini ---- */
    if ($('#aiSetForm')) {
      $('#aiSetForm').onsubmit = async e => {
        e.preventDefault();
        const F = e.currentTarget;
        const body = { gemini_model: F.gemini_model.value };
        if (F.gemini_api_key.value.trim()) body.gemini_api_key = F.gemini_api_key.value.trim();
        const res = await api('/settings', { method: 'PUT', body });
        CRM.state.settings = res.settings;
        toast('Gemini settings saved securely on server', 'ok');
        CRM.refresh();
      };
      $('#testAiBtn').onclick = async e => {
        const btn = e.currentTarget, out = $('#testAiOut');
        btn.disabled = true;
        out.textContent = 'Testing connection to Gemini API…';
        try {
          const r = await api('/ai/test', { method: 'POST' });
          out.innerHTML = `<span style="color:var(--ok);font-weight:600">Connected! Model: ${esc(r.model)} · Latency: ${r.latencyMs}ms · Reply: "${esc(r.reply)}"</span>`;
          toast('Gemini API connected!', 'ok');
        } catch (ex) {
          out.innerHTML = `<span style="color:var(--bad);font-weight:600">Connection failed: ${esc(ex.message)}</span>`;
          toast(ex.message, 'bad');
        } finally {
          btn.disabled = false;
        }
      };
    }

    /* ---- General, Notifications, Email & Backup ---- */
    if ($('#genSetForm')) {
      $('#genSetForm').onsubmit = async e => {
        e.preventDefault();
        const F = e.currentTarget;
        const res = await api('/settings', {
          method: 'PUT',
          body: {
            timezone: F.timezone.value,
            language: F.language.value,
            notifications_enabled: String(F.notifications_enabled.checked),
            sound_enabled: String(F.sound_enabled.checked),
            voice_auto_speak: String(F.voice_auto_speak.checked),
            voice_lang: F.voice_lang.value,
            voice_rate: F.voice_rate.value
          }
        });
        CRM.state.settings = res.settings;
        CRM.applyThemeAndBrand();
        toast('General settings saved', 'ok');
        CRM.refresh();
      };
      $('#testSoundBtn').onclick = () => { CRM.playNotificationSound(); toast('Notification chime played', 'ok'); };
      const askBtn = $('#askNotifBtn');
      if (askBtn) {
        askBtn.onclick = async () => {
          const perm = await Notification.requestPermission();
          toast(`Notification permission: ${perm}`, perm === 'granted' ? 'ok' : 'bad');
          CRM.refresh();
        };
      }
      $('#exportBackupBtn').onclick = async () => {
        try {
          const data = await api('/export');
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `personal-crm-backup-${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        } catch (ex) {
          toast('Export failed: ' + ex.message, 'bad');
        }
      };
      $('#restoreFile').onchange = async e => {
        const file = e.target.files[0];
        if (!file) return;
        if (!await CRM.confirmBox('Restoring a backup will replace all current tasks, reminders, notes, schedule, and diary entries. Continue?', { ok: 'Restore Backup' })) {
          e.target.value = '';
          return;
        }
        try {
          const txt = await file.text();
          const json = JSON.parse(txt);
          await api('/restore', { method: 'POST', body: json });
          toast('Backup restored successfully', 'ok');
          CRM.refresh();
        } catch (ex) {
          toast('Restore failed: ' + ex.message, 'bad');
        }
      };
    }

    if ($('#testEmailBtn')) {
      $('#testEmailBtn').onclick = async e => {
        const btn = e.currentTarget, out = $('#testEmailOut');
        const to = ($('#testEmailTo')?.value || '').trim();
        btn.disabled = true;
        out.textContent = 'Sending test email…';
        try {
          const r = await api('/email/test', { method: 'POST', body: to ? { to } : {} });
          out.innerHTML = `<span style="color:var(--ok);font-weight:600">Test email sent to ${esc(r.to)}!</span>`;
          toast('Test email sent!', 'ok');
        } catch (ex) {
          out.innerHTML = `<span style="color:var(--bad);font-weight:600">${esc(ex.message)}</span>`;
          toast(ex.message, 'bad');
        } finally {
          btn.disabled = false;
        }
      };
    }
  }

  Object.assign(window.CRM, {
    destroyCharts,
    renderDashboard,
    renderTasks,
    renderReminders,
    renderNotes,
    renderSchedule,
    renderDiary,
    renderProductivity,
    renderSettings
  });
})();
