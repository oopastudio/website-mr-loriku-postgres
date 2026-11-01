// Delivery signing service worker: keeps the sign page for each docket, and its scripts and styles,
// available when the driver has no signal (network first, cache as fallback). The deliveries themselves
// wait in the page's own queue; API calls are never cached.
const CACHE = 'dockets-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (!(/^\/admin\/dockets\/\d+\/sign$/.test(url.pathname) || url.pathname.startsWith('/_next/static/'))) return;
  e.respondWith(fetch(e.request).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return res; }).catch(() => caches.match(e.request).then((r) => r || Response.error())));
});
