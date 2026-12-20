/* PARA-PO 3D map kit  (MapLibre GL JS 4.x + three.js r152)
   Gives the passenger and driver pages:
     - a tilted, rotating map (Google-Maps-style driving view)
     - 3D jeepney / person / flag models drawn on the map
     - smooth movement and heading for jeepneys
     - coloured road lines that follow the road (OSRM) with a distance/time label
   Load AFTER maplibre-gl.js and three.min.js:  <script src="/pp3d.js"></script> */
(function () {
  'use strict';

  var ML = window.maplibregl, THREE = window.THREE;
  var DEG = Math.PI / 180;
  var ORIGIN = [122.0588, 6.9273];   // [lon, lat] origin of the 3D scene (Zamboanga City)
  var IDLE_PITCH = 45;               // slight tilt when not navigating, so the 3D models can be seen

  var OSM_STYLE = {
    version: 8,
    sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' } },
    layers: [{ id: 'osm', type: 'raster', source: 'osm' }]
  };

  /* ---------- small helpers ---------- */
  function normDeg(a) { return ((a % 360) + 360) % 360; }
  function angDiff(a, b) { return ((b - a + 540) % 360) - 180; }          // shortest signed turn from a to b
  function hav(a, b) {                                                      // metres between two [lat, lon]
    var R = 6371e3, dLat = (b[0] - a[0]) * DEG, dLon = (b[1] - a[1]) * DEG;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[0] * DEG) * Math.cos(b[0] * DEG) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  }
  function bearingTo(a, b) {                                                // compass bearing from a to b, degrees
    var dy = (b[0] - a[0]) * 110540, dx = (b[1] - a[1]) * 111320 * Math.cos(a[0] * DEG);
    return normDeg(Math.atan2(dx, dy) / DEG);
  }
  function colorOK(c) { return typeof c === 'string' && /^(#[0-9a-f]{6}|hsl\(\d{1,3}, ?\d{1,3}%, ?\d{1,3}%\))$/i.test(c); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmtDist(m) { return m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m'; }
  function pathLen(pts) { var t = 0; for (var i = 1; i < pts.length; i++) t += hav(pts[i - 1], pts[i]); return t; }
  function pointAt(pts, target) {
    var acc = 0;
    for (var i = 1; i < pts.length; i++) {
      var seg = hav(pts[i - 1], pts[i]);
      if (seg > 0 && acc + seg >= target) {
        var f = (target - acc) / seg;
        return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f];
      }
      acc += seg;
    }
    return pts[pts.length - 1];
  }
  // Keep only the part of a fetched road that is still AHEAD of point p (so remaining distance only shrinks).
  function trimFrom(coords, p) {
    if (coords.length < 2) return coords;
    var mx = 111320 * Math.cos(p[0] * DEG), my = 110540, best = Infinity, bi = 1, bp = coords[0];
    for (var i = 1; i < coords.length; i++) {
      var a = coords[i - 1], b = coords[i];
      var ax = (a[1] - p[1]) * mx, ay = (a[0] - p[0]) * my;
      var dx = (b[1] - p[1]) * mx - ax, dy = (b[0] - p[0]) * my - ay;
      var l2 = dx * dx + dy * dy;
      var t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
      var d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < best) { best = d; bi = i; bp = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
    }
    return [bp].concat(coords.slice(bi));
  }
  function fetchJSON(url, ms) {
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, ms || 8000);
    return fetch(url, { signal: ctl.signal }).then(function (r) { return r.json(); }).finally(function () { clearTimeout(t); });
  }

  /* ---------- styles for labels (injected once) ---------- */
  var css = document.createElement('style');
  css.textContent =
    '.pp-label{font:700 11px Inter,system-ui,sans-serif;white-space:nowrap;color:var(--jc,#a3e635);background:rgba(0,0,0,.82);border:1px solid var(--jc,#a3e635);padding:2px 7px;border-radius:5px;pointer-events:none;transition:opacity .2s}' +
    '.pp-label.full{background:#ef4444;color:#fff;border-color:#ef4444}' +
    '.pp-label.dim{opacity:.45}' +
    '.pp-label.est{color:#fbbf24;border:1px dashed #fbbf24;animation:ppEst 1.6s ease-in-out infinite}' +
    '@keyframes ppEst{50%{opacity:.6}}' +
    '.pp-road-label{display:inline-block;white-space:nowrap;color:#000;font:700 13px Inter,system-ui,sans-serif;padding:6px 12px;border-radius:999px;border:2px solid #0b0b0b;box-shadow:0 4px 12px rgba(0,0,0,.55);pointer-events:none}' +
    '.maplibregl-ctrl-attrib{font-size:10px}';
  document.head.appendChild(css);

  /* ---------- 3D models (units: metres, x = east, y = north, z = up; a jeepney faces +y) ---------- */
  function mat(color, opts) {
    var o = { color: color, side: THREE.DoubleSide };
    if (opts) for (var k in opts) o[k] = opts[k];
    return new THREE.MeshLambertMaterial(o);
  }
  function basic(color) { return new THREE.MeshBasicMaterial({ color: color, side: THREE.DoubleSide }); }
  function box(w, l, h, x, y, z, m) { var s = new THREE.Mesh(new THREE.BoxGeometry(w, l, h), m); s.position.set(x, y, z); return s; }
  function cylZ(rt, rb, h, x, y, z, m) { var g = new THREE.CylinderGeometry(rt, rb, h, 14); g.rotateX(Math.PI / 2); var s = new THREE.Mesh(g, m); s.position.set(x, y, z); return s; }
  function cylX(r, w, x, y, z, m) { var g = new THREE.CylinderGeometry(r, r, w, 16); g.rotateZ(Math.PI / 2); var s = new THREE.Mesh(g, m); s.position.set(x, y, z); return s; }
  function ball(r, x, y, z, m) { var s = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), m); s.position.set(x, y, z); return s; }

  function buildJeep(e, color) {
    var g = e.group;
    var body = mat(color), roof = mat(color);
    var white = mat(0xf2f2f2), glass = mat(0x15202e), dark = mat(0x1c1c1c), chrome = mat(0xcfd3d8);
    e.colorMats = [body, roof];
    g.add(box(2.2, 6.9, 0.9, 0, 0, 0.95, body));              // lower body
    g.add(box(2.24, 6.92, 0.12, 0, 0, 1.32, white));          // white stripe along the side
    g.add(box(2.0, 1.8, 0.2, 0, 2.55, 1.5, body));            // hood
    g.add(box(2.12, 5.0, 1.1, 0, -0.9, 2.0, body));           // passenger cabin
    g.add(box(2.16, 4.5, 0.5, 0, -0.9, 2.1, glass));          // window band
    g.add(box(1.9, 0.08, 0.6, 0, 1.62, 2.1, glass));          // windshield
    g.add(box(2.3, 5.4, 0.14, 0, -0.9, 2.62, roof));          // roof (coloured, so the jeepney is easy to tell apart from above)
    g.add(box(0.5, 5.0, 0.04, 0, -0.9, 2.71, white));         // roof stripe
    [[1.08, 2.3], [-1.08, 2.3], [1.08, -2.0], [-1.08, -2.0]].forEach(function (p) { g.add(cylX(0.45, 0.3, p[0], p[1], 0.45, dark)); });
    g.add(box(2.3, 0.3, 0.28, 0, 3.5, 0.6, chrome));          // front bumper
    g.add(box(2.3, 0.3, 0.28, 0, -3.5, 0.6, chrome));         // rear bumper
    g.add(box(1.1, 0.06, 0.4, 0, 3.46, 1.0, dark));           // grille
    [-0.75, 0.75].forEach(function (x) {
      g.add(box(0.32, 0.1, 0.22, x, 3.47, 1.15, basic(0xfff2a8)));   // headlights
      g.add(box(0.28, 0.08, 0.2, x, -3.47, 1.15, basic(0xff3b30)));  // tail lights
    });
    e.fullMesh = box(1.2, 0.35, 0.22, 0, -0.9, 2.85, basic(0xff2d2d)); // red bar on the roof when the jeepney is full
    e.fullMesh.visible = false;
    g.add(e.fullMesh);
  }

  function buildPerson(e, color) {
    var g = e.group, shirt = mat(color), skin = mat(0xf1c27d), jeans = mat(0x2b3a55);
    e.colorMats = [shirt];
    g.add(cylZ(0.5, 0.5, 0.05, 0, 0, 0.025, shirt));          // coloured disc under the feet
    g.add(cylZ(0.11, 0.11, 0.85, -0.13, 0, 0.45, jeans));     // legs
    g.add(cylZ(0.11, 0.11, 0.85, 0.13, 0, 0.45, jeans));
    g.add(cylZ(0.26, 0.22, 0.75, 0, 0, 1.22, shirt));         // body
    g.add(ball(0.2, 0, 0, 1.8, skin));                        // head
    g.add(cylZ(0.07, 0.07, 0.6, -0.34, 0, 1.15, shirt));      // arm down
    var arm = cylZ(0.07, 0.07, 0.65, 0.4, 0, 1.85, skin);     // arm up, hailing a jeepney
    arm.rotation.y = -0.35;
    g.add(arm);
  }

  function buildFlag(e, color) {
    var g = e.group, cloth = mat(color), pole = mat(0xdddddd), white = mat(0xffffff);
    e.colorMats = [cloth];
    g.add(cylZ(0.4, 0.45, 0.12, 0, 0, 0.06, pole));           // base
    g.add(cylZ(0.06, 0.06, 4.0, 0, 0, 2.0, pole));            // pole
    g.add(box(1.7, 0.06, 1.1, 0.9, 0, 3.45, cloth));          // banner
    g.add(box(0.4, 0.08, 0.4, 0.55, 0, 3.75, white));         // two white squares, like a finish flag
    g.add(box(0.4, 0.08, 0.4, 1.35, 0, 3.15, white));
    g.add(ball(0.1, 0, 0, 4.05, pole));
  }

  var KINDS = {
    jeep:   { build: buildJeep,   nominal: 7.0, px: 56, lab: 0.55, color: '#a3e635' },
    person: { build: buildPerson, nominal: 2.0, px: 38, lab: 1.05, color: '#a3e635' },
    flag:   { build: buildFlag,   nominal: 4.2, px: 54, lab: 1.05, color: '#38bdf8' }
  };

  function circleFeature(c, r, color) {
    var pts = [], dLat = r / 110540, dLon = r / (111320 * Math.cos(c[0] * DEG));
    for (var i = 0; i <= 40; i++) { var a = i / 40 * 2 * Math.PI; pts.push([c[1] + dLon * Math.cos(a), c[0] + dLat * Math.sin(a)]); }
    return { type: 'Feature', properties: { color: color }, geometry: { type: 'Polygon', coordinates: [pts] } };
  }

  /* ---------- the map ---------- */
  function Map3D(container, opts) {
    var self = this;
    this.opts = opts = opts || {};
    this.ents = new Map();
    this.ready = false; this.readyCbs = [];
    this.follow_ = null; this.polyN = 0;
    this.lastT = performance.now(); this.lastRing = 0; this.ringsDirty = false;
    if (!ML || !THREE) {
      var box0 = document.getElementById(container);
      if (box0) box0.innerHTML = '<div style="padding:24px;color:#ef4444;font:14px sans-serif">The 3D map could not load. Check your internet connection and reload.</div>';
      throw new Error('[pp3d] MapLibre or three.js is missing');
    }
    var c = opts.center || [6.9273, 122.0588];
    this.map = new ML.Map({
      container: container, style: OSM_STYLE, center: [c[1], c[0]], zoom: opts.zoom || 14,
      pitch: opts.pitch != null ? opts.pitch : IDLE_PITCH, bearing: 0, maxPitch: 75, maxZoom: 20,
      attributionControl: false
    });
    this.map.addControl(new ML.AttributionControl({ compact: true }), 'bottom-right');
    if (opts.nav !== false) this.map.addControl(new ML.NavigationControl({ visualizePitch: true }), 'top-right');
    this.map.on('load', function () { self._init(); });
    new MutationObserver(function () { self._applyTheme(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    requestAnimationFrame(function loop() { self._tick(); requestAnimationFrame(loop); });
  }

  Map3D.prototype.onReady = function (cb) { if (this.ready) cb(); else this.readyCbs.push(cb); };

  Map3D.prototype._init = function () {
    var m = this.map;
    m.addSource('pp-rings', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addLayer({ id: 'pp-rings-fill', type: 'fill', source: 'pp-rings', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.1 } });
    m.addLayer({ id: 'pp-rings-line', type: 'line', source: 'pp-rings', paint: { 'line-color': ['get', 'color'], 'line-width': 1.2, 'line-opacity': 0.8 } });
    m.addLayer(this._customLayer());
    this.ready = true;
    this._applyTheme();
    var cbs = this.readyCbs; this.readyCbs = [];
    cbs.forEach(function (cb) { try { cb(); } catch (e) { console.error(e); } });
    this.ringsDirty = true;
  };

  Map3D.prototype._applyTheme = function () {
    if (!this.ready) return;
    var dark = document.documentElement.getAttribute('data-theme') !== 'light';
    this.map.setPaintProperty('osm', 'raster-brightness-max', dark ? 0.82 : 1);
    this.map.setPaintProperty('osm', 'raster-contrast', dark ? 0.12 : 0);
  };

  Map3D.prototype._customLayer = function () {
    var self = this;
    var mc = ML.MercatorCoordinate.fromLngLat(ORIGIN, 0);
    var s = mc.meterInMercatorCoordinateUnits();
    return {
      id: 'pp-models', type: 'custom', renderingMode: '3d',
      onAdd: function (map, gl) {
        self.camera = new THREE.Camera();
        self.scene = new THREE.Scene();
        self.scene.add(new THREE.AmbientLight(0xffffff, 0.8));
        var sun = new THREE.DirectionalLight(0xffffff, 0.85);
        sun.position.set(0.5, -0.7, 1).normalize();
        self.scene.add(sun);
        self.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
        self.renderer.autoClear = false;
        self.ents.forEach(function (e) { self.scene.add(e.group); });   // models created before the layer existed
      },
      render: function (gl, matrix) {
        var mpp = 78271.517 * Math.cos(self.map.getCenter().lat * DEG) / Math.pow(2, self.map.getZoom());
        self.ents.forEach(function (e) {                                // keep a readable on-screen size at every zoom
          var k = Math.max(1, e.px * mpp / e.nominal);
          e.group.scale.set(k, k, k);
        });
        var m = new THREE.Matrix4().fromArray(matrix);
        var l = new THREE.Matrix4().makeTranslation(mc.x, mc.y, mc.z).scale(new THREE.Vector3(s, -s, s));
        self.camera.projectionMatrix = m.multiply(l);
        self.renderer.resetState();
        self.renderer.render(self.scene, self.camera);
      }
    };
  };

  /* ---------- entities: kind = 'jeep' | 'person' | 'flag' ---------- */
  Map3D.prototype.has = function (kind, id) { return this.ents.has(kind + ':' + id); };

  Map3D.prototype.upsert = function (kind, id, o) {
    o = o || {};
    var e = this.ents.get(kind + ':' + id);
    if (!e) {
      if (!KINDS[kind] || !Number.isFinite(o.lat) || !Number.isFinite(o.lon)) return null;
      e = this._create(kind, id, o);
    }
    this._update(e, o);
    return e;
  };

  Map3D.prototype._create = function (kind, id, o) {
    var K = KINDS[kind], color = colorOK(o.color) ? o.color : K.color;
    var e = {
      key: kind + ':' + id, kind: kind, id: id, group: new THREE.Group(), nominal: K.nominal, px: K.px, lab: K.lab,
      cur: [o.lat, o.lon], from: [o.lat, o.lon], to: [o.lat, o.lon], t0: 0, dur: 1, lastFix: 0, placed: false, settle: false,
      heading: 0, targetHeading: 0, color: color, colorMats: [], fullMesh: null, label: null, ring: null, dim: false, full: false, text: ''
    };
    K.build(e, color);
    e.group.traverse(function (n) { n.frustumCulled = false; });
    this.ents.set(e.key, e);
    if (this.scene) this.scene.add(e.group);
    return e;
  };

  Map3D.prototype._update = function (e, o) {
    if (colorOK(o.color) && o.color !== e.color) {
      e.color = o.color;
      e.colorMats.forEach(function (m) { m.color.set(o.color); });
      if (e.ring) { e.ring.color = o.color; this.ringsDirty = true; }
    }
    if (o.ring !== undefined) {
      e.ring = o.ring ? { radius: Number(o.ring.radius) || 100, color: colorOK(o.ring.color) ? o.ring.color : e.color } : null;
      this.ringsDirty = true;
    }
    if (o.full !== undefined) { e.full = !!o.full; if (e.fullMesh) e.fullMesh.visible = e.full; }
    var opChanged = false;
    if (o.dim !== undefined && !!o.dim !== e.dim) { e.dim = !!o.dim; opChanged = true; }
    if (o.est !== undefined && !!o.est !== !!e.est) { e.est = !!o.est; opChanged = true; }     // estimated position: drawn see-through with a dashed label
    if (opChanged) this._opacity(e, e.dim ? 0.4 : (e.est ? 0.7 : 1));
    if (o.label !== undefined) e.text = o.label == null ? '' : String(o.label);
    this._label(e);
    if (Number.isFinite(o.lat) && Number.isFinite(o.lon)) this._setTarget(e, o.lat, o.lon, o.heading);
    if (this.map) this.map.triggerRepaint();
  };

  Map3D.prototype._opacity = function (e, op) {
    e.group.traverse(function (n) {
      if (n.material) { n.material.transparent = op < 1; n.material.opacity = op; n.material.needsUpdate = true; }
    });
  };

  Map3D.prototype._label = function (e) {
    if (!e.text) { if (e.label) { e.label.remove(); e.label = null; } return; }
    if (!e.label) {
      var el = document.createElement('div');
      el.className = 'pp-label';
      e.label = new ML.Marker({ element: el, anchor: 'bottom', offset: [0, -Math.round(e.px * e.lab)] }).setLngLat([e.cur[1], e.cur[0]]).addTo(this.map);
    }
    var node = e.label.getElement();
    node.textContent = e.text;
    node.style.setProperty('--jc', e.color);
    node.classList.toggle('full', !!e.full);
    node.classList.toggle('dim', !!e.dim);
    node.classList.toggle('est', !!e.est);
  };

  Map3D.prototype._setTarget = function (e, lat, lon, hint) {
    var now = performance.now(), to = [lat, lon], hasHint = typeof hint === 'number' && Number.isFinite(hint);
    var snap = e.kind !== 'jeep' || !e.placed || hav(e.cur, to) > 400;
    if (snap) {
      e.cur = e.from = e.to = to; e.t0 = now; e.dur = 1; e.lastFix = now; e.placed = true; e.settle = false;
      if (hasHint) e.heading = e.targetHeading = normDeg(hint);
      e.group.rotation.z = -e.heading * DEG;
      this._place(e); this.ringsDirty = true;
      return;
    }
    var gap = now - e.lastFix; e.lastFix = now;
    e.from = e.cur.slice(); e.to = to; e.t0 = now; e.dur = Math.min(6000, Math.max(600, gap)); e.settle = true;
    if (hasHint) e.targetHeading = normDeg(hint);
    else if (hav(e.from, e.to) > 6) e.targetHeading = bearingTo(e.from, e.to);
  };

  Map3D.prototype._place = function (e) {
    e.group.position.set((e.cur[1] - ORIGIN[0]) * 111320 * Math.cos(ORIGIN[1] * DEG), (e.cur[0] - ORIGIN[1]) * 110540, 0);
    if (e.label) e.label.setLngLat([e.cur[1], e.cur[0]]);
  };

  Map3D.prototype.remove = function (kind, id) {
    var key = kind + ':' + id, e = this.ents.get(key);
    if (!e) return;
    if (this.scene) this.scene.remove(e.group);
    e.group.traverse(function (n) { if (n.geometry) n.geometry.dispose(); if (n.material) n.material.dispose(); });
    if (e.label) e.label.remove();
    this.ents.delete(key);
    if (e.ring) this.ringsDirty = true;
    if (this.follow_ && this.follow_.key === key) this.follow_.last = null;
    this.map.triggerRepaint();
  };

  Map3D.prototype.get = function (kind, id) { return this.ents.get(kind + ':' + id) || null; };

  Map3D.prototype._updateRings = function () {
    var feats = [];
    this.ents.forEach(function (e) { if (e.ring) feats.push(circleFeature(e.cur, e.ring.radius, e.ring.color)); });
    var src = this.map.getSource('pp-rings');
    if (src) src.setData({ type: 'FeatureCollection', features: feats });
  };

  /* ---------- camera ---------- */
  Map3D.prototype.setInteractive = function (on) {
    var m = this.map, fn = on ? 'enable' : 'disable';
    ['dragPan', 'scrollZoom', 'touchZoomRotate', 'doubleClickZoom', 'dragRotate', 'keyboard', 'boxZoom'].forEach(function (h) { if (m[h]) m[h][fn](); });
  };

  Map3D.prototype._padding = function () {
    var h = this.map.getContainer().clientHeight;
    var side = (window.innerWidth > 768 && this.opts.sidebarPx) ? this.opts.sidebarPx : 0;
    return { top: Math.round(h * 0.38), bottom: 0, left: side, right: 0 };   // puts the vehicle in the lower third, like Google Maps
  };

  // Driving view: the camera sits behind the vehicle, tilted, and turns with it. The 3D model is the "arrow".
  Map3D.prototype.follow = function (kind, id, o) {
    o = o || {};
    var e = this.ents.get(kind + ':' + id);
    this.follow_ = { key: kind + ':' + id, zoom: o.zoom || 18, pitch: o.pitch || 60, bearing: e ? e.heading : this.map.getBearing(), last: null };
    this.map.stop();
    this.setInteractive(false);
  };

  Map3D.prototype.unfollow = function (o) {
    o = o || {};
    this.follow_ = null;
    this.setInteractive(true);
    var opt = { pitch: o.pitch != null ? o.pitch : IDLE_PITCH, bearing: 0, duration: 900, padding: { top: 0, bottom: 0, left: 0, right: 0 } };
    if (o.center) opt.center = [o.center[1], o.center[0]];
    if (o.zoom) opt.zoom = o.zoom;
    this.map.easeTo(opt);
  };

  Map3D.prototype.isFollowing = function () { return !!this.follow_; };

  Map3D.prototype.flyTo = function (lat, lon, zoom) {
    this.map.easeTo({ center: [lon, lat], zoom: zoom || 16, pitch: IDLE_PITCH, bearing: 0, duration: 800 });
  };

  Map3D.prototype.fit = function (points) {
    if (!points || !points.length) return;
    if (points.length < 2) return this.flyTo(points[0][0], points[0][1], 15);
    var b = new ML.LngLatBounds();
    points.forEach(function (p) { b.extend([p[1], p[0]]); });
    var desktop = window.innerWidth > 768;
    var pad = { top: 70, bottom: 70, left: (desktop && this.opts.sidebarPx) ? this.opts.sidebarPx + 40 : 50, right: 50 };
    var cam = this.map.cameraForBounds(b, { padding: pad, maxZoom: 17 });
    if (cam) this.map.easeTo({ center: cam.center, zoom: cam.zoom, pitch: IDLE_PITCH, bearing: 0, duration: 800 });
  };

  /* ---------- per-frame work ---------- */
  Map3D.prototype._tick = function () {
    var now = performance.now(), dt = Math.min(0.1, (now - this.lastT) / 1000 || 0.016), self = this, moving = false;
    this.lastT = now;
    if (document.hidden || !this.ready) return;

    this.ents.forEach(function (e) {
      if (e.kind === 'jeep' && e.settle) {                       // glide from the previous fix to the new one
        var u = Math.min(1, (now - e.t0) / e.dur);
        e.cur = [e.from[0] + (e.to[0] - e.from[0]) * u, e.from[1] + (e.to[1] - e.from[1]) * u];
        e.settle = u < 1;
        self._place(e); self.ringsDirty = true; moving = true;
      }
      var diff = angDiff(e.heading, e.targetHeading);            // turn smoothly
      if (diff !== 0) {
        e.heading = Math.abs(diff) > 0.15 ? normDeg(e.heading + diff * (1 - Math.exp(-dt / 0.3))) : e.targetHeading;
        e.group.rotation.z = -e.heading * DEG;
        moving = true;
      }
    });

    if (this.ringsDirty && now - this.lastRing > 90) { this.ringsDirty = false; this.lastRing = now; this._updateRings(); }

    var f = this.follow_;
    if (f) {
      var fe = this.ents.get(f.key);
      if (fe) {
        f.bearing = normDeg(f.bearing + angDiff(f.bearing, fe.heading) * (1 - Math.exp(-dt / 0.9)));   // the camera turns a little slower than the vehicle
        var pad = this._padding();
        var sig = fe.cur[0].toFixed(7) + ',' + fe.cur[1].toFixed(7) + ',' + f.bearing.toFixed(2) + ',' + f.zoom + ',' + f.pitch + ',' + pad.top + ',' + pad.left;
        if (sig !== f.last) {
          f.last = sig;
          this.map.jumpTo({ center: [fe.cur[1], fe.cur[0]], bearing: f.bearing, pitch: f.pitch, zoom: f.zoom, padding: pad });
        }
      }
    }
    if (moving) this.map.triggerRepaint();
  };

  /* ---------- lines on the map ---------- */
  function PolyLine(m3d, color, width) {
    var self = this;
    this.m = m3d; this.id = 'pl' + (++m3d.polyN); this.color = color; this.width = width || 6;
    this.coords = []; this.dashed = false; this.added = false; this.dead = false;
    m3d.onReady(function () { self._add(); });
  }
  PolyLine.prototype._data = function () {
    if (this.coords.length < 2) return { type: 'FeatureCollection', features: [] };
    return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: this.coords.map(function (c) { return [c[1], c[0]]; }) } };
  };
  PolyLine.prototype._add = function () {
    if (this.dead || this.added) return;
    var map = this.m.map, before = map.getLayer('pp-models') ? 'pp-models' : undefined;
    var lay = { 'line-cap': 'round', 'line-join': 'round' };
    map.addSource(this.id, { type: 'geojson', data: this._data() });
    map.addLayer({ id: this.id + '-c', type: 'line', source: this.id, layout: lay, paint: { 'line-color': '#0b0b0b', 'line-width': this.width + 5, 'line-opacity': 0.85 } }, before);
    map.addLayer({ id: this.id + '-s', type: 'line', source: this.id, layout: lay, paint: { 'line-color': this.color, 'line-width': this.width } }, before);
    map.addLayer({ id: this.id + '-d', type: 'line', source: this.id, layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' }, paint: { 'line-color': this.color, 'line-width': this.width, 'line-dasharray': [2, 1.6] } }, before);
    this.added = true;
    this._sync();
  };
  PolyLine.prototype._sync = function () {
    if (!this.added || this.dead) return;
    var map = this.m.map;
    map.getSource(this.id).setData(this._data());
    map.setLayoutProperty(this.id + '-s', 'visibility', this.dashed ? 'none' : 'visible');
    map.setLayoutProperty(this.id + '-d', 'visibility', this.dashed ? 'visible' : 'none');
    map.setPaintProperty(this.id + '-s', 'line-color', this.color);
    map.setPaintProperty(this.id + '-d', 'line-color', this.color);
  };
  PolyLine.prototype.set = function (coords, o) {
    if (this.dead) return;
    o = o || {};
    this.coords = coords || [];
    if (o.dashed !== undefined) this.dashed = !!o.dashed;
    if (o.color) this.color = o.color;
    this._sync();
  };
  PolyLine.prototype.remove = function () {
    if (this.dead) return;
    this.dead = true;
    if (!this.added) return;
    var map = this.m.map;
    ['-d', '-s', '-c'].forEach(function (s) { if (map.getLayer(this.id + s)) map.removeLayer(this.id + s); }, this);
    if (map.getSource(this.id)) map.removeSource(this.id);
  };

  // jeepney -> passenger along the real road (OSRM), with a live distance / time label
  function RoadLine(m3d, color, tag) {
    this.m = m3d; this.color = color; this.tag = tag || '';
    this.poly = new PolyLine(m3d, color, 7);
    this.label = null; this.road = null; this.shown = false; this.pending = false;
    this.fetchedAt = 0; this.fa = null; this.fb = null; this.token = 0; this.len = 0; this.a = null; this.b = null;
  }
  RoadLine.prototype.update = function (a, b) {
    this.a = a; this.b = b; this.shown = true;
    var moved = !this.fa || hav(a, this.fa) > 15 || hav(b, this.fb) > 15;
    if (!this.pending && Date.now() - this.fetchedAt > 4000 && (moved || !this.road)) this.fetchRoad();
    this.draw();
  };
  RoadLine.prototype.fetchRoad = function () {
    var self = this, tok = this.token, a = this.a, b = this.b;
    this.pending = true; this.fetchedAt = Date.now(); this.fa = a; this.fb = b;
    fetchJSON('https://router.project-osrm.org/route/v1/driving/' + a[1] + ',' + a[0] + ';' + b[1] + ',' + b[0] + '?overview=full&geometries=geojson', 8000)
      .then(function (j) {
        if (tok === self.token && j && j.routes && j.routes[0]) {
          var rt = j.routes[0];
          self.road = { coords: rt.geometry.coordinates.map(function (c) { return [c[1], c[0]]; }), distance: rt.distance, duration: rt.duration };
          self.draw();
        }
      })
      .catch(function (e) { console.error('Routing error', e); })
      .then(function () { if (tok === self.token) self.pending = false; });
  };
  RoadLine.prototype.draw = function () {
    if (!this.shown || !this.a || !this.b) return;
    var hasRoad = !!this.road;
    var pts = hasRoad ? [this.a].concat(trimFrom(this.road.coords, this.a), [this.b]) : [this.a, this.b];
    var len = pathLen(pts);
    this.len = len;
    var secs = hasRoad ? len * (this.road.duration / Math.max(this.road.distance, 1)) : len / 5.55;   // fallback about 20 km/h
    this.poly.set(pts, { dashed: !hasRoad, color: this.color });
    var mins = Math.max(1, Math.ceil(secs / 60));
    var text = this.tag + (hasRoad ? '' : '~') + mins + ' min · ' + fmtDist(len) + (hasRoad ? '' : ' (straight line)');
    var mid = pointAt(pts, len / 2);
    if (!this.label) {
      var el = document.createElement('div');
      el.className = 'pp-road-label';
      this.label = new ML.Marker({ element: el, anchor: 'center' }).setLngLat([mid[1], mid[0]]).addTo(this.m.map);
    }
    var node = this.label.getElement();
    node.textContent = text;
    node.style.background = this.color;
    this.label.setLngLat([mid[1], mid[0]]);
  };
  RoadLine.prototype.setColor = function (c) {
    if (c === this.color) return;
    this.color = c;
    this.draw();
  };
  RoadLine.prototype.clear = function () {
    this.token++; this.pending = false; this.road = null; this.fetchedAt = 0; this.fa = this.fb = null; this.len = 0; this.shown = false;
    this.poly.remove();
    if (this.label) { this.label.remove(); this.label = null; }
  };

  window.PP3D = { Map3D: Map3D, PolyLine: PolyLine, RoadLine: RoadLine, hav: hav, fmtDist: fmtDist, IDLE_PITCH: IDLE_PITCH };
})();
