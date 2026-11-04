// Till service worker: keeps the till's page, scripts and styles available offline (network first, cache as
// fallback). API calls are never cached: the till's own queue handles offline work.
const CACHE = 'till-v1';
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/till']))); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (!(url.pathname.startsWith('/till') || url.pathname.startsWith('/_next/') || url.pathname.startsWith('/assets/'))) return;
  e.respondWith(fetch(e.request).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return res; }).catch(() => caches.match(e.request).then((r) => r || caches.match('/till'))));
});
