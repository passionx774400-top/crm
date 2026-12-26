'use strict';

(function () {
  const { $, esc, I, api, fmtDateTime, toast } = window.CRM;

  let recognition = null;
  let isRecording = false;
  let voiceCancelled = false;
  let isSending = false;

  function dedupeMessages(list) {
    const seen = new Set();
    const out = [];
    for (const m of list || []) {
      if (m && m.id && seen.has(m.id)) continue;
      if (m && m.id) seen.add(m.id);
      out.push(m);
    }
    return out;
  }

  function speakText(text) {
    if (CRM.state.settings.voice_auto_speak === 'false') return;
    if (!('speechSynthesis' in window) || !text) return;
    try {
      window.speechSynthesis.cancel();
      const clean = String(text).replace(/[*_`#]/g, '').trim();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.rate = Number(CRM.state.settings.voice_rate) || 1.0;
      // Auto-select Urdu voice if text contains Urdu script
      const hasUrdu = /[\u0600-\u06FF]/.test(clean);
      utter.lang = hasUrdu ? 'ur-PK' : (CRM.state.settings.voice_lang || 'en-US');
      window.speechSynthesis.speak(utter);
    } catch {}
  }

  function stopSpeaking() {
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
  }

  function renderMessageBubble(m) {
    const tools = Array.isArray(m.tool_calls) ? m.tool_calls : [];
    const conf = m.pending_confirmation;
    return `<div class="msg ${m.role}">
      <div>${esc(m.content)}</div>
      ${tools.length ? `<div class="tool-tags">${tools.map(t => `<span class="pill ${t.ok === false ? 'bad' : 'ok'}">${esc(t.name)}</span>`).join('')}</div>` : ''}
      ${conf && conf.actionLogId ? `<div class="conf-card" data-conf-wrap="${esc(conf.actionLogId)}">
        <b>${esc(conf.title || 'Confirmation Required')}</b>
        <div>${esc(conf.summary || '')}</div>
        ${Array.isArray(conf.items) && conf.items.length ? `<ul>${conf.items.map(it => `<li>${esc(it.title)} ${it.time ? '(' + esc(it.time) + ')' : it.current_due ? '(currently ' + esc(it.current_due) + ')' : ''}</li>`).join('')}</ul>` : ''}
        <div class="conf-acts">
          <button class="btn xs pri" data-act="confirmAi" data-id="${esc(conf.actionLogId)}" data-ok="1">${I('check')} Confirm &amp; Apply</button>
          <button class="btn xs" data-act="confirmAi" data-id="${esc(conf.actionLogId)}" data-ok="0">${I('x')} Cancel</button>
        </div>
      </div>` : ''}
      <div class="msg-meta">
        <span>${m.input_mode === 'voice' ? '🎤 Voice' : '⌨️ Text'}</span>
        <span>${fmtDateTime(m.created_at)}</span>
        ${m.role === 'assistant' ? `<button class="lnk" style="font-size:11.5px;padding:0" data-act="speakMsg" data-text="${esc(m.content)}">${I('vol')} Speak</button>` : ''}
      </div>
    </div>`;
  }

  async function renderAssistant(V, opts = {}) {
    const { messages: rawMessages, actionLogs } = await api('/ai/history');
    const messages = dedupeMessages(rawMessages);
    const configured = CRM.state.settings.gemini_configured;
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

    V.innerHTML = `<div class="fade">
      <div class="hero">
        <div>
          <h2>Gemini AI Assistant &amp; Voice Agent</h2>
          <p>Speak or type in English, Urdu (اردو), or Roman Urdu — connected directly to your real CRM database</p>
        </div>
        <span class="sp"></span>
        <button class="btn sm" id="stopSpeakBtn">${I('vol')} Stop Audio</button>
        <button class="btn sm" id="clearChatBtn">${I('trash')} Clear Chat</button>
      </div>

      ${!configured ? `<div class="box" style="margin-bottom:16px;border-color:var(--warn);background:var(--warns)">
        <b>Gemini API key not configured yet.</b> Go to <a href="#settings"><b>Settings</b></a> to add your <code>GEMINI_API_KEY</code> (saved securely on the backend) and test the connection.
      </div>` : ''}

      <div class="ai-shell">
        <div class="card chat-card">
          <div class="chat-msgs" id="chatMsgs">
            ${messages.length ? messages.map(renderMessageBubble).join('') : `<div class="empty">
              <b>Hi! I'm your Personal AI CRM Assistant.</b>
              Try typing or pressing the microphone button:<br>
              • "Remind me tomorrow at 9 AM to complete my project."<br>
              • "Kal subah 9 baje mujhe project yaad dilana."<br>
              • "Aj ke tamam pending tasks dikhao."<br>
              • "What did I accomplish today?"
            </div>`}
          </div>

          <div class="chat-input-wrap">
            <div class="voice-bar" id="voiceBar" hidden>
              <span class="pulse-dot"></span>
              <span id="voiceStatus" style="flex:1">Listening… speak your command</span>
              <button class="btn xs pri" type="button" id="voiceStopSend">Stop &amp; Send</button>
              <button class="btn xs" type="button" id="voiceCancel">Cancel</button>
            </div>
            <form class="chat-form" id="chatForm">
              <button type="button" class="mic-btn" id="micBtn" title="${SpeechRec ? 'Speak to AI Assistant' : 'Voice recognition not supported in this browser'}">
                ${I('mic')}
              </button>
              <textarea id="chatInput" rows="1" placeholder="Type or speak in English, Urdu, or Roman Urdu…"></textarea>
              <button type="submit" class="btn pri" id="sendChatBtn" style="min-height:44px">${I('send')} Send</button>
            </form>
            <div class="quick-prompts">
              <button type="button" data-q="Show me my pending tasks.">Pending tasks</button>
              <button type="button" data-q="What did I accomplish today?">Today's diary</button>
              <button type="button" data-q="Remind me tomorrow at 9 AM to review my goals.">Remind 9 AM tomorrow</button>
              <button type="button" data-q="Kal subah 9 baje mujhe project yaad dilana.">Roman Urdu reminder</button>
              <button type="button" data-q="Move all unfinished tasks to tomorrow.">Move unfinished to tomorrow</button>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="ch"><h2>AI Action Log</h2><span class="pill">${actionLogs.length}</span></div>
          <div style="max-height:540px;overflow-y:auto">
            ${actionLogs.length ? actionLogs.map(l => `<div class="diary-item">
              <div style="flex:1">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  <b style="font-size:13.5px">${esc(l.function_name)}()</b>
                  <span class="pill ${l.status === 'executed' || l.status === 'confirmed' ? 'ok' : l.status === 'pending_confirmation' ? 'warn' : 'bad'}">${esc(l.status)}</span>
                </div>
                <div class="hint" style="margin-top:4px;font-size:12px">${fmtDateTime(l.created_at)} · ${esc(l.input_mode)}</div>
              </div>
            </div>`).join('') : '<div class="empty"><b>No AI actions yet</b>Function calls executed by Gemini will be logged here.</div>'}
          </div>
        </div>
      </div>
    </div>`;

    const msgsEl = $('#chatMsgs');
    msgsEl.scrollTop = msgsEl.scrollHeight;

    const inputEl = $('#chatInput');
    const sendBtn = $('#sendChatBtn');
    const voiceBar = $('#voiceBar');
    const voiceStatus = $('#voiceStatus');
    const micBtn = $('#micBtn');

    async function sendMessage(text, mode = 'text') {
      const clean = String(text || '').trim();
      if (!clean || isSending) return;
      isSending = true;
      inputEl.value = '';
      sendBtn.disabled = true;
      const origBtn = sendBtn.innerHTML;
      sendBtn.innerHTML = '<span class="spin"></span>';

      // Optimistic user bubble
      const tempUser = document.createElement('div');
      tempUser.className = 'msg user';
      tempUser.textContent = clean;
      if (msgsEl.querySelector('.empty')) msgsEl.innerHTML = '';
      msgsEl.appendChild(tempUser);
      msgsEl.scrollTop = msgsEl.scrollHeight;

      try {
        const res = await api('/ai/chat', {
          method: 'POST',
          body: { message: clean, input_mode: mode }
        });
        if (mode === 'voice' && res.assistantMessage?.content) {
          speakText(res.assistantMessage.content);
        }
        await renderAssistant(V);
      } catch (ex) {
        toast(ex.message, 'bad');
        const errBub = document.createElement('div');
        errBub.className = 'msg assistant';
        errBub.style.borderColor = 'var(--bad)';
        errBub.textContent = 'Error: ' + ex.message;
        msgsEl.appendChild(errBub);
        msgsEl.scrollTop = msgsEl.scrollHeight;
      } finally {
        isSending = false;
        sendBtn.disabled = false;
        sendBtn.innerHTML = origBtn;
      }
    }

    $('#chatForm').onsubmit = e => {
      e.preventDefault();
      sendMessage(inputEl.value, 'text');
    };

    inputEl.onkeydown = e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage(inputEl.value, 'text');
      }
    };

    V.querySelectorAll('.quick-prompts button').forEach(b => {
      b.onclick = () => sendMessage(b.dataset.q, 'text');
    });

    $('#stopSpeakBtn').onclick = () => { stopSpeaking(); toast('Audio stopped'); };

    $('#clearChatBtn').onclick = async () => {
      if (!await CRM.confirmBox('Clear AI conversation history? Your tasks, notes, and diary entries will NOT be affected.', { ok: 'Clear Chat' })) return;
      await api('/ai/history', { method: 'DELETE' });
      toast('Chat history cleared', 'ok');
      renderAssistant(V);
    };

    /* ---- Voice Recognition (Web Speech API) ---- */
    let capturedTranscript = '';

    function startVoice() {
      if (!SpeechRec) {
        toast('Voice recognition is not supported in this browser. Please use Chrome or Edge.', 'bad');
        return;
      }
      if (isRecording) {
        stopVoice(true);
        return;
      }
      stopSpeaking();
      capturedTranscript = '';
      voiceCancelled = false;
      recognition = new SpeechRec();
      recognition.lang = CRM.state.settings.voice_lang || 'en-US';
      recognition.interimResults = true;
      recognition.continuous = false;

      recognition.onstart = () => {
        isRecording = true;
        micBtn.classList.add('rec');
        voiceBar.hidden = false;
        voiceStatus.textContent = `Listening (${recognition.lang})… speak your command`;
      };

      recognition.onresult = ev => {
        let interim = '', final = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const t = ev.results[i][0].transcript;
          if (ev.results[i].isFinal) final += t;
          else interim += t;
        }
        capturedTranscript = (final || interim).trim();
        voiceStatus.textContent = capturedTranscript || 'Listening…';
        inputEl.value = capturedTranscript;
      };

      recognition.onerror = ev => {
        isRecording = false;
        micBtn.classList.remove('rec');
        voiceBar.hidden = true;
        if (ev.error === 'not-allowed') {
          toast('Microphone permission denied. Please allow microphone access in your browser.', 'bad');
        } else if (ev.error !== 'aborted') {
          toast('Voice error: ' + ev.error, 'bad');
        }
      };

      recognition.onend = () => {
        isRecording = false;
        micBtn.classList.remove('rec');
        voiceBar.hidden = true;
        const toSend = capturedTranscript;
        capturedTranscript = '';
        if (!voiceCancelled && toSend) {
          sendMessage(toSend, 'voice');
        }
      };

      try {
        recognition.start();
      } catch (err) {
        toast('Could not start microphone: ' + err.message, 'bad');
      }
    }

    function stopVoice(send = true) {
      voiceCancelled = !send;
      if (recognition && isRecording) {
        try {
          if (send) recognition.stop();
          else recognition.abort();
        } catch {}
      }
      isRecording = false;
      micBtn.classList.remove('rec');
      voiceBar.hidden = true;
    }

    micBtn.onclick = startVoice;
    $('#voiceStopSend').onclick = () => stopVoice(true);
    $('#voiceCancel').onclick = () => stopVoice(false);

    if (opts.autoStartVoice) {
      setTimeout(startVoice, 150);
    }
  }

  Object.assign(window.CRM, {
    renderAssistant,
    speakText,
    stopSpeaking
  });
})();
