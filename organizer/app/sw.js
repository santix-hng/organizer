// Service Worker: hält die Programmdateien für den Schnellstart und Offline-Betrieb bereit.
// Daten (/api/…) legt dieser Service Worker nicht ab; das übernimmt der Offline-Speicher (js/offline.js).
const CACHE = 'organizer-neu-27';
const SHELL = ['/', '/style.css', '/holidays.js', '/js/offline.js', '/js/util.js', '/js/icons.js', '/js/repeat.js', '/js/editor.js', '/js/table.js', '/js/calpick.js', '/js/data.js', '/js/today.js', '/js/calendar.js', '/js/tasks.js', '/js/notes.js', '/js/dialogs.js', '/js/main.js', '/vendor/marked.umd.js', '/vendor/purify.min.js', '/vendor/turndown.js', '/vendor/turndown-gfm.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/calendar/') ||
      url.pathname === '/login' || url.pathname === '/logout') return;
  // Netzwerk zuerst, damit Updates sofort ankommen; ohne Netz dient der Cache
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok && !res.redirected && SHELL.includes(url.pathname)) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req).then(r => r || caches.match('/')))
  );
});

// Klick auf eine Benachrichtigung bringt die App nach vorn
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(list => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow('/');
  }));
});
