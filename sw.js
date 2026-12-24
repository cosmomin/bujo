// 폰에서 인터넷이 끊겨도 화면이 열리게 한다. 연결되어 있으면 항상 새 화면을 받는다.
const CACHE = 'ledger-shell';
const FILES = ['./', 'index.html', 'xlsx.js', 'ledger.js', 'store.js', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request, {signal: AbortSignal.timeout(4000)});
      if (!res.ok) throw new Error(res.status);
      cache.put(e.request, res.clone());
      return res;
    } catch {
      return await cache.match(e.request, {ignoreSearch: true}) || Response.error();
    }
  })());
});
