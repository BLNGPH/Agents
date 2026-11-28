// Offline-Fähigkeit: App-Dateien aus dem Netz, bei Ausfall aus dem Cache. API-Aufrufe bleiben unberührt.
const CACHE = 'noteshub-v1';
const SHELL = ['./', 'app.js', 'core.js', 'icon.svg', 'manifest.webmanifest'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok) caches.open(CACHE).then((c) => c.put(e.request, r.clone()));
        return r.clone();
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
