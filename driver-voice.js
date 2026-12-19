/* PARA-PO driver voice commands (hands-free).
   Say: "mark full", "reopen", "set 12 passengers", "add one", "remove two", "route Cawit", "status".
   English and Tagalog work best in the browser's speech recognition. Nothing changes until the driver confirms
   (tap Confirm, or say "yes"). DriverVoice.init({ socket }) */
(function () {
  'use strict';
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const LANGS = [['en-PH', 'EN'], ['fil-PH', 'TL']];
  const CSS = `
#dv-fab{position:fixed;z-index:3000;right:16px;bottom:16px;width:56px;height:56px;border-radius:50%;border:1px solid var(--line,#333);background:var(--card,#1e1e1e);color:var(--green,#a3e635);font-size:24px;cursor:pointer;box-shadow:0 8px 20px rgba(0,0,0,.45);display:none}
#dv-fab.live{background:var(--green,#a3e635);color:#000;animation:dvp 1.2s infinite}
@keyframes dvp{50%{box-shadow:0 0 0 10px rgba(163,230,53,.25)}}
#dv-panel{display:none;position:fixed;z-index:3001;right:12px;bottom:84px;width:min(360px,calc(100% - 24px));background:var(--panel,#1e1e1e);color:var(--text,#fff);border:1px solid var(--line,#333);border-radius:16px;padding:14px;box-shadow:0 12px 36px rgba(0,0,0,.55);font-family:Inter,sans-serif}
#dv-panel .dv-top{display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-bottom:8px}
#dv-panel .dv-top button{background:none;border:1px solid var(--line,#444);color:inherit;border-radius:8px;padding:4px 9px;cursor:pointer;font:600 12px Inter,sans-serif;margin-left:6px}
#dv-heard{font-size:13px;color:var(--dim,#a0a0a0);min-height:18px}
#dv-say{font-size:16px;font-weight:600;margin:6px 0 10px;min-height:22px}
#dv-confirm{display:none;gap:8px;margin-bottom:10px}
#dv-confirm button{flex:1;padding:14px;border-radius:10px;border:1px solid var(--line,#444);background:var(--card,#2a2a2a);color:inherit;font:700 15px Inter,sans-serif;cursor:pointer}
#dv-confirm button.go{background:var(--green,#a3e635);color:#000;border:none}
#dv-form{display:flex;gap:6px}
#dv-text{flex:1;min-width:0;padding:10px;border-radius:8px;border:1px solid var(--line,#444);background:var(--card,#1a1a1a);color:inherit;font:14px Inter,sans-serif}
#dv-form button{padding:0 12px;border-radius:8px;border:1px solid var(--line,#444);background:var(--card,#2a2a2a);color:inherit;cursor:pointer;font:700 13px Inter,sans-serif}
#dv-hint{font-size:11px;color:var(--dim,#888);margin-top:8px;line-height:1.4}
#panel{padding-bottom:150px}`;
  const YES = /\b(yes|yeah|yep|confirm|okay|ok|sure|go|sige|oo|opo|oho)\b/i;
  const NO = /\b(no|cancel|stop|hindi|huwag|wag|dili|ayaw)\b/i;

  function init({ socket }) {
    const styleEl = document.createElement('style'); styleEl.textContent = CSS; document.head.appendChild(styleEl);
    const fab = document.createElement('button'); fab.id = 'dv-fab'; fab.type = 'button'; fab.setAttribute('aria-label', 'Voice commands'); fab.textContent = '🎤';
    const panel = document.createElement('div'); panel.id = 'dv-panel';
    panel.innerHTML = `<div class="dv-top"><span>Voice commands</span><span><button type="button" id="dv-lang"></button><button type="button" id="dv-close">Close</button></span></div>
      <div id="dv-heard"></div><div id="dv-say">Tap the mic and speak.</div>
      <div id="dv-confirm"><button type="button" id="dv-no">Cancel</button><button type="button" class="go" id="dv-yes">Confirm</button></div>
      <form id="dv-form"><input id="dv-text" placeholder="…or type a command" autocomplete="off" maxlength="200"><button>Send</button></form>
      <div id="dv-hint">Try: “mark full”, “set 12 passengers”, “add one”, “route Cawit”, “status”.${SR ? '' : ' (This browser has no speech recognition, so type your command.)'}</div>`;
    document.body.append(fab, panel);
    const $ = (id) => panel.querySelector(id);

    let langIdx = 0, rec = null, pending = null, listening = false;
    $('#dv-lang').textContent = LANGS[0][1];
    $('#dv-lang').onclick = () => { langIdx = (langIdx + 1) % LANGS.length; $('#dv-lang').textContent = LANGS[langIdx][1]; };
    $('#dv-close').onclick = () => { stop(); clearPending(); panel.style.display = 'none'; };
    setInterval(() => { fab.style.display = (typeof active !== 'undefined' && active) ? 'block' : 'none'; }, 800);   // only during a shift

    const setSay = (t) => { $('#dv-say').textContent = t; };
    const speak = (t, done) => {
      if (!('speechSynthesis' in window)) return done && done();
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(t); let fired = false;
      const fin = () => { if (!fired) { fired = true; done && done(); } };
      u.onend = fin; setTimeout(fin, 7000);
      speechSynthesis.speak(u);
    };
    function setListening(on) { listening = on; fab.classList.toggle('live', on); }
    function stop() { if (rec) { try { rec.abort(); } catch (e) {} rec = null; } setListening(false); }
    function listen(done) {
      if (!SR) return;
      stop();
      rec = new SR(); rec.lang = LANGS[langIdx][0]; rec.interimResults = false; rec.maxAlternatives = 1;
      let got = false;
      rec.onresult = (e) => { got = true; done(e.results[0][0].transcript); };
      rec.onerror = () => setListening(false);
      rec.onend = () => { setListening(false); if (!got && pending) $('#dv-heard').textContent = 'Did not hear you. Tap Confirm or Cancel.'; };
      try { rec.start(); setListening(true); } catch (e) { setListening(false); }
    }
    function clearPending() { pending = null; $('#dv-confirm').style.display = 'none'; }

    // The page's own controls do the work, so the server rules (who may drive which plate) still apply.
    function execute(p) {
      const sel = document.getElementById('route');
      switch (p.action) {
        case 'set_full': socket.emit('toggle_full', { plate, isFull: true }); break;
        case 'set_open': socket.emit('toggle_full', { plate, isFull: false }); break;
        case 'set_count': socket.emit('driver_set_count', { plate, count: p.value }); break;
        case 'add': socket.emit('driver_set_count', { plate, count: (typeof st !== 'undefined' ? st.count : 0) + p.value }); break;
        case 'set_route': fillRoute(sel, p.value); sel.onchange(); break;
      }
    }
    function confirmPending(yes) {
      const p = pending; clearPending(); stop();
      if (!p) return;
      if (!yes) { setSay('Cancelled.'); return; }
      execute(p); setSay('Done.'); speak('Done.');
    }
    $('#dv-yes').onclick = () => confirmPending(true);
    $('#dv-no').onclick = () => confirmPending(false);

    function handle(text) {
      text = String(text || '').trim();
      if (!text) return;
      $('#dv-heard').textContent = `Heard: “${text}”`;
      if (pending) {                                                // waiting for yes / no
        if (YES.test(text) && !NO.test(text)) return confirmPending(true);
        if (NO.test(text)) return confirmPending(false);
      }
      if (!socket.connected) return setSay('Not connected. Try again in a moment.');
      socket.emit('driver_voice', { text }, (res) => {
        clearPending();
        if (!res) return setSay('No answer from the server.');
        setSay(res.say || '');
        if (!res.ok || !res.confirm) return speak(res.say || '');
        pending = { action: res.action, value: res.value };
        $('#dv-confirm').style.display = 'flex';
        speak(res.say + ' Say yes to confirm.', () => listen(handle));
      });
    }
    fab.onclick = () => {
      panel.style.display = 'block';
      if (!SR) return $('#dv-text').focus();
      if (listening) return stop();
      setSay('Listening…'); listen(handle);
    };
    $('#dv-form').onsubmit = (e) => { e.preventDefault(); const t = $('#dv-text').value; $('#dv-text').value = ''; handle(t); };
  }
  window.DriverVoice = { init };
})();
