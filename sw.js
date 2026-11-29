/**
 * sw.js — Service Worker. Caches the app shell ONLY (AD-05). Data requests
 * (POST to Apps Script) are never cached, and the /admin/ path is explicitly
 * excluded from the fetch handler.
 */
var CACHE = 'daily-talent-shell-v12';
var SHELL = [
  './',
  './index.html',
  './config.js',
  './manifest.webmanifest',
  './css/theme.css',
  './css/app.css',
  './js/i18n.js',
  './js/theme.js',
  './js/api.js',
  './js/whiteboard.js',
  './js/app.js',
  './i18n/ko.json',
  './i18n/en.json',
  './icons/icon.svg'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    // Add individually so one missing optional asset doesn't fail install.
    return Promise.all(SHELL.map(function (u) {
      return c.add(u).catch(function () {});
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.map(function (k) { if (k !== CACHE) return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  var url = new URL(req.url);

  // Only handle same-origin GET requests.
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  // Never intervene in the admin page (AD-05) — it must always be fresh.
  if (url.pathname.indexOf('/admin/') !== -1) return;

  // App-shell: cache-first, fall back to network, then to cached index.
  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () {
        if (req.mode === 'navigate') return caches.match('./index.html');
      });
    })
  );
});
