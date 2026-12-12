import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

const COVER_CACHE_NAME = 'playon-covers-v2';
const MAX_COVER_CACHE_BYTES = 64 * 1024 * 1024;
const MAX_COVER_CACHE_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_CACHED_COVER_BYTES = 1_500_000;

async function pruneCoverCache(cache) {
  const requests = await cache.keys();
  const entries = [];
  const now = Date.now();

  for (const request of requests) {
    const response = await cache.match(request);
    if (!response) {
      await cache.delete(request);
      continue;
    }

    const size = Number(response.headers.get('content-length') || '0');
    const cachedAt = Number(response.headers.get('x-playon-cached-at') || '0');
    if (!size || !cachedAt || now - cachedAt > MAX_COVER_CACHE_AGE_MS) {
      await cache.delete(request);
      continue;
    }
    entries.push({ request, size, cachedAt });
  }

  entries.sort((a, b) => a.cachedAt - b.cachedAt);
  let totalBytes = entries.reduce((total, entry) => total + entry.size, 0);
  for (const entry of entries) {
    if (totalBytes <= MAX_COVER_CACHE_BYTES) break;
    await cache.delete(entry.request);
    totalBytes -= entry.size;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/api/covers/')) {
    return;
  }

  event.respondWith(
    caches.open(COVER_CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req);
      if (cached) return cached;

      const networkRes = await fetch(req);
      const len = Number(networkRes.headers.get('content-length') || '0');
      const contentType = networkRes.headers.get('content-type') || '';
      if (
        networkRes.ok &&
        networkRes.status === 200 &&
        contentType.startsWith('image/') &&
        len > 0 &&
        len <= MAX_CACHED_COVER_BYTES
      ) {
        const headers = new Headers(networkRes.headers);
        headers.set('x-playon-cached-at', String(Date.now()));
        const cachedResponse = new Response(networkRes.clone().body, {
          status: networkRes.status,
          statusText: networkRes.statusText,
          headers,
        });
        await cache.put(req, cachedResponse).catch(() => {});
        await pruneCoverCache(cache);
      }
      return networkRes;
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(async (cacheNames) => {
      await Promise.all(
        cacheNames
          .filter(
            (name) =>
              name !== COVER_CACHE_NAME &&
              !name.startsWith('workbox-precache')
          )
          .map((name) => caches.delete(name))
      );
      const coverCache = await caches.open(COVER_CACHE_NAME);
      await pruneCoverCache(coverCache);
    })
  );
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  const payload = event.data.json();
  event.waitUntil(
    self.registration.showNotification(payload.title || 'PlayOn', {
      body: payload.body || 'Un nouveau contenu suivi est disponible.',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: payload.tag || payload.id || 'playon-notification',
      data: { url: payload.url || '/?notifications=1' },
      renotify: true,
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || '/?notifications=1', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client && new URL(client.url).origin === self.location.origin) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
