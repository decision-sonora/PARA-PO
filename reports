/* PARA-PO road reports: report a problem, see reports on the map, confirm or clear them.
   Used by the passenger page and the driver page.
   PPReports.init({ socket, map, getPos, decoratePlan, right, bottom })
     socket       the page's socket.io connection
     map          the MapLibre map
     getPos       () => [lat, lon] or null   (where the reporter is)
     decoratePlan true on the passenger page: shows warnings inside the trip card
     right/bottom optional pixel offsets for the Report button */
(function () {
  'use strict';
  const TYPES = [['flood', 'Flooding', '#38bdf8'], ['accident', 'Accident', '#ef4444'], ['traffic', 'Heavy traffic', '#f59e0b'],
                 ['closure', 'Road closed', '#a78bfa'], ['police', 'Checkpoint', '#60a5fa'], ['other', 'Other hazard', '#9ca3af']];
  const COLOR = Object.fromEntries(TYPES.map(t => [t[0], t[2]]));
  const CSS = `
#rp-fab{position:fixed;z-index:3000;right:100px;bottom:38px;display:flex;align-items:center;gap:8px;padding:11px 16px;border-radius:999px;border:1px solid var(--line,#333);background:var(--card,#1e1e1e);color:var(--amber,#fbbf24);font:700 13px Inter,sans-serif;cursor:pointer;box-shadow:0 8px 20px rgba(0,0,0,.45)}
@media(max-width:768px){#rp-fab{right:76px;bottom:20px}}
#rp-sheet{display:none;position:fixed;z-index:15000;left:50%;bottom:0;transform:translateX(-50%);width:min(440px,100%);background:var(--panel,#1e1e1e);color:var(--text,#fff);border:1px solid var(--line,#333);border-radius:16px 16px 0 0;padding:18px;box-shadow:0 -10px 40px rgba(0,0,0,.55);font-family:Inter,sans-serif}
#rp-sheet h3{margin:0 0 4px;font-size:17px}
#rp-sheet .rp-sub{font-size:12px;color:var(--dim,#a0a0a0);margin-bottom:12px;line-height:1.4}
.rp-types{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px}
.rp-type{display:flex;align-items:center;justify-content:center;gap:6px;padding:11px 6px;border-radius:10px;border:1px solid var(--line,#444);background:var(--card,#2a2a2a);color:inherit;font:600 12px Inter,sans-serif;cursor:pointer}
.rp-type i{width:10px;height:10px;border-radius:50%;display:inline-block}
.rp-type.on{border-color:var(--green,#a3e635);background:rgba(163,230,53,.15)}
#rp-note{width:100%;padding:11px;border-radius:8px;border:1px solid var(--line,#444);background:var(--card,#1a1a1a);color:inherit;font:14px Inter,sans-serif;margin-bottom:12px}
.rp-row{display:flex;gap:8px}
.rp-row button{flex:1;padding:12px;border-radius:10px;border:1px solid var(--line,#444);background:var(--card,#2a2a2a);color:inherit;font:700 14px Inter,sans-serif;cursor:pointer}
.rp-row button.go{background:var(--green,#a3e635);color:#000;border:none}
.rp-row button:disabled{opacity:.5}
#rp-toast{position:fixed;z-index:20001;left:50%;top:70px;transform:translateX(-50%);width:min(90vw,420px);display:flex;flex-direction:column;gap:8px;pointer-events:none}
#rp-toast div{background:var(--card,#1e1e1e);color:var(--text,#fff);border:1px solid var(--line,#444);border-left:4px solid var(--amber,#fbbf24);padding:11px 13px;border-radius:8px;font:14px Inter,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.5)}
.rp-mk{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;color:#fff;font:800 16px Inter,sans-serif;border:2px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,.5);cursor:pointer}
.rp-mk.pend{opacity:.6;border-style:dashed}
.rp-pop{font:13px Inter,sans-serif;color:#111;min-width:190px;max-width:240px}
.rp-pop b{font-size:14px}.rp-pop div{margin-top:4px;line-height:1.35}
.rp-pop .rp-note{color:#444;font-style:italic}
.rp-pop .rp-btns{display:flex;gap:6px;margin-top:8px}
.rp-pop button{flex:1;padding:7px;border-radius:8px;border:1px solid #bbb;background:#f4f4f4;cursor:pointer;font:600 12px Inter,sans-serif}
.rp-warn{margin-top:10px;padding:8px 10px;border-radius:8px;border:1px solid rgba(251,191,36,.45);background:rgba(251,191,36,.1);color:var(--amber,#fbbf24);font-size:12px;line-height:1.45}`;

  function init(o) {
    const { socket, map, getPos } = o;
    const reports = new Map(), markers = new Map(), notified = new Set(), listeners = [];
    let chosen = null;

    const styleEl = document.createElement('style'); styleEl.textContent = CSS; document.head.appendChild(styleEl);
    const toastBox = document.createElement('div'); toastBox.id = 'rp-toast'; document.body.appendChild(toastBox);
    const toast = (msg) => { const d = document.createElement('div'); d.textContent = msg; toastBox.appendChild(d); setTimeout(() => d.remove(), 5500); };
    const ago = (t) => { const m = Math.max(1, Math.round((Date.now() - t) / 60000)); return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
    const km = (a, b) => { const r = Math.PI / 180, x = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };

    /* ----- report button and sheet ----- */
    const fab = document.createElement('button');
    fab.id = 'rp-fab'; fab.type = 'button'; fab.textContent = '⚠ Report';
    if (o.right !== undefined) fab.style.right = o.right + 'px';
    if (o.bottom !== undefined) fab.style.bottom = o.bottom + 'px';
    document.body.appendChild(fab);

    const sheet = document.createElement('div');
    sheet.id = 'rp-sheet';
    sheet.innerHTML = `<h3>Report a road problem</h3>
      <div class="rp-sub">It is placed where you are now (on the passenger page you can use “Pick on map” first). It shows as unconfirmed until another person confirms it.</div>
      <div class="rp-types">${TYPES.map(t => `<button type="button" class="rp-type" data-t="${t[0]}"><i style="background:${t[2]}"></i>${t[1]}</button>`).join('')}</div>
      <input id="rp-note" maxlength="100" placeholder="Short note (optional)" autocomplete="off">
      <div class="rp-row"><button type="button" id="rp-cancel">Cancel</button><button type="button" id="rp-send" class="go" disabled>Send report</button></div>`;
    document.body.appendChild(sheet);
    const $ = (id) => sheet.querySelector(id);

    fab.onclick = () => { sheet.style.display = sheet.style.display === 'block' ? 'none' : 'block'; };
    $('#rp-cancel').onclick = () => { sheet.style.display = 'none'; };
    sheet.addEventListener('click', (e) => {
      const b = e.target.closest('.rp-type'); if (!b) return;
      chosen = b.dataset.t;
      sheet.querySelectorAll('.rp-type').forEach(x => x.classList.toggle('on', x === b));
      $('#rp-send').disabled = false;
    });
    function send(pos) {
      socket.emit('report_submit', { type: chosen, lat: pos[0], lon: pos[1], note: $('#rp-note').value }, (res) => {
        $('#rp-send').disabled = false;
        if (!res || !res.ok) return toast((res && res.error) || 'Could not send the report.');
        sheet.style.display = 'none'; $('#rp-note').value = ''; chosen = null;
        sheet.querySelectorAll('.rp-type').forEach(x => x.classList.remove('on')); $('#rp-send').disabled = true;
        toast(res.already ? 'You already confirmed this one.' : res.live ? 'Report confirmed and live. Thank you!' : 'Report sent. It goes live when one more person confirms it.');
      });
    }
    $('#rp-send').onclick = () => {
      if (!chosen) return;
      $('#rp-send').disabled = true;
      const pos = getPos && getPos();
      if (pos) return send(pos);
      if (!navigator.geolocation) { $('#rp-send').disabled = false; return toast('Set your location first.'); }
      navigator.geolocation.getCurrentPosition(p => send([p.coords.latitude, p.coords.longitude]),
        () => { $('#rp-send').disabled = false; toast('Could not get your location. Allow location access or set it first.'); },
        { enableHighAccuracy: true, timeout: 10000 });
    };

    /* ----- reports on the map ----- */
    function popupFor(r) {
      const box = document.createElement('div'); box.className = 'rp-pop';
      const add = (txt, cls) => { const d = document.createElement('div'); if (cls) d.className = cls; d.textContent = txt; box.appendChild(d); };
      const t = document.createElement('b'); t.textContent = r.label + (r.near ? ` near ${r.near}` : ''); box.appendChild(t);
      add(r.live ? `Confirmed by ${r.confirms} · ${ago(r.at)}` : 'Unconfirmed · can you confirm it?');
      if (r.note) add('“' + r.note + '”', 'rp-note');
      if (r.routes && r.routes.length) add('May affect: ' + r.routes.slice(0, 5).join(', '));
      const row = document.createElement('div'); row.className = 'rp-btns';
      [['Still there', true], ['Gone', false]].forEach(([label, ok]) => {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
        b.onclick = () => socket.emit('report_vote', { id: r.id, ok }, (res) => toast(res && res.ok ? (res.removed ? 'Thanks, the report was cleared.' : 'Thanks for answering.') : ((res && res.error) || 'Could not send.')));
        row.appendChild(b);
      });
      box.appendChild(row);
      return box;
    }
    function upsert(r) {
      const prev = reports.get(r.id);
      reports.set(r.id, r);
      let m = markers.get(r.id);
      if (!m) {
        const el = document.createElement('div'); el.className = 'rp-mk'; el.textContent = '!';
        m = new maplibregl.Marker({ element: el }).setLngLat([r.lon, r.lat]).setPopup(new maplibregl.Popup({ offset: 18 })).addTo(map);
        markers.set(r.id, m);
      }
      const el = m.getElement();
      el.style.background = COLOR[r.type] || '#9ca3af';
      el.classList.toggle('pend', !r.live);
      m.getPopup().setDOMContent(popupFor(r));
      if (r.live && !notified.has(r.id) && (!prev || !prev.live)) {      // heads-up when a report near you turns live
        notified.add(r.id);
        const pos = getPos && getPos();
        if (pos && km(pos, [r.lat, r.lon]) <= 3) toast(`Road report: ${r.label}${r.near ? ' near ' + r.near : ''}.`);
      }
      changed();
    }
    function drop(id) {
      reports.delete(id);
      const m = markers.get(id); if (m) { m.remove(); markers.delete(id); }
      changed();
    }
    socket.on('initial_reports', (list) => { for (const id of [...reports.keys()]) drop(id); (list || []).forEach(upsert); });
    socket.on('report_update', upsert);
    socket.on('report_removed', drop);

    /* ----- warnings inside the passenger trip card ----- */
    function decorate() {
      const box = document.querySelector('#plan .plan');
      if (!box) return;
      box.querySelectorAll('.rp-warn').forEach(n => n.remove());
      const p = typeof plan !== 'undefined' ? plan : null;   // the page's current trip search
      if (!p || !p.routes || !p.routes.length) return;
      const ids = new Set(p.routes.map(r => r.id));
      const hits = [...reports.values()].filter(r => r.live && (r.routes || []).some(id => ids.has(id)));
      if (!hits.length) return;
      const w = document.createElement('div'); w.className = 'rp-warn';
      w.textContent = 'Road reports on these routes: ' + hits.slice(0, 3).map(r => `${r.label}${r.near ? ' near ' + r.near : ''} (${ago(r.at)})`).join('; ') + '. Reported by commuters and drivers, not official.';
      box.insertBefore(w, box.children[1] || null);
    }
    function changed() { listeners.forEach(f => f()); if (o.decoratePlan) decorate(); }
    if (o.decoratePlan && typeof window.renderPlan === 'function') {
      const orig = window.renderPlan;
      window.renderPlan = function () { const out = orig.apply(this, arguments); decorate(); return out; };
    }
    return { forRoute: (id) => [...reports.values()].filter(r => r.live && (r.routes || []).includes(id)), onChange: (f) => listeners.push(f) };
  }
  window.PPReports = { init };
})();
