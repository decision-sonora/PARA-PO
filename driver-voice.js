/* PARA-PO driver voice commands (hands-free).
   Say: "mark full", "reopen", "set 12 passengers", "add one", "remove two", "route Cawit", "status".
   English and Tagalog work best in the browser's speech recognition. Nothing changes until the driver confirms
   (tap Confirm, or say "yes"). DriverVoice.init({ socket }) */
(function () {
  'use strict';
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  // Browsers only ship speech engines for a few languages. Bisaya, Chavacano and Tausug are listened to with the closest
  // engine and the server then matches the (often misspelled) words by sound. Typing works for every language.
  // [key, label, engines to try in order, language of the spoken reply]
  const LANGS = [
    ['auto', 'Auto', ['en-PH', 'fil-PH'], 'en'],
    ['en', 'English', ['en-PH', 'en-US'], 'en'],
    ['tl', 'Tagalog', ['fil-PH', 'en-PH'], 'tl'],
    ['ceb', 'Bisaya', ['fil-PH', 'en-PH'], 'ceb'],
    ['cbk', 'Chavacano', ['es-PH', 'es-ES', 'fil-PH'], 'cbk'],
    ['tsg', 'Tausug', ['fil-PH', 'en-PH'], 'tsg']
  ];
  const HINTS = {
    auto: 'Try: “mark full”, “set 12 passengers”, “add one”, “change route to Cawit”, “status”.',
    en: 'Try: “mark full”, “set 12 passengers”, “add one”, “change route to Cawit”, “status”.',
    tl: 'Subukan: “puno na”, “dagdag dalawa”, “bawas isa”, “palitan ang ruta sa Cawit”, “ilan ang pasahero”.',
    ceb: 'Sulayi: “puno na”, “dugang duha”, “kuha usa”, “ilisi ang ruta sa Cawit”, “pila ka pasahero”.',
    cbk: 'Proba: “lleno ya”, “agrega dos”, “quita uno”, “cambia ruta Cawit”, “quien ta espera”.',
    tsg: 'Sulayi: “full”, “add duwa”, “route Cawit”, “status”. Tausug words are matched by sound; you can mix English or Tagalog.'
  };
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
#dv-sug{display:none;flex-wrap:wrap;gap:6px;margin-bottom:10px}
#dv-sug button{padding:10px 12px;border-radius:999px;border:1px solid var(--green,#a3e635);background:transparent;color:var(--green,#a3e635);font:700 13px Inter,sans-serif;cursor:pointer}
#dv-lang{max-width:110px}
#panel{padding-bottom:150px}`;
  const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
  const NLU = window.PPVoiceNLU;
  const YES_RE = /\b(yes|yeah|yep|confirm|okay|ok|sure|go|sige|oo|opo|oho|dayon|si)\b/i;
  const NO_RE = /\b(no|cancel|stop|hindi|huwag|wag|dili|ayaw)\b/i;
  const answerOf = (alts) => NLU ? NLU.confirm(alts) : (alts.some(t => NO_RE.test(t)) ? 'no' : alts.some(t => YES_RE.test(t)) ? 'yes' : null);

  function init({ socket }) {
    const styleEl = document.createElement('style'); styleEl.textContent = CSS; document.head.appendChild(styleEl);
    const fab = document.createElement('button'); fab.id = 'dv-fab'; fab.type = 'button'; fab.setAttribute('aria-label', 'Voice commands'); fab.textContent = '🎤';
    const panel = document.createElement('div'); panel.id = 'dv-panel';
    panel.innerHTML = `<div class="dv-top"><span>Voice commands</span><span><button type="button" id="dv-lang"></button><button type="button" id="dv-close">Close</button></span></div>
      <div id="dv-heard"></div><div id="dv-say">Tap the mic and speak.</div>
      <div id="dv-sug"></div>
      <div id="dv-confirm"><button type="button" id="dv-no">Cancel</button><button type="button" class="go" id="dv-yes">Confirm</button></div>
      <form id="dv-form"><input id="dv-text" placeholder="…or type a command" autocomplete="off" maxlength="200"><button>Send</button></form>
      <div id="dv-hint"></div>`;
    document.body.append(fab, panel);
    const $ = (id) => panel.querySelector(id);

    let langIdx = Math.max(0, LANGS.findIndex(l => l[0] === store.get('dvLang')));
    let engineIdx = 0, rec = null, pending = null, listening = false, retried = false, session = 0;
    const L = () => LANGS[langIdx];
    const engine = () => L()[2][Math.min(engineIdx, L()[2].length - 1)];
    function showLang() {
      $('#dv-lang').textContent = L()[1];
      $('#dv-hint').textContent = HINTS[L()[0]] + (SR ? '' : ' (This browser has no speech recognition, so type your command.)');
    }
    showLang();
    $('#dv-lang').onclick = () => { langIdx = (langIdx + 1) % LANGS.length; engineIdx = 0; store.set('dvLang', L()[0]); showLang(); };
    $('#dv-close').onclick = () => { stop(); clearPending(); panel.style.display = 'none'; };
    setInterval(() => { fab.style.display = (typeof active !== 'undefined' && active) ? 'block' : 'none'; }, 800);   // only during a shift

    const setSay = (t) => { $('#dv-say').textContent = t; };
    const setHeard = (t) => { $('#dv-heard').textContent = t; };
    const speak = (t, done) => {
      if (!t || !('speechSynthesis' in window)) return done && done();
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(t); let fired = false;
      u.lang = L()[3] === 'tl' || L()[3] === 'ceb' || L()[3] === 'tsg' ? 'fil-PH' : L()[3] === 'cbk' ? 'es-ES' : 'en-PH';
      const fin = () => { if (!fired) { fired = true; done && done(); } };
      u.onend = fin; u.onerror = fin; setTimeout(fin, 8000);
      speechSynthesis.speak(u);
    };
    function setListening(on) { listening = on; fab.classList.toggle('live', on); }
    function stop() { session++; if (rec) { try { rec.abort(); } catch (e) {} rec = null; } setListening(false); }

    // listen once; done(alternatives[]) gets everything the engine thought it heard, best guess first
    function listen(done, quiet) {
      if (!SR) return;
      stop();
      const my = session;
      rec = new SR();
      rec.lang = engine(); rec.interimResults = true; rec.maxAlternatives = 5; rec.continuous = false;
      let got = false, failed = false;
      const guard = setTimeout(() => { if (my === session && rec) { try { rec.stop(); } catch (e) {} } }, 9000);   // never hang on "Listening…"
      rec.onresult = (e) => {
        const r = e.results[e.results.length - 1];
        if (!r.isFinal) { setHeard('Hearing: “' + r[0].transcript + '”'); return; }
        got = true;
        const alts = []; for (let i = 0; i < r.length; i++) if (r[i].transcript && !alts.includes(r[i].transcript.trim())) alts.push(r[i].transcript.trim());
        clearTimeout(guard);
        if (my === session) done(alts);
      };
      rec.onerror = (e) => {
        failed = true; clearTimeout(guard); setListening(false);
        if (my !== session) return;
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setSay('Microphone is blocked. Allow the microphone for this site, or type your command.');
        else if (e.error === 'language-not-supported' && engineIdx < L()[2].length - 1) { engineIdx++; listen(done, quiet); }
        else if (e.error === 'network') setSay('Speech recognition needs internet. Type your command instead.');
        else if (e.error === 'no-speech') { if (!quiet) setSay('I heard nothing. Tap the mic and try again.'); }
        else if (e.error !== 'aborted') setSay('Could not listen (' + e.error + '). Type your command instead.');
      };
      rec.onend = () => {
        clearTimeout(guard); setListening(false);
        if (my === session && !got && !failed) { setSay(pending ? 'Did not hear you. Tap Confirm or Cancel.' : 'I heard nothing. Tap the mic and try again.'); }
      };
      try { rec.start(); setListening(true); } catch (e) { setListening(false); }
    }
    function clearPending() { pending = null; $('#dv-confirm').style.display = 'none'; $('#dv-sug').style.display = 'none'; $('#dv-sug').innerHTML = ''; }

    // The page's own controls do the work, so the server rules (who may drive which plate) still apply.
    function execute(p) {
      const sel = document.getElementById('route');
      switch (p.action) {
        case 'set_full': socket.emit('toggle_full', { plate, isFull: true }); break;
        case 'set_open': socket.emit('toggle_full', { plate, isFull: false }); break;
        case 'set_count': socket.emit('driver_set_count', { plate, count: p.value }); break;
        case 'add': socket.emit('driver_set_count', { plate, count: Math.max(0, (typeof st !== 'undefined' ? st.count : 0) + p.value) }); break;
        case 'set_route':
          fillRoute(sel, p.value); sel.value = p.value;
          if (typeof sel.onchange === 'function') sel.onchange();
          break;
      }
    }
    function confirmPending(yes) {
      const p = pending; clearPending(); stop();
      if (!p) return;
      if (!yes) { setSay('Cancelled.'); return; }
      execute(p);
      const msg = p.action === 'set_route' ? 'Route changed to ' + p.value + '.' : 'Done.';
      setSay(msg); speak(msg);
    }
    $('#dv-yes').onclick = () => confirmPending(true);
    $('#dv-no').onclick = () => confirmPending(false);

    function askConfirm(p, say, ask) {
      pending = p;
      $('#dv-sug').style.display = 'none';
      $('#dv-confirm').style.display = 'flex';
      setSay(say);
      speak(say + ' ' + (ask || 'Say yes to confirm.'), () => { if (pending === p) listen(onConfirmSpeech, true); });
    }
    function onConfirmSpeech(alts) {
      setHeard('Heard: “' + alts[0] + '”');
      const a = answerOf(alts);
      if (a === 'yes') return confirmPending(true);
      if (a === 'no') return confirmPending(false);
      handle(alts, true);                                           // not a yes or no: treat it as a new command
    }

    function handle(input, spoken) {
      const alts = (Array.isArray(input) ? input : [input]).map(t => String(t || '').trim()).filter(Boolean);
      if (!alts.length) return;
      setHeard('Heard: “' + alts[0] + '”');
      if (pending) {                                                // waiting for yes / no
        const a = answerOf(alts);
        if (a === 'yes') return confirmPending(true);
        if (a === 'no') return confirmPending(false);
      }
      if (!socket.connected) return setSay('Not connected. Try again in a moment.');
      socket.emit('driver_voice', { text: alts[0], alts: alts.slice(0, 5), lang: L()[3] }, (res) => {
        clearPending();
        if (!res) return setSay('No answer from the server.');
        setSay(res.say || '');
        if (!res.ok || !res.confirm) {
          if (res.code === 'need_route' && res.suggest && res.suggest.length) {          // offer the likely routes as buttons
            const box = $('#dv-sug'); box.innerHTML = ''; box.style.display = 'flex';
            res.suggest.forEach((id) => {
              const b = document.createElement('button'); b.type = 'button'; b.textContent = id;
              b.onclick = () => askConfirm({ action: 'set_route', value: id }, 'Change your route to ' + id + '.');
              box.appendChild(b);
            });
          }
          // not understood in Auto mode: try the next speech engine once, then listen again
          if (res.code === 'nomatch' && L()[0] === 'auto' && SR && !retried && spoken) {
            retried = true; engineIdx = (engineIdx + 1) % L()[2].length;
            setSay('Trying ' + engine() + '… please say it again.');
            return listen((a) => handle(a, true));
          }
          retried = false;
          return speak(res.say || '');
        }
        retried = false;
        askConfirm({ action: res.action, value: res.value }, res.say, res.ask);
      });
    }
    fab.onclick = () => {
      panel.style.display = 'block';
      if (!SR) return $('#dv-text').focus();
      if (listening) return stop();
      retried = false; clearPending();
      setSay('Listening…'); setHeard(''); listen((a) => handle(a, true));
    };
    $('#dv-form').onsubmit = (e) => { e.preventDefault(); const t = $('#dv-text').value; $('#dv-text').value = ''; handle([t]); };
  }
  window.DriverVoice = { init };
})();
