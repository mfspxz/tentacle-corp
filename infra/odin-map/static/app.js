/* ODIN console app. Loaded ONLY after unlock. No secrets in code —
   the heartbeat secret comes from sessionStorage, set by the lock screen. */
(function () {
  "use strict";

  // Local dogfood override: load the console as /?api=<router-base> and the
  // app talks to that router instead of production. Default unchanged.
  var API = (function () {
    try {
      var m = /[?&]api=([^&]+)/.exec(location.search);
      if (m) return decodeURIComponent(m[1]).replace(/\/+$/, "");
    } catch (e) {}
    return "https://ctcc-router.cutecity.workers.dev";
  })();
  var ROUTER_HEALTH = "https://tentacle-ai-router.cutecity.workers.dev/health";
  var ROUTER_ROOT = "https://ctcc-router.cutecity.workers.dev/root";

  var secret = null;
  try { secret = sessionStorage.getItem("odin_secret"); } catch (e) {}
  if (!secret) { location.reload(); return; }

  var $ = function (id) { return document.getElementById(id); };
  var map, liveLayer, trailLayer, replayLayer, replayMarker;
  var markers = {};          // device_id -> marker
  var devices = [];          // from /devices
  var selected = null;
  var liveTimer = null;
  var replayTimer = null;
  var replayPts = [];
  var lastUpdate = 0;
  var online = navigator.onLine !== false;
  var CACHE_KEY = "odin:positions:v1";

  /* ---------- api ---------- */

  function api(path) {
    return fetch(API + path, { headers: { "x-heartbeat-secret": secret } })
      .then(function (r) {
        if (r.status === 401) throw new Error("401 — WRONG SECRET");
        if (!r.ok) throw new Error(r.status + " — UPSTREAM");
        return r.json();
      });
  }

  // CoT adapter (2026-10-07): the router's ?format=cot returns
  // {ok,format,version,count,events:[...]}; the app consumes
  // {points:[{device_id,ts,lat,lon,batch_index}]}. This is the ONLY
  // translation layer — no app logic below changes shape.
  function cotToPoints(events) {
    return (events || []).map(function (e) {
      var d = e.detail || {}, pt = e.point || {};
      return {
        device_id: d["odin:device"], ts: e.time,
        lat: pt.lat, lon: pt.lon,
        batch_index: d["odin:batch_index"]
      };
    });
  }
  function apiCot(path) {
    var sep = path.indexOf("?") === -1 ? "?" : "&";
    return api(path + sep + "format=cot").then(function (r) {
      return { points: cotToPoints(r.events) };
    });
  }

  function cacheGet() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function cacheSet(points) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), points: points })); }
    catch (e) {}
  }

  /* ---------- map ---------- */

  function dotIcon(cls) {
    return L.divIcon({
      className: "",
      html: '<div class="odin-dot ' + (cls || "") + '"><div class="pulse"></div><div class="core"></div></div>',
      iconSize: [18, 18], iconAnchor: [9, 9]
    });
  }

  function initMap() {
    map = L.map("map", { zoomControl: false, attributionControl: false }).setView([49.2827, -123.1207], 11);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
      maxZoom: 19,
      subdomains: "abcd"
    }).addTo(map);
    liveLayer = L.layerGroup().addTo(map);
    trailLayer = L.layerGroup().addTo(map);
    replayLayer = L.layerGroup().addTo(map);
  }

  function ageFmt(ms) {
    if (!ms || ms < 0) return "--";
    var s = Math.floor(ms / 1000);
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    s = s % 60;
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return p(h) + ":" + p(m) + ":" + p(s);
  }

  /* ---------- live layer ---------- */

  function renderLive(points) {
    liveLayer.clearLayers();
    trailLayer.clearLayers();
    var bounds = [];
    points.forEach(function (p) {
      var stale = Date.now() - new Date(p.ts).getTime() > 10 * 60 * 1000;
      var m = L.marker([p.lat, p.lon], {
        icon: dotIcon((stale ? "stale" : "") + (p.device_id === selected ? " selected" : "")),
        title: p.device_id
      }).bindTooltip(p.device_id, { direction: "top" });
      m.on("click", function () { selectDevice(p.device_id); });
      liveLayer.addLayer(m);
      markers[p.device_id] = m;
      bounds.push([p.lat, p.lon]);
    });
    if (bounds.length && !map._odinFit) { map.fitBounds(bounds, { padding: [60, 60] }); map._odinFit = true; }
  }

  function loadTrail(deviceId, hours) {
    var since = new Date(Date.now() - hours * 3600 * 1000).toISOString();
    return apiCot("/positions?device=" + encodeURIComponent(deviceId) +
      "&since=" + encodeURIComponent(since) + "&limit=2000")
      .then(function (d) {
        var latlngs = (d.points || []).map(function (p) { return [p.lat, p.lon]; });
        // teal glow trail: blurred underlay + crisp line
        L.polyline(latlngs, { color: "#0E7C7B", weight: 6, opacity: 0.25, interactive: false }).addTo(trailLayer);
        L.polyline(latlngs, { color: "#0E7C7B", weight: 2, opacity: 0.7, interactive: false }).addTo(trailLayer);
        return d.points || [];
      });
  }

  function pollLive() {
    apiCot("/positions?latest=1")
      .then(function (d) {
        setOnline(true);
        var pts = d.points || [];
        cacheSet(pts);
        lastUpdate = Date.now();
        renderLive(pts);
        if (selected) {
          var p = pts.filter(function (x) { return x.device_id === selected; })[0];
          if (p) {
            $("ro-lat").textContent = Number(p.lat).toFixed(4);
            $("ro-lon").textContent = Number(p.lon).toFixed(4);
            $("ro-batch").textContent = "B" + (p.batch_index != null ? p.batch_index : "?");
            loadTrail(selected, 2).catch(function () {});
          }
        }
      })
      .catch(function (e) {
        if (e.message.indexOf("401") === 0) { lockOut("401 — WRONG SECRET"); return; }
        setOnline(false);
        var c = cacheGet();
        if (c && c.points) {
          renderLive(c.points);
          lastUpdate = c.at;
        }
      });
  }

  function setOnline(v) {
    online = v;
    $("net-state").textContent = v ? "ONLINE" : "OFFLINE";
    $("net-state").className = "net-state mono " + (v ? "online" : "offline");
    $("offline-banner").classList.toggle("hidden", v);
  }

  function lockOut(msg) {
    try { sessionStorage.removeItem("odin_secret"); } catch (e) {}
    location.reload();
  }

  /* ---------- devices ---------- */

  function loadDevices() {
    return api("/devices").then(function (d) {
      devices = d.devices || [];
      var sel = $("device-picker");
      sel.innerHTML = "";
      devices.forEach(function (dv, i) {
        var o = document.createElement("option");
        o.value = dv.device_id;
        o.textContent = dv.device_id + " · " + (dv.point_count || 0) + " pts";
        sel.appendChild(o);
        if (i === 0) selected = dv.device_id;
      });
      sel.value = selected;
      return devices;
    });
  }

  function selectDevice(id) {
    selected = id;
    $("device-picker").value = id;
    pollLive();
  }

  /* ---------- time layer (replay) ---------- */

  function stopReplay() {
    if (replayTimer) { clearInterval(replayTimer); replayTimer = null; }
    replayLayer.clearLayers();
    replayMarker = null;
    $("t-play").classList.remove("active");
    $("t-play").disabled = false;
    $("t-scrub").disabled = true;
    $("ro-mode").textContent = "LIVE";
    if ($("layer-live").checked) startLive(); else pollLive();
  }

  function startReplay() {
    var since = $("t-since").value, until = $("t-until").value;
    if (!since || !until || !selected) return;
    stopLive();
    $("t-play").disabled = true;
    $("t-play").classList.add("active");
    apiCot("/positions?device=" + encodeURIComponent(selected) +
      "&since=" + encodeURIComponent(new Date(since).toISOString()) +
      "&until=" + encodeURIComponent(new Date(until).toISOString()) +
      "&limit=5000")
      .then(function (d) {
        replayPts = d.points || [];
        if (!replayPts.length) {
          $("t-play").disabled = false;
          $("t-play").classList.remove("active");
          $("t-play").textContent = "▶ REPLAY — EMPTY";
          setTimeout(function () { $("t-play").textContent = "▶ REPLAY"; }, 2000);
          startLive();
          return;
        }
        $("ro-mode").textContent = "REPLAY";
        $("t-scrub").disabled = false;
        $("t-scrub").max = replayPts.length - 1;
        var latlngs = replayPts.map(function (p) { return [p.lat, p.lon]; });
        L.polyline(latlngs, { color: "#0E7C7B", weight: 2, opacity: 0.5, interactive: false }).addTo(replayLayer);
        map.fitBounds(latlngs, { padding: [60, 60] });
        var i = 0;
        function step() {
          if (i >= replayPts.length) { stopReplay(); return; }
          var p = replayPts[i];
          if (!replayMarker) {
            replayMarker = L.marker([p.lat, p.lon], {
              icon: L.divIcon({ className: "", html: '<div class="odin-dot odin-replay-dot"><div class="core"></div></div>', iconSize: [18, 18], iconAnchor: [9, 9] }),
              interactive: false
            }).addTo(replayLayer);
          } else replayMarker.setLatLng([p.lat, p.lon]);
          $("ro-lat").textContent = Number(p.lat).toFixed(4);
          $("ro-lon").textContent = Number(p.lon).toFixed(4);
          $("ro-batch").textContent = "B" + (p.batch_index != null ? p.batch_index : "?");
          $("t-scrub").value = i;
          i++;
        }
        $("t-scrub").oninput = function () {
          i = parseInt($("t-scrub").value, 10) || 0;
          step();
        };
        step();
        replayTimer = setInterval(step, 400);
      })
      .catch(function () { stopReplay(); });
  }

  function startLive() {
    stopReplaySilent();
    if (!liveTimer) liveTimer = setInterval(pollLive, 15000);
    $("ro-mode").textContent = "LIVE";
    pollLive();
  }
  function stopLive() { if (liveTimer) { clearInterval(liveTimer); liveTimer = null; } }
  function stopReplaySilent() {
    if (replayTimer) { clearInterval(replayTimer); replayTimer = null; }
    replayLayer.clearLayers(); replayMarker = null;
  }

  /* ---------- city status ---------- */

  function probe(url) {
    return fetch(url, { method: "GET" }).then(function (r) {
      return (r.status === 401 || r.status === 503) ? "LOCKED" : "REACHABLE";
    }).catch(function () { return "DOWN"; });
  }
  function refreshStatus() {
    probe(ROUTER_HEALTH).then(function (s) { setStatus("st-router", s); });
    probe(ROUTER_ROOT).then(function (s) { setStatus("st-hb", s); });
  }
  function setStatus(id, s) {
    var el = $(id);
    el.textContent = s;
    el.className = "st-" + s.toLowerCase();
  }

  /* ---------- boot ---------- */

  function boot() {
    initMap();
    refreshStatus();
    setInterval(refreshStatus, 60000);
    setInterval(function () { $("ro-age").textContent = ageFmt(Date.now() - lastUpdate); }, 1000);

    loadDevices().then(function () { startLive(); }).catch(function () { startLive(); });

    $("device-picker").addEventListener("change", function (e) { selectDevice(e.target.value); });
    $("layer-live").addEventListener("change", function (e) {
      if (e.target.checked) { liveLayer.addTo(map); startLive(); }
      else { liveLayer.remove(); stopLive(); }
    });
    $("layer-visits").addEventListener("change", function (e) {
      $("layer-note").textContent = e.target.checked ? "AWAITING FEED — nothing here yet." : "";
      e.target.checked = false;
    });
    $("layer-entities").addEventListener("change", function (e) {
      $("layer-note").textContent = e.target.checked ? "AWAITING COORDINATES — nothing here yet." : "";
      e.target.checked = false;
    });

    $("t-play").addEventListener("click", startReplay);
    $("t-live").addEventListener("click", stopReplay);

    window.addEventListener("online", function () { pollLive(); });
    window.addEventListener("offline", function () { setOnline(false); });

    // PWA: register service worker (same-origin, no secrets involved).
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(function () {});
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
