/* PARA-PO estimated positions (dead reckoning).
   When a jeepney's updates stop (the driver's phone lost signal, or YOUR connection dropped), the jeepney is not
   frozen or removed. We keep it moving along its last heading at its last speed, slowing down gradually,
   and mark it as an estimate. When a real update arrives the marker glides back to the true position.

   const est = PPEstimate.create({
     offline: () => !socket.connected,          // is this device offline right now?
     onMove:  (plate, p) => {},                 // p = { lat, lon, heading, ageSec, frozen }   (about once a second, only while estimating)
     onState: (plate, on, info) => {}           // on = true when a jeepney starts/stops being an estimate; info = { reason: 'you' | 'driver' }
   });
   est.fix(d)      call for every real update (d has plate, lat, lon, optional heading, speed, lastSeen)
   est.drop(plate) call when a jeepney is removed
   est.on(plate)   true while that jeepney is being estimated
   est.info(plate) { ageSec, frozen, reason } or null
*/
(function (root) {
  'use strict';
  var R = 6371000, RAD = Math.PI / 180;
  var STALE_MS = 12000;         // drivers report every ~4 s, so 3 missed updates in a row = unstable
  var STALE_OFFLINE_MS = 5000; // if this device is offline we know sooner
  var SLOW_OVER_S = 150;        // speed fades to zero over this many seconds (a jeepney will stop, turn, queue...)
  var MAX_SPEED = 20;           // m/s (72 km/h): ignore silly GPS jumps
  var MIN_MOVE = 0.8;           // m/s: slower than this counts as stopped

  function hav(aLat, aLon, bLat, bLon) {
    var dLat = (bLat - aLat) * RAD, dLon = (bLon - aLon) * RAD;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(aLat * RAD) * Math.cos(bLat * RAD) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function bearing(aLat, aLon, bLat, bLon) {
    var y = Math.sin((bLon - aLon) * RAD) * Math.cos(bLat * RAD);
    var x = Math.cos(aLat * RAD) * Math.sin(bLat * RAD) - Math.sin(aLat * RAD) * Math.cos(bLat * RAD) * Math.cos((bLon - aLon) * RAD);
    return (Math.atan2(y, x) / RAD + 360) % 360;
  }
  function project(lat, lon, brg, meters) {
    var d = meters / R, b = brg * RAD, p1 = lat * RAD, l1 = lon * RAD;
    var p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
    var l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
    return [p2 / RAD, ((l2 / RAD + 540) % 360) - 180];
  }

  function create(opt) {
    opt = opt || {};
    var tr = {};      // plate -> tracking record
    var timer = null;

    function skip(plate) { return /^TEST-/i.test(plate); }   // demo jeepneys only move when the admin moves them

    function fix(d) {
      if (!d || !d.plate || !isFinite(d.lat) || !isFinite(d.lon) || skip(d.plate)) return;
      var now = Date.now(), t = isFinite(d.lastSeen) ? d.lastSeen : now;
      var r = tr[d.plate];
      if (!r) r = tr[d.plate] = { lat: d.lat, lon: d.lon, t: t, recv: now, speed: 0, heading: null, est: false, reason: 'driver' };
      else {
        var dt = (t - r.t) / 1000;
        if (dt >= 0.8 && dt <= 60) {
          var m = hav(r.lat, r.lon, d.lat, d.lon);
          var inst = Math.min(MAX_SPEED, m / dt);
          r.speed = r.speed ? r.speed * 0.5 + inst * 0.5 : inst;   // smooth out GPS noise
          if (m > 6) r.heading = bearing(r.lat, r.lon, d.lat, d.lon);
        } else if (dt > 60) { r.speed = 0; }                         // too old to say how fast it was going
        r.lat = d.lat; r.lon = d.lon; if (isFinite(d.lastSeen)) r.t = d.lastSeen; else r.t = now;
        r.recv = now;
      }
      if (typeof d.heading === 'number' && isFinite(d.heading)) r.heading = d.heading;
      if (isFinite(d.speed) && d.speed >= 0) r.speed = Math.min(MAX_SPEED, d.speed * 0.6 + r.speed * 0.4);
      if (r.est) { r.est = false; opt.onState && opt.onState(d.plate, false, {}); }
    }

    function tick() {
      var now = Date.now(), offline = !!(opt.offline && opt.offline());
      for (var plate in tr) {
        var r = tr[plate], age = now - r.recv;
        var stale = age >= (offline ? STALE_OFFLINE_MS : STALE_MS);
        if (!stale) continue;
        var reason = offline ? 'you' : 'driver';
        var ageSec = age / 1000;
        var a = Math.min(ageSec, SLOW_OVER_S);
        var moving = r.speed >= MIN_MOVE && r.heading !== null;
        var meters = moving ? r.speed * (a - (a * a) / (2 * SLOW_OVER_S)) : 0;
        var pos = moving ? project(r.lat, r.lon, r.heading, meters) : [r.lat, r.lon];
        var frozen = !moving || ageSec >= SLOW_OVER_S;
        if (!r.est) { r.est = true; r.reason = reason; opt.onState && opt.onState(plate, true, { reason: reason }); }
        else if (r.reason !== reason) { r.reason = reason; opt.onState && opt.onState(plate, true, { reason: reason }); }
        opt.onMove && opt.onMove(plate, { lat: pos[0], lon: pos[1], heading: r.heading, ageSec: ageSec, frozen: frozen });
      }
    }
    timer = setInterval(tick, 1000);

    return {
      fix: fix,
      drop: function (plate) { delete tr[plate]; },
      on: function (plate) { return !!(tr[plate] && tr[plate].est); },
      any: function () { for (var p in tr) if (tr[p].est) return true; return false; },
      info: function (plate) {
        var r = tr[plate]; if (!r || !r.est) return null;
        var age = (Date.now() - r.recv) / 1000;
        return { ageSec: age, frozen: !(r.speed >= MIN_MOVE && r.heading !== null) || age >= SLOW_OVER_S, reason: r.reason };
      },
      destroy: function () { clearInterval(timer); tr = {}; }
    };
  }
  root.PPEstimate = { create: create };
})(typeof window !== 'undefined' ? window : this);
