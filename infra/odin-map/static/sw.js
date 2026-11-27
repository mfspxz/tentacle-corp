/* ODIN service worker. Registered only after unlock.
   Caches the app shell + map tiles as browsed. Positions live in
   localStorage (app.js) — the SW never sees the secret or API data. */
var SHELL = ["/", "/sw.js", "/manifest.json"];
var SHELL_VERSION = "odin-v1";

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(SHELL_VERSION).then(function (c) { return c.addAll(SHELL); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== SHELL_VERSION; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function isTile(url) {
  return /basemaps\.cartocdn\.com/.test(url.hostname) ||
         /unpkg\.com\/leaflet@/.test(url.href) ||
         /fonts\.(googleapis|gstatic)\.com/.test(url.hostname);
}

self.addEventListener("fetch", function (e) {
  var url = new URL(e.request.url);
  // Never cache API traffic or keyed asset URLs.
  if (url.searchParams.has("key")) return;
  if (!isTile(url)) {
    // App shell: cache-first, refresh in background.
    e.respondWith(
      caches.match(e.request).then(function (hit) {
        var net = fetch(e.request).then(function (r) {
          if (r.ok) {
            var copy = r.clone();
            caches.open(SHELL_VERSION).then(function (c) { c.put(e.request, copy); });
          }
          return r;
        }).catch(function () { return hit; });
        return hit || net;
      })
    );
    return;
  }
  // Tiles / CDN libs: stale-while-revalidate.
  e.respondWith(
    caches.open(SHELL_VERSION).then(function (cache) {
      return cache.match(e.request).then(function (hit) {
        var net = fetch(e.request).then(function (r) {
          if (r.ok) cache.put(e.request, r.clone());
          return r;
        }).catch(function () { return hit; });
        return hit || net;
      });
    })
  );
});
