/* PARA-PO voice understanding (shared by the server and the driver page).

   Why this exists: browser speech recognition is built for English and Tagalog. For Bisaya (Cebuano), Chavacano and
   Tausug it writes down what it THINKS it heard, so words come out spelled wrong ("pono", "punu", "fool" for "puno"/"full").
   So instead of exact matching, every word is "folded" to a rough sound (o=u, e=i, f=p, c=k, double letters collapsed...)
   and compared with a small edit-distance allowance. Words are listed per language in LEX below: to teach it a new word,
   add it to the right list. Nothing else needs to change.

   PPVoiceNLU.parse(text, { routes })  -> null | { action, value, conf, suggest }
        action: set_full | set_open | set_count | add | status | set_route | need_route
        routes: [{ id, stops: [..] }]   (the route catalog)
   PPVoiceNLU.confirm(text)            -> 'yes' | 'no' | null
   PPVoiceNLU.say(lang, cmd)           -> { say, ask }   spoken confirmation in en | tl | ceb | cbk (tsg falls back to English)
*/
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PPVoiceNLU = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------------- text helpers ---------------- */
  const strip = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function norm(s) {
    return strip(s)
      .replace(/(\d)\s*[-\u2013]\s*(\d)/g, '$1 $2')
      .replace(/['\u2019`]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\bsta\b/g, 'santa').replace(/\bsto\b/g, 'santo')
      .trim();
  }
  // rough sound of a word: the spelling differences between English, Spanish, Tagalog and Bisaya mostly disappear
  function fold(w) {
    return String(w)
      .replace(/ph/g, 'p').replace(/ck/g, 'k').replace(/qu/g, 'k').replace(/^ll/, 'y').replace(/([aeiou])ll(?=[aeiou])/g, '$1y')
      .replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k')
      .replace(/[fv]/g, (m) => (m === 'f' ? 'p' : 'b'))
      .replace(/z/g, 's').replace(/j/g, 'h').replace(/x/g, 'ks')
      .replace(/o/g, 'u').replace(/e/g, 'i')
      .replace(/(.)\1+/g, '$1')
      .replace(/h$/, '');
  }
  function lev(a, b, max) {   // edit distance with adjacent swaps, gives up early above max
    if (a === b) return 0;
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > max) return max + 1;
    let p2 = null, p1 = Array.from({ length: lb + 1 }, (_, j) => j);
    for (let i = 1; i <= la; i++) {
      const cur = [i];
      let rowMin = i;
      for (let j = 1; j <= lb; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        let v = Math.min(p1[j] + 1, cur[j - 1] + 1, p1[j - 1] + cost);
        if (p2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
        cur[j] = v; if (v < rowMin) rowMin = v;
      }
      if (rowMin > max) return max + 1;
      p2 = p1; p1 = cur;
    }
    return p1[lb];
  }
  const allow = (len) => (len <= 3 ? 0 : len <= 6 ? 1 : 2);     // how many letters may differ
  const same = (tokF, lexF) => tokF === lexF || lev(tokF, lexF, allow(lexF.length)) <= allow(lexF.length);

  /* ---------------- word lists (add words here) ---------------- */
  // en = English, tl = Tagalog, ceb = Bisaya/Cebuano, cbk = Chavacano, tsg = Tausug (Tausug speakers often mix in the others)
  const LEX = {
    full: [
      'full', 'fully', 'puno', 'puno na', 'napuno', 'punuan', 'siksik', 'lapaw', 'lleno', 'lleno ya', 'ya lleno', 'lleno na', 'busog',
      'wala nang upuan', 'wala na upuan', 'wala nay lugar', 'wala nay space', 'wala nay puwesto', 'walay lugar', 'no hay lugar', 'no hay mas lugar', 'no more room', 'no more seats', 'sold out', 'siksikan'
    ],
    open: [
      'open', 'reopen', 'reopened', 'empty', 'bakante', 'vacante', 'vacio', 'abierto', 'bukas', 'buksan', 'ablihi', 'ablihan', 'abri', 'abrir',
      'may upuan', 'may lugar', 'naa pay lugar', 'naa pay space', 'hay lugar', 'hay mas lugar', 'pwede pa', 'puede pa', 'not full', 'no longer full',
      'dili na puno', 'di na puno', 'hindi na puno', 'wala na puno', 'ya no lleno', 'no ya lleno', 'no mas lleno', 'not lleno'
    ],
    add: [
      'add', 'plus', 'dagdag', 'dagdagan', 'magdagdag', 'dugang', 'dugangi', 'magdugang', 'agrega', 'agregar', 'mas',
      'one more', 'another', 'isa pa', 'usa pa', 'uno mas', 'otro mas', 'sumakay', 'nisakay', 'misakay', 'may sumakay', 'boarded', 'got on', 'subio', 'ta sakay', 'ya sakay', 'ya monta', 'monta'
    ],
    remove: [
      'remove', 'minus', 'less', 'subtract', 'bawas', 'bawasan', 'magbawas', 'bawasi', 'kuha', 'kuhaa', 'kuhaon', 'alis', 'umalis', 'bumaba', 'baba', 'nagbaba', 'bumaba na',
      'manaog', 'nanaog', 'naog', 'quita', 'quitar', 'baja', 'bajo', 'bajar', 'got off', 'alighted', 'ya baja'
    ],
    set: [
      'set', 'count', 'total', 'passenger', 'passengers', 'pasahero', 'pasaheros', 'pasajero', 'pasajeros', 'sakay', 'nakasakay', 'ilagay', 'itakda', 'butang', 'ibutang', 'pone', 'pon', 'gawing', 'make it'
    ],
    status: [
      'status', 'report', 'kumusta', 'kamusta', 'how many', 'ilan', 'ilan na', 'pila', 'pila ka', 'unsa', 'sino', 'cuantos', 'cuanto', 'estado', 'quien',
      'waiting', 'naghihintay', 'naghuwat', 'naghulat', 'nagaespera', 'ta espera', 'who is waiting', 'sino naghihintay', 'pila ka pasahero', 'ilan ang pasahero', 'how many passengers', 'any passengers'
    ],
    route: ['route', 'routes', 'ruta', 'rota', 'la ruta', 'el ruta', 'mi ruta', 'my route', 'ang ruta'],
    change: [
      'change', 'switch', 'update', 'set route', 'palit', 'palitan', 'baguhin', 'lipat', 'ilipat', 'lumipat', 'ilis', 'ilisan', 'ilisi', 'ilisang', 'baylo', 'baylohi', 'usba', 'usbon', 'usbi',
      'cambia', 'cambiar', 'cambio', 'mudar', 'go to', 'punta', 'adto', 'adtoon', 'ayo'
    ]
  };
  const NEG = ['not', 'no', 'hindi', 'hinde', 'di', 'dili', 'wala', 'ayaw', 'ya no', 'no ya', 'never'];
  const YES = ['yes', 'yeah', 'yep', 'yup', 'yas', 'ya', 'confirm', 'confirmed', 'okay', 'ok', 'sure', 'go', 'go ahead', 'do it', 'sige', 'sigi', 'sigue', 'oo', 'opo', 'oho', 'tama', 'si', 'sip', 'dayon', 'oo gyud', 'claro', 'bueno', 'dale', 'ayos', 'correct', 'right', 'confirma', 'tuloy', 'tuloy na', 'yes po', 'sige po', 'hoo', 'huu'];
  const NO = ['no', 'nope', 'nah', 'cancel', 'cancelled', 'stop', 'hindi', 'hinde', 'huwag', 'wag', 'ayaw', 'dili', 'dili gyud', 'cancela', 'cancelar', 'para', 'dae', 'hindi po', 'no po', 'ayaw na', 'never mind', 'nevermind'];

  // words that carry no meaning for a route name
  const STOP = new Set(['to', 'the', 'my', 'is', 'in', 'on', 'at', 'for', 'please', 'po', 'na', 'ang', 'sa', 'ko', 'ng', 'nang', 'naman', 'lang', 'ra', 'nga', 'ug', 'og', 'kay', 'para', 'a', 'an', 'its', 'now', 'karon', 'ngayon', 'ahora', 'el', 'la', 'de', 'del', 'mi', 'si', 'ya', 'pa', 'pls', 'plz', 'i', 'want', 'wants', 'gusto', 'quiero', 'will', 'be', 'sir', 'driver', 'jeep', 'jeepney']);

  /* ---------------- numbers ---------------- */
  const NUMS = {
    0: ['zero', 'cero'],
    1: ['one', 'isa', 'isang', 'usa', 'uno', 'una', 'hambuuk', 'hambuk'],
    2: ['two', 'dalawa', 'dalawang', 'duha', 'duhang', 'dos', 'duwa'],
    3: ['three', 'tatlo', 'tatlong', 'tulo', 'tulong', 'tres'],
    4: ['four', 'apat', 'upat', 'kwatro', 'cuatro', 'quatro'],
    5: ['five', 'lima', 'singko', 'cinco'],
    6: ['six', 'anim', 'unom', 'unum', 'sais', 'seis'],
    7: ['seven', 'pito', 'pitu', 'siyete', 'siete'],
    8: ['eight', 'walo', 'walu', 'otso', 'ocho'],
    9: ['nine', 'siyam', 'nuwebe', 'nueve'],
    10: ['ten', 'sampu', 'sampung', 'napulo', 'dyes', 'diez', 'hangpu', 'sapulu'],
    11: ['eleven', 'onse', 'once', 'labingisa', 'labinisa'], 12: ['twelve', 'dose', 'doce', 'labindalawa'], 13: ['thirteen', 'trese', 'trece', 'labintatlo'], 14: ['fourteen', 'katorse', 'catorce', 'labingapat'],
    15: ['fifteen', 'kinse', 'quince', 'labinlima'], 16: ['sixteen', 'disisais', 'dieciseis', 'labinganim', 'labinanim'], 17: ['seventeen', 'disisiyete', 'diecisiete', 'labimpito'],
    18: ['eighteen', 'disiotso', 'dieciocho', 'labingwalo'], 19: ['nineteen', 'disinuwebe', 'diecinueve', 'labinsiyam'], 20: ['twenty', 'bente', 'beinte', 'baynte', 'veinte']
  };
  const TENS = ['ten', 'sampu', 'sampung', 'napulo', 'dyes', 'diez', 'hangpu', 'sapulu', 'labing', 'labin', 'napulog', 'dieci'];
  const JOIN = new Set(['ug', 'og', 'at', 'y', 'and', 'na', 'ka']);
  const NUMS_F = []; for (const v in NUMS) for (const w of NUMS[v]) NUMS_F.push([fold(w), Number(v), w.length]);
  const TENS_F = TENS.map(fold);

  function numAt(toks, i) {   // number starting at token i -> { value, len } or null
    const t = toks[i];
    if (/^\d{1,2}$/.test(t)) return { value: Number(t), len: 1 };
    const f = fold(t);
    if (TENS_F.some((x) => same(f, x)) && !/^\d/.test(t)) {
      let j = i + 1;
      while (j < toks.length && JOIN.has(toks[j])) j++;
      if (j < toks.length) { const u = exactNum(toks[j]); if (u !== null && u >= 1 && u <= 9) return { value: 10 + u, len: j - i + 1 }; }
    }
    const v = exactNum(t);
    return v === null ? null : { value: v, len: 1 };
  }
  function exactNum(t) {
    if (/^\d{1,2}$/.test(t)) return Number(t);
    const f = fold(t);
    for (const [wf, v, rawLen] of NUMS_F) {
      if (f === wf) return v;
      if (rawLen >= 7 && lev(f, wf, 1) <= 1) return v;     // only long number words (seventeen...) may be misspelled
    }
    return null;
  }
  function findNumber(toks) {
    for (let i = 0; i < toks.length; i++) { const n = numAt(toks, i); if (n) return Object.assign(n, { at: i }); }
    return null;
  }

  /* ---------------- phrase scanning ---------------- */
  const LEXF = {};
  for (const k in LEX) LEXF[k] = LEX[k].map((p) => p.split(' ').map((w) => fold(w)));
  function scan(toks, tokF) {   // every phrase found in the text: { intent, start, len, exact }
    const hits = [];
    const isNum = toks.map((t) => exactNum(t) !== null);   // number words ("duha", "uno") are never mistaken for other words
    for (const intent in LEXF) {
      for (const ph of LEXF[intent]) {
        for (let i = 0; i + ph.length <= toks.length; i++) {
          let ok = true, exact = true;
          for (let k = 0; k < ph.length; k++) {
            if (tokF[i + k] === ph[k]) continue;
            exact = false;
            if (isNum[i + k] || !same(tokF[i + k], ph[k])) { ok = false; break; }
          }
          if (ok) hits.push({ intent, start: i, len: ph.length, exact });
        }
      }
    }
    return hits;
  }
  const PRIORITY = ['open', 'full', 'remove', 'add', 'set', 'status'];

  function inList(list, toks, tokF) {   // does the text contain one of the phrases (fuzzy)?
    const hit = [];
    for (const ph of list) {
      const w = ph.split(' ').map(fold);
      for (let i = 0; i + w.length <= toks.length; i++) {
        let ok = true;
        for (let k = 0; k < w.length; k++) if (!same(tokF[i + k], w[k])) { ok = false; break; }
        if (ok) hit.push({ start: i, len: w.length });
      }
    }
    return hit;
  }
  function confirm(text) {
    const alts = Array.isArray(text) ? text : [text];
    let yes = 0, no = 0;
    for (const a of alts) {
      const toks = norm(a).split(' ').filter(Boolean);
      if (!toks.length || toks.length > 6) continue;
      const tf = toks.map(fold);
      const ex = (list) => list.some((ph) => { const w = ph.split(' ').map(fold); for (let i = 0; i + w.length <= tf.length; i++) if (w.every((x, k) => tf[i + k] === x)) return true; return false; });
      let y = ex(YES), n = ex(NO);                              // exact words first, so "dili" is not read as "dale"
      if (!y && !n) { y = inList(YES, toks, tf).length > 0; n = inList(NO, toks, tf).length > 0; }
      if (y && !n) yes++; else if (n && !y) no++;
    }
    return yes > no ? 'yes' : no > yes ? 'no' : null;
  }

  /* ---------------- route matching ---------------- */
  const ALIASES = {
    'SINNUNUC': ['sinunuc', 'sinunoc', 'sinonok', 'sinunuk'],
    'ZONE IV': ['zone 4', 'zone four', 'zone iv', 'zona 4', 'zona cuatro', 'zone apat', 'zone upat', 'zone kwatro'],
    'AIRPORT': ['airport', 'paliparan', 'aeropuerto', 'zamboanga airport'],
    'ZCMC': ['zcmc', 'medical center', 'city medical center'],
    'ATENEO': ['ateneo', 'adzu'],
    'SOUTHWAY': ['southway', 'south way', 'southway square'],
    'MINDPRO': ['mindpro', 'mind pro', 'sm', 'sm mindpro', 'sm city'],
    'BUS TERMINAL': ['bus terminal', 'terminal', 'bus station'],
    'TETUAN': ['kcc', 'kcc mall', 'tetuan'],
    'BALIWASAN': ['wmsu', 'baliwasan'],
    'SAN JOSE GUSU': ['san jose', 'gusu', 'san jose gusu'],
    'STA MARIA': ['santa maria'], 'STA BARBARA': ['santa barbara'], 'STA CATALINA': ['santa catalina'],
    'RIO HONDO': ['rio hondo', 'riohondo'], 'TALUKSANGAY': ['taluksangay', 'taluk sangay'], 'CAMINO NUEVO': ['camino nuevo']
  };
  function routeCandidates(routes) {
    const out = [];
    for (const r of routes || []) {
      const names = new Set([r.id, ...(r.stops || []), ...(ALIASES[r.id] || [])]);
      for (const n of names) {
        const t = norm(n).replace(/\s+/g, ' ');
        if (t) out.push({ id: r.id, key: fold(t).replace(/ /g, ''), n: t.split(' ').length, raw: t });
      }
    }
    return out;
  }
  const sim = (a, b) => {
    const m = Math.max(a.length, b.length), max = Math.ceil(m * 0.34);
    const d = lev(a, b, max);
    return d > max ? 0 : 1 - d / m;
  };
  // best route for the words that are left after removing filler words. Returns { id, score, others[] }
  function matchRoute(toks, routes) {
    const cands = routeCandidates(routes);
    const words = toks.filter((t) => !STOP.has(t));
    const best = new Map();       // route id -> best score
    for (let n = 1; n <= 4; n++) {
      for (let i = 0; i + n <= words.length; i++) {
        const key = fold(words.slice(i, i + n).join(' ')).replace(/ /g, '');
        if (words.slice(i, i + n).join('').length < 3) continue;
        for (const c of cands) {
          if (Math.abs(c.n - n) > 1) continue;
          let s = sim(key, c.key);
          if (s && key.length <= 4 && s < 1) s = 0;               // very short words must match exactly
          if (s >= 0.72 && s > (best.get(c.id) || 0)) best.set(c.id, s);
        }
      }
    }
    const ranked = [...best.entries()].sort((a, b) => b[1] - a[1]);
    if (!ranked.length) return null;
    return { id: ranked[0][0], score: ranked[0][1], others: ranked.slice(1, 4).filter((r) => ranked[0][1] - r[1] < 0.08).map((r) => r[0]) };
  }

  /* ---------------- parse ---------------- */
  function parse(text, ctx) {
    const toks = norm(text).split(' ').filter(Boolean);
    if (!toks.length) return null;
    const tokF = toks.map(fold);
    const hits = scan(toks, tokF);
    const has = (k) => hits.some((h) => h.intent === k);
    const num = findNumber(toks);
    const routes = (ctx && ctx.routes) || [];

    // 1. changing the route
    const routeTrig = has('route'), changeVerb = has('change');
    if (routeTrig || changeVerb) {
      const used = new Set();
      hits.filter((h) => h.intent === 'route' || h.intent === 'change').forEach((h) => { for (let k = 0; k < h.len; k++) used.add(h.start + k); });
      const rest = toks.filter((_, i) => !used.has(i));
      const m = matchRoute(rest, routes);
      if (m && (routeTrig || m.score >= 0.8)) {
        if (m.others.length && m.score < 0.95) return { action: 'need_route', suggest: [m.id, ...m.others], conf: 0.5 };
        return { action: 'set_route', value: m.id, conf: 0.6 + 0.4 * m.score };
      }
      if (routeTrig) return { action: 'need_route', suggest: [], conf: 0.3 };
    }

    // 2. the strongest word or phrase decides: longer phrases win ("dili na puno" beats "puno")
    const real = hits.filter((h) => h.intent !== 'route' && h.intent !== 'change');
    if (real.length) {
      real.sort((a, b) => (b.len - a.len) || (PRIORITY.indexOf(a.intent) - PRIORITY.indexOf(b.intent)) || ((b.exact ? 1 : 0) - (a.exact ? 1 : 0)));
      let top = real[0];
      if (top.intent === 'full') {                                // "not full", "ya no lleno"
        const before = toks.slice(Math.max(0, top.start - 3), top.start).map(fold);
        if (before.some((w) => NEG.some((n) => n.split(' ').every((p) => same(w, fold(p)))))) top = { intent: 'open', start: top.start, len: top.len, exact: false };
      }
      const conf = 0.7 + 0.1 * Math.min(top.len, 3) + (top.exact ? 0.05 : 0);
      const setHit = real.find((h) => h.intent === 'set');
      switch (top.intent) {
        case 'open': return { action: 'set_open', conf };
        case 'full': return { action: 'set_full', conf };
        case 'add': return { action: 'add', value: num ? num.value : 1, conf };
        case 'remove': return { action: 'add', value: -(num ? num.value : 1), conf };
        case 'set':
          if (num !== null) return { action: 'set_count', value: num.value, conf };
          return has('status') ? { action: 'status', conf: 0.6 } : null;
        case 'status':
          if (num !== null && setHit) return { action: 'set_count', value: num.value, conf: 0.7 };
          return { action: 'status', conf };
      }
    }

    // 3. just a number ("twelve") means a passenger count; just a place ("Cawit") means that route
    if (num !== null && toks.length <= 2) return { action: 'set_count', value: num.value, conf: 0.5 };
    if (toks.length <= 4) {
      const m = matchRoute(toks, routes);
      if (m && m.score >= 0.85 && !m.others.length) return { action: 'set_route', value: m.id, conf: 0.55 + 0.3 * m.score };
    }
    return null;
  }

  /* ---------------- spoken confirmations ---------------- */
  const T = {
    en: {
      set_full: () => 'Mark the jeepney as full.', set_open: () => 'Reopen the jeepney for passengers.',
      set_count: (n) => `Set the passenger count to ${n}.`,
      add: (n) => (n > 0 ? `Add ${n} passenger${n === 1 ? '' : 's'}.` : `Remove ${-n} passenger${n === -1 ? '' : 's'}.`),
      set_route: (r) => `Change your route to ${r}.`, ask: 'Say yes to confirm.'
    },
    tl: {
      set_full: () => 'Markahan ang jeep bilang puno.', set_open: () => 'Buksan muli ang jeep para sa pasahero.',
      set_count: (n) => `Itakda sa ${n} ang bilang ng pasahero.`,
      add: (n) => (n > 0 ? `Dagdagan ng ${n} pasahero.` : `Bawasan ng ${-n} pasahero.`),
      set_route: (r) => `Palitan ang ruta sa ${r}.`, ask: 'Sabihin ang oo para kumpirmahin.'
    },
    ceb: {
      set_full: () => 'Markahi ang jeep nga puno na.', set_open: () => 'Ablihi usab ang jeep alang sa pasahero.',
      set_count: (n) => `Ibutang sa ${n} ang ihap sa pasahero.`,
      add: (n) => (n > 0 ? `Dugangan og ${n} ka pasahero.` : `Kuhaan og ${-n} ka pasahero.`),
      set_route: (r) => `Usbon ang ruta ngadto sa ${r}.`, ask: 'Ingna ang oo aron makumpirma.'
    },
    cbk: {
      set_full: () => 'Marka el jeep como lleno.', set_open: () => 'Abri otra vez el jeep para pasajero.',
      set_count: (n) => `Pone ${n} el cuenta de pasajero.`,
      add: (n) => (n > 0 ? `Agrega ${n} pasajero.` : `Quita ${-n} pasajero.`),
      set_route: (r) => `Cambia el ruta para ${r}.`, ask: 'Dici si para confirma.'
    }
  };
  function say(lang, cmd) {
    const t = T[lang] || T.en;
    const f = t[cmd.action];
    return { say: f ? f(cmd.value) : '', ask: t.ask };
  }

  return { parse, confirm, say, norm, fold, matchRoute, LEX };
});
