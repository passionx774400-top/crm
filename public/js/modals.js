'use strict';

(function () {
  const { $, esc, I, api, todayStr, addDays, modal, toast } = window.CRM;

  /* ===================== TASK MODAL ===================== */
  function openTaskModal(task = null) {
    const isEdit = Boolean(task);
    const t = task || {
      title: '', description: '', due_date: todayStr(), due_time: '',
      priority: 'medium', category: 'Work', status: 'pending', notes: ''
    };
    modal({
      title: isEdit ? 'Edit Task' : 'New Task',
      body: `<form id="taskForm" novalidate>
        <label class="f"><span>Task Title *</span><input name="title" value="${esc(t.title)}" placeholder="e.g. Finish client presentation" required></label>
        <label class="f"><span>Description</span><textarea name="description" placeholder="Details about this task...">${esc(t.description)}</textarea></label>
        <div class="g2">
          <label class="f"><span>Due Date</span><input type="date" name="due_date" value="${esc(t.due_date)}"></label>
          <label class="f"><span>Due Time</span><input type="time" name="due_time" value="${esc(t.due_time)}"></label>
        </div>
        <div class="g3">
          <label class="f"><span>Priority</span><select name="priority">
            <option value="high"${t.priority === 'high' ? ' selected' : ''}>High</option>
            <option value="medium"${t.priority === 'medium' ? ' selected' : ''}>Medium</option>
            <option value="low"${t.priority === 'low' ? ' selected' : ''}>Low</option>
          </select></label>
          <label class="f"><span>Category</span><input name="category" value="${esc(t.category || 'General')}" placeholder="Work, Personal..."></label>
          <label class="f"><span>Status</span><select name="status">
            <option value="pending"${t.status === 'pending' ? ' selected' : ''}>Pending</option>
            <option value="in_progress"${t.status === 'in_progress' ? ' selected' : ''}>In Progress</option>
            <option value="completed"${t.status === 'completed' ? ' selected' : ''}>Completed</option>
            <option value="overdue"${t.status === 'overdue' ? ' selected' : ''}>Overdue</option>
            <option value="cancelled"${t.status === 'cancelled' ? ' selected' : ''}>Cancelled</option>
          </select></label>
        </div>
        <label class="f"><span>Optional Notes</span><textarea name="notes" style="min-height:60px" placeholder="Extra notes or links...">${esc(t.notes)}</textarea></label>
        ${!isEdit ? `<label class="sw"><input type="checkbox" name="create_reminder" checked><span class="tg"></span><span class="tx">Also create a reminder for this task's due time</span></label>` : ''}
        <p class="err" id="tErr"></p>
      </form>`,
      foot: `<button class="btn ghost" data-x>Cancel</button><button class="btn pri" type="submit" form="taskForm">${I('check')} ${isEdit ? 'Save Changes' : 'Create Task'}</button>`,
      onMount: w => {
        const F = $('#taskForm', w);
        setTimeout(() => F.title.focus(), 50);
        F.onsubmit = async e => {
          e.preventDefault();
          const err = $('#tErr', w);
          err.textContent = '';
          const payload = {
            title: F.title.value.trim(),
            description: F.description.value.trim(),
            due_date: F.due_date.value,
            due_time: F.due_time.value,
            priority: F.priority.value,
            category: F.category.value.trim() || 'General',
            status: F.status.value,
            notes: F.notes.value.trim(),
            create_reminder: F.create_reminder ? F.create_reminder.checked : false
          };
          if (!payload.title) return (err.textContent = 'Please enter a task title.');
          try {
            if (isEdit) {
              await api(`/tasks/${t.id}`, { method: 'PUT', body: payload });
              toast('Task updated', 'ok');
            } else {
              await api('/tasks', { method: 'POST', body: payload });
              toast('Task created', 'ok');
            }
            w.close();
            CRM.refresh();
          } catch (ex) {
            err.textContent = ex.message;
          }
        };
      }
    });
  }

  /* ===================== SNOOZE MODAL (Task or Reminder) ===================== */
  function openSnoozeModal(kind, item) {
    const endpoint = kind === 'task' ? `/tasks/${item.id}/snooze` : `/reminders/${item.id}/snooze`;
    const tomorrow9 = () => {
      const d = addDays(todayStr(), 1);
      return new Date(`${d}T09:00:00`).toISOString();
    };
    modal({
      title: `Snooze ${kind === 'task' ? 'Task' : 'Reminder'}`,
      body: `<p class="hint" style="margin-bottom:14px">Postpone <b>${esc(item.title)}</b> to a more convenient time:</p>
        <div class="g2" style="gap:10px;margin-bottom:14px">
          <button class="btn" type="button" data-snz="15">${I('clock')} +15 minutes</button>
          <button class="btn" type="button" data-snz="30">${I('clock')} +30 minutes</button>
          <button class="btn" type="button" data-snz="60">${I('clock')} +1 hour</button>
          <button class="btn" type="button" data-snz="180">${I('clock')} +3 hours</button>
          <button class="btn" type="button" data-snz="tomorrow" style="grid-column:1/-1">${I('cal')} Tomorrow at 9:00 AM</button>
        </div>
        <div class="box">
          <b style="display:block;margin-bottom:8px">Or choose custom time</b>
          <div class="g2">
            <label class="f" style="margin:0"><span>Date</span><input type="date" id="snzDate" value="${todayStr()}"></label>
            <label class="f" style="margin:0"><span>Time</span><input type="time" id="snzTime" value="18:00"></label>
          </div>
          <button class="btn pri sm" type="button" id="snzCustom" style="margin-top:10px;width:100%">Apply Custom Snooze</button>
        </div>
        <p class="err" id="snzErr"></p>`,
      foot: `<button class="btn ghost" data-x>Cancel</button>`,
      onMount: w => {
        const run = async payload => {
          try {
            await api(endpoint, { method: 'POST', body: payload });
            toast('Snoozed successfully', 'ok');
            w.close();
            CRM.refresh();
          } catch (ex) {
            $('#snzErr', w).textContent = ex.message;
          }
        };
        w.querySelectorAll('[data-snz]').forEach(btn => {
          btn.onclick = () => {
            const v = btn.dataset.snz;
            if (v === 'tomorrow') run({ until_iso: tomorrow9() });
            else run({ minutes: Number(v) });
          };
        });
        $('#snzCustom', w).onclick = () => {
          const d = $('#snzDate', w).value;
          const tm = $('#snzTime', w).value;
          if (!d || !tm) return ($('#snzErr', w).textContent = 'Select date and time.');
          run({ until_iso: new Date(`${d}T${tm}:00`).toISOString() });
        };
      }
    });
  }

  /* ===================== RESCHEDULE TASK MODAL ===================== */
  function openRescheduleTaskModal(task) {
    modal({
      title: 'Reschedule Task',
      body: `<form id="rsForm">
        <p class="hint" style="margin-bottom:12px">Choose a new date and time for <b>${esc(task.title)}</b>.</p>
        <div class="g2">
          <label class="f"><span>New Due Date *</span><input type="date" name="due_date" value="${esc(task.due_date || todayStr())}" required></label>
          <label class="f"><span>New Due Time</span><input type="time" name="due_time" value="${esc(task.due_time || '09:00')}"></label>
        </div>
        <p class="err" id="rsErr"></p>
      </form>`,
      foot: `<button class="btn ghost" data-x>Cancel</button><button class="btn pri" type="submit" form="rsForm">${I('cal')} Reschedule</button>`,
      onMount: w => {
        const F = $('#rsForm', w);
        F.onsubmit = async e => {
          e.preventDefault();
          try {
            await api(`/tasks/${task.id}/reschedule`, {
              method: 'POST',
              body: { due_date: F.due_date.value, due_time: F.due_time.value }
            });
            toast('Task rescheduled', 'ok');
            w.close();
            CRM.refresh();
          } catch (ex) {
            $('#rsErr', w).textContent = ex.message;
          }
        };
      }
    });
  }

  /* ===================== REMINDER MODAL ===================== */
  function openReminderModal(rem = null) {
    const isEdit = Boolean(rem);
    const r = rem || {
      title: '', description: '', date: todayStr(), time: '09:00',
      recurrence: 'none', recurrence_interval: 1, recurrence_days: '[]', sound_enabled: 1
    };
    let selDays = [];
    try { selDays = Array.isArray(r.recurrence_days) ? r.recurrence_days : JSON.parse(r.recurrence_days || '[]'); } catch {}

    modal({
      title: isEdit ? 'Edit Reminder' : 'New Reminder',
      body: `<form id="remForm" novalidate>
        <label class="f"><span>Reminder Title *</span><input name="title" value="${esc(r.title)}" placeholder="e.g. Call client about proposal" required></label>
        <label class="f"><span>Description</span><textarea name="description" style="min-height:66px" placeholder="Optional details...">${esc(r.description)}</textarea></label>
        <div class="g2">
          <label class="f"><span>Date *</span><input type="date" name="date" value="${esc(r.date)}" required></label>
          <label class="f"><span>Time *</span><input type="time" name="time" value="${esc(r.time)}" required></label>
        </div>
        <div class="g2">
          <label class="f"><span>Recurrence</span><select name="recurrence" id="remRec">
            <option value="none"${r.recurrence === 'none' ? ' selected' : ''}>One-time</option>
            <option value="daily"${r.recurrence === 'daily' ? ' selected' : ''}>Daily</option>
            <option value="weekly"${r.recurrence === 'weekly' ? ' selected' : ''}>Weekly</option>
            <option value="monthly"${r.recurrence === 'monthly' ? ' selected' : ''}>Monthly</option>
            <option value="custom"${r.recurrence === 'custom' ? ' selected' : ''}>Custom schedule</option>
          </select></label>
          <label class="f" id="remIntWrap"><span>Repeat Every</span><input type="number" name="recurrence_interval" min="1" max="365" value="${esc(r.recurrence_interval || 1)}"></label>
        </div>
        <div id="remDaysWrap" class="f" ${r.recurrence === 'custom' ? '' : 'hidden'}>
          <span>Custom Weekdays</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => `
              <label class="pill" style="cursor:pointer;padding:6px 10px">
                <input type="checkbox" name="rdays" value="${i}" style="width:auto;min-height:0;margin:0" ${selDays.includes(i) ? 'checked' : ''}> ${d}
              </label>`).join('')}
          </div>
        </div>
        <label class="sw"><input type="checkbox" name="sound_enabled"${r.sound_enabled ? ' checked' : ''}><span class="tg"></span><span class="tx">Play sound chime when reminder triggers</span></label>
        <p class="err" id="rErr"></p>
      </form>`,
      foot: `<button class="btn ghost" data-x>Cancel</button><button class="btn pri" type="submit" form="remForm">${I('bell')} ${isEdit ? 'Save Reminder' : 'Create Reminder'}</button>`,
      onMount: w => {
        const F = $('#remForm', w);
        const rec = $('#remRec', w);
        const toggleCustom = () => {
          $('#remDaysWrap', w).hidden = rec.value !== 'custom';
          $('#remIntWrap', w).hidden = rec.value === 'none';
        };
        toggleCustom();
        rec.onchange = toggleCustom;
        F.onsubmit = async e => {
          e.preventDefault();
          const err = $('#rErr', w);
          err.textContent = '';
          const days = [...w.querySelectorAll('input[name=rdays]:checked')].map(el => Number(el.value));
          const payload = {
            title: F.title.value.trim(),
            description: F.description.value.trim(),
            date: F.date.value,
            time: F.time.value,
            recurrence: F.recurrence.value,
            recurrence_interval: Number(F.recurrence_interval.value) || 1,
            recurrence_days: days,
            sound_enabled: F.sound_enabled.checked
          };
          if (!payload.title || !payload.date || !payload.time) {
            return (err.textContent = 'Title, date, and time are required.');
          }
          try {
            if (isEdit) {
              await api(`/reminders/${r.id}`, { method: 'PUT', body: payload });
              toast('Reminder updated', 'ok');
            } else {
              await api('/reminders', { method: 'POST', body: payload });
              toast('Reminder created', 'ok');
            }
            w.close();
            CRM.refresh();
          } catch (ex) {
            err.textContent = ex.message;
          }
        };
      }
    });
  }

  /* ===================== NOTE MODAL (with Rich Text Toolbar) ===================== */
  function openNoteModal(note = null) {
    const isEdit = Boolean(note);
    const n = note || { title: '', content: '', category: 'General', tags: [], pinned: false };
    modal({
      title: isEdit ? 'Edit Note' : 'New Note',
      wide: true,
      body: `<form id="noteForm" novalidate>
        <label class="f"><span>Note Title *</span><input name="title" value="${esc(n.title)}" placeholder="e.g. Client Meeting Notes" required></label>
        <div class="g2">
          <label class="f"><span>Category</span><input name="category" value="${esc(n.category || 'General')}" placeholder="Work, Meeting, Personal..."></label>
          <label class="f"><span>Tags <i>· comma-separated</i></span><input name="tags" value="${esc((n.tags || []).join(', '))}" placeholder="project, urgent, ideas"></label>
        </div>
        <div class="f">
          <span>Content</span>
          <div class="rte-bar">
            <button type="button" data-cmd="bold" title="Bold"><b>B</b></button>
            <button type="button" data-cmd="italic" title="Italic"><i>I</i></button>
            <button type="button" data-cmd="underline" title="Underline"><u>U</u></button>
            <button type="button" data-cmd="insertUnorderedList" title="Bullet List">• List</button>
            <button type="button" data-cmd="insertOrderedList" title="Numbered List">1. List</button>
            <button type="button" data-cmd="formatBlock" data-val="H3" title="Heading">H3</button>
            <button type="button" data-cmd="formatBlock" data-val="BLOCKQUOTE" title="Quote">“ ”</button>
          </div>
          <div class="rte-ed" id="noteEditor" contenteditable="true">${n.content || ''}</div>
        </div>
        <label class="sw"><input type="checkbox" name="pinned"${n.pinned ? ' checked' : ''}><span class="tg"></span><span class="tx">Pin this note to the top</span></label>
        <p class="err" id="nErr"></p>
      </form>`,
      foot: `<button class="btn ghost" data-x>Cancel</button><button class="btn pri" type="submit" form="noteForm">${I('check')} ${isEdit ? 'Save Note' : 'Create Note'}</button>`,
      onMount: w => {
        const F = $('#noteForm', w);
        const ed = $('#noteEditor', w);
        w.querySelectorAll('.rte-bar button').forEach(btn => {
          btn.onclick = () => {
            ed.focus();
            document.execCommand(btn.dataset.cmd, false, btn.dataset.val || null);
          };
        });
        F.onsubmit = async e => {
          e.preventDefault();
          const err = $('#nErr', w);
          err.textContent = '';
          const payload = {
            title: F.title.value.trim(),
            content: ed.innerHTML,
            category: F.category.value.trim() || 'General',
            tags: F.tags.value.split(',').map(s => s.trim()).filter(Boolean),
            pinned: F.pinned.checked
          };
          if (!payload.title) return (err.textContent = 'Note title is required.');
          try {
            if (isEdit) {
              await api(`/notes/${n.id}`, { method: 'PUT', body: payload });
              toast('Note updated', 'ok');
            } else {
              await api('/notes', { method: 'POST', body: payload });
              toast('Note saved', 'ok');
            }
            w.close();
            CRM.refresh();
          } catch (ex) {
            err.textContent = ex.message;
          }
        };
      }
    });
  }

  /* ===================== SCHEDULE EVENT MODAL ===================== */
  function openEventModal(ev = null, preDate = '') {
    const isEdit = Boolean(ev);
    const e0 = ev || {
      title: '', description: '', event_type: 'appointment',
      start_date: preDate || todayStr(), start_time: '10:00', end_time: '11:00',
      location: '', reminder_minutes: 15, status: 'scheduled'
    };
    modal({
      title: isEdit ? 'Edit Schedule Event' : 'Schedule Event',
      body: `<form id="evForm" novalidate>
        <label class="f"><span>Event Title *</span><input name="title" value="${esc(e0.title)}" placeholder="e.g. Project Sync Meeting" required></label>
        <div class="g2">
          <label class="f"><span>Type</span><select name="event_type">
            <option value="appointment"${e0.event_type === 'appointment' ? ' selected' : ''}>Appointment</option>
            <option value="meeting"${e0.event_type === 'meeting' ? ' selected' : ''}>Meeting</option>
            <option value="personal"${e0.event_type === 'personal' ? ' selected' : ''}>Personal Activity</option>
            <option value="task"${e0.event_type === 'task' ? ' selected' : ''}>Scheduled Task</option>
          </select></label>
          <label class="f"><span>Date *</span><input type="date" name="start_date" value="${esc(e0.start_date)}" required></label>
        </div>
        <div class="g3">
          <label class="f"><span>Start Time *</span><input type="time" name="start_time" value="${esc(e0.start_time)}" required></label>
          <label class="f"><span>End Time</span><input type="time" name="end_time" value="${esc(e0.end_time || '')}"></label>
          <label class="f"><span>Reminder</span><select name="reminder_minutes">
            <option value="0"${e0.reminder_minutes === 0 ? ' selected' : ''}>At event time</option>
            <option value="15"${e0.reminder_minutes === 15 ? ' selected' : ''}>15 min before</option>
            <option value="30"${e0.reminder_minutes === 30 ? ' selected' : ''}>30 min before</option>
            <option value="60"${e0.reminder_minutes === 60 ? ' selected' : ''}>1 hour before</option>
            <option value="-1"${e0.reminder_minutes === -1 ? ' selected' : ''}>No reminder</option>
          </select></label>
        </div>
        <label class="f"><span>Location / Link</span><input name="location" value="${esc(e0.location || '')}" placeholder="Office, Zoom, Google Meet..."></label>
        <label class="f"><span>Description</span><textarea name="description" style="min-height:66px">${esc(e0.description || '')}</textarea></label>
        <p class="err" id="eErr"></p>
      </form>`,
      foot: `${isEdit ? `<button class="btn danger" type="button" id="evDel" style="margin-right:auto">${I('trash')} Delete</button>` : ''}<button class="btn ghost" data-x>Cancel</button><button class="btn pri" type="submit" form="evForm">${I('check')} ${isEdit ? 'Save Event' : 'Schedule'}</button>`,
      onMount: w => {
        const F = $('#evForm', w);
        if (isEdit) {
          $('#evDel', w).onclick = async () => {
            if (!await CRM.confirmBox(`Delete event <b>${esc(e0.title)}</b>?`)) return;
            await api(`/schedule/${e0.id}`, { method: 'DELETE' });
            toast('Event deleted', 'ok');
            w.close();
            CRM.refresh();
          };
        }
        F.onsubmit = async ev2 => {
          ev2.preventDefault();
          const err = $('#eErr', w);
          err.textContent = '';
          const payload = {
            title: F.title.value.trim(),
            event_type: F.event_type.value,
            start_date: F.start_date.value,
            start_time: F.start_time.value,
            end_time: F.end_time.value,
            location: F.location.value.trim(),
            description: F.description.value.trim(),
            reminder_minutes: Number(F.reminder_minutes.value),
            create_reminder: Number(F.reminder_minutes.value) >= 0
          };
          if (!payload.title || !payload.start_date || !payload.start_time) {
            return (err.textContent = 'Title, date, and start time are required.');
          }
          try {
            if (isEdit) {
              await api(`/schedule/${e0.id}`, { method: 'PUT', body: payload });
              toast('Event updated', 'ok');
            } else {
              await api('/schedule', { method: 'POST', body: payload });
              toast('Event scheduled', 'ok');
            }
            w.close();
            CRM.refresh();
          } catch (ex) {
            err.textContent = ex.message;
          }
        };
      }
    });
  }

  /* ===================== MANUAL DIARY ENTRY MODAL ===================== */
  function openManualDiaryModal() {
    modal({
      title: 'Log Manual Diary Entry',
      body: `<form id="dryForm" novalidate>
        <p class="hint" style="margin-bottom:12px">Manual entries are clearly tagged as <b>Manually reported</b> alongside automatic CRM events.</p>
        <label class="f"><span>What did you do? *</span><textarea name="description" placeholder="e.g. Had an in-person strategy session with the design team" required></textarea></label>
        <div class="g2">
          <label class="f"><span>Date</span><input type="date" name="entry_date" value="${todayStr()}"></label>
          <label class="f"><span>Category</span><select name="category">
            <option value="manual">Manual / General</option>
            <option value="task">Work / Task</option>
            <option value="schedule">Meeting / Appointment</option>
            <option value="note">Reflection / Note</option>
          </select></label>
        </div>
        <p class="err" id="dErr"></p>
      </form>`,
      foot: `<button class="btn ghost" data-x>Cancel</button><button class="btn pri" type="submit" form="dryForm">${I('check')} Add Entry</button>`,
      onMount: w => {
        const F = $('#dryForm', w);
        F.onsubmit = async e => {
          e.preventDefault();
          const desc = F.description.value.trim();
          if (!desc) return ($('#dErr', w).textContent = 'Please describe the activity.');
          try {
            await api('/diary/manual', {
              method: 'POST',
              body: { description: desc, entry_date: F.entry_date.value, category: F.category.value }
            });
            toast('Diary entry added', 'ok');
            w.close();
            CRM.refresh();
          } catch (ex) {
            $('#dErr', w).textContent = ex.message;
          }
        };
      }
    });
  }

  Object.assign(window.CRM, {
    openTaskModal,
    openSnoozeModal,
    openRescheduleTaskModal,
    openReminderModal,
    openNoteModal,
    openEventModal,
    openManualDiaryModal
  });
})();
