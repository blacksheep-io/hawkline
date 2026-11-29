const CACHE_NAME = 'hawkline-1.1.0';
const base = new URL('./', self.registration.scope);
const index = new URL('index.html', base).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const response = await fetch(index, {cache: 'reload'});
    if (!response.ok) throw new Error('Unable to cache the flight deck');
    const html = await response.clone().text();
    const bundles = Array.from(html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g), match => new URL(match[1], base).href);
    await cache.addAll([...bundles, new URL('manifest.webmanifest', base).href, new URL('icons/hawkline-192.svg', base).href, new URL('icons/hawkline-512.svg', base).href]);
    await cache.put(index, response);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('hawkline-') && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== base.origin) return;
  if (event.request.mode === 'navigate' && (url.pathname === base.pathname || url.pathname === new URL(index).pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(event.request);
        if (response.ok) await cache.put(index, response.clone());
        return response;
      } catch (error) {
        const cached = await cache.match(index);
        if (cached) return cached;
        throw error;
      }
    })());
  } else if (url.pathname.startsWith(base.pathname + 'assets/') || url.pathname.startsWith(base.pathname + 'icons/') || url.pathname === base.pathname + 'manifest.webmanifest') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      // The built assets are the same for every requester. Browsers can add
      // an Origin header for modules that was absent during precaching.
      const cached = await cache.match(event.request, {ignoreVary: true});
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    })());
  }
});
