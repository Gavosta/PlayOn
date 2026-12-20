import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

const COVER_CACHE_NAME = 'playon-covers-v2';
const MAX_COVER_CACHE_BYTES = 20 * 1024 * 1024;
const MAX_COVER_CACHE_ENTRIES = 160;
const MAX_COVER_CACHE_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_CACHED_COVER_BYTES = 600_000;

let coverCachePromise = null;
let lastCoverPruneAt = 0;
let coverPrunePromise = null;

function getCoverCache() {
  if (!coverCachePromise) {
    coverCachePromise = caches.open(COVER_CACHE_NAME).catch((err) => {
      coverCachePromise = null;
      throw err;
    });
  }
  return coverCachePromise;
}

async function storeCoverInCache(cache, req, networkRes) {
  const len = Number(networkRes.headers.get('content-length') || '0');
  const contentType = (networkRes.headers.get('content-type') || '').toLowerCase();
  if (
    !networkRes.ok ||
    networkRes.status !== 200 ||
    !contentType.startsWith('image/') ||
    contentType.includes('svg') ||
    len <= 0 ||
    len > MAX_CACHED_COVER_BYTES
  ) {
    return;
  }
  const headers = new Headers(networkRes.headers);
  headers.set('x-playon-cached-at', String(Date.now()));
  const cachedResponse = new Response(networkRes.body, {
    status: networkRes.status,
    statusText: networkRes.statusText,
    headers,
  });
  await cache.put(req, cachedResponse).catch(() => {});
  if (Date.now() - lastCoverPruneAt > 120_000) {
    void pruneCoverCache(cache).catch(() => {});
  }
}

async function warmCoverCacheUrls(urls) {
  if (!Array.isArray(urls) || urls.length === 0) return;
  const cache = await getCoverCache().catch(() => null);
  if (!cache) return;
  for (const rawUrl of urls.slice(0, 12)) {
    if (typeof rawUrl !== 'string' || !rawUrl) continue;
    let parsed;
    try {
      parsed = new URL(rawUrl, self.location.origin);
    } catch {
      continue;
    }
    if (parsed.origin !== self.location.origin || !parsed.pathname.startsWith('/api/covers/')) {
      continue;
    }
    const req = new Request(parsed.href, { method: 'GET' });
    const existing = await cache.match(req).catch(() => null);
    if (existing) continue;
    const netRes = await fetch(req).catch(() => null);
    if (netRes) {
      await storeCoverInCache(cache, req, netRes).catch(() => {});
    }
  }
}

const DLNA_NOTIFICATION_TAG = 'playon-dlna-active';
let activeDlnaNotif = null;

function buildDlnaNotificationOptions(payload) {
  const isPlaying = payload.status === 'playing';
  const coverUrl =
    typeof payload.coverUrl === 'string' && payload.coverUrl
      ? new URL(payload.coverUrl, self.location.origin).href
      : '/pwa-192x192.png';
  const actions = [
    {
      action: 'dlna-toggle',
      title: isPlaying ? 'Pause' : 'Lecture',
    },
  ];
  if (payload.hasNext) {
    actions.push({
      action: 'dlna-next',
      title: 'Suivant',
    });
  }
  actions.push({
    action: 'dlna-stop',
    title: 'Arrêter',
  });
  return {
    body: payload.body || 'Lecture DLNA en cours sur le téléviseur',
    icon: coverUrl,
    badge: '/pwa-192x192.png',
    image: coverUrl !== '/pwa-192x192.png' ? coverUrl : undefined,
    tag: DLNA_NOTIFICATION_TAG,
    requireInteraction: true,
    silent: true,
    renotify: false,
    actions,
    data: {
      kind: 'dlna',
      url: '/?dlna=1',
      deviceId: payload.deviceId || '',
      mediaId: payload.mediaId || '',
      status: payload.status || 'playing',
      authToken: payload.authToken || '',
      hasNext: Boolean(payload.hasNext),
    },
  };
}

async function showActiveDlnaNotification(payload) {
  if (!payload || !payload.deviceId) return;
  activeDlnaNotif = payload;
  const opts = buildDlnaNotificationOptions(payload);
  await self.registration.showNotification(payload.title || 'PlayOn · DLNA', opts).catch(() => {});
}

async function clearActiveDlnaNotification() {
  activeDlnaNotif = null;
  if (!self.registration.getNotifications) return;
  const notifs = await self.registration.getNotifications({ tag: DLNA_NOTIFICATION_TAG }).catch(() => []);
  for (const notif of notifs) {
    notif.close();
  }
}

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
    return;
  }
  if (event.data.type === 'CACHE_COVER_URLS' && Array.isArray(event.data.urls)) {
    if (typeof event.waitUntil === 'function') {
      event.waitUntil(warmCoverCacheUrls(event.data.urls));
    } else {
      void warmCoverCacheUrls(event.data.urls);
    }
    return;
  }
  if (event.data.type === 'DLNA_NOTIFICATION_UPDATE' && event.data.payload) {
    if (typeof event.waitUntil === 'function') {
      event.waitUntil(showActiveDlnaNotification(event.data.payload));
    } else {
      void showActiveDlnaNotification(event.data.payload);
    }
    return;
  }
  if (event.data.type === 'DLNA_NOTIFICATION_CLEAR') {
    if (typeof event.waitUntil === 'function') {
      event.waitUntil(clearActiveDlnaNotification());
    } else {
      void clearActiveDlnaNotification();
    }
  }
});

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

async function pruneCoverCache(cache) {
  if (coverPrunePromise) return coverPrunePromise;
  coverPrunePromise = (async () => {
    const requests = await cache.keys();
    const now = Date.now();
    const entries = [];
    const deletions = [];

    // Inspect cached responses in small batches so V8 never holds hundreds of Response objects at once
    const BATCH_SIZE = 12;
    for (let i = 0; i < requests.length; i += BATCH_SIZE) {
      const slice = requests.slice(i, i + BATCH_SIZE);
      const metas = await Promise.all(
        slice.map(async (request) => {
          const response = await cache.match(request).catch(() => null);
          if (!response) return { request, missing: true, size: 0, cachedAt: 0 };
          const size = Number(response.headers.get('content-length') || '0');
          const cachedAt = Number(response.headers.get('x-playon-cached-at') || '0');
          return { request, missing: false, size, cachedAt };
        })
      );

      for (const meta of metas) {
        if (meta.missing || !meta.size || !meta.cachedAt || now - meta.cachedAt > MAX_COVER_CACHE_AGE_MS) {
          deletions.push(cache.delete(meta.request));
        } else {
          entries.push({ request: meta.request, size: meta.size, cachedAt: meta.cachedAt });
        }
      }
    }

    entries.sort((a, b) => a.cachedAt - b.cachedAt);
    let totalBytes = entries.reduce((total, entry) => total + entry.size, 0);
    let remainingCount = entries.length;
    for (const entry of entries) {
      if (totalBytes <= MAX_COVER_CACHE_BYTES && remainingCount <= MAX_COVER_CACHE_ENTRIES) break;
      deletions.push(cache.delete(entry.request));
      totalBytes -= entry.size;
      remainingCount -= 1;
    }

    if (deletions.length > 0) {
      await Promise.all(deletions);
    }
    lastCoverPruneAt = Date.now();
  })().finally(() => {
    coverPrunePromise = null;
  });
  return coverPrunePromise;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/api/covers/')) {
    return;
  }

  // When online, let the browser's native C++ memory/HTTP disk cache handle immutable covers
  // directly (<1ms) instead of queueing every <img> through ServiceWorker CacheStorage IPC.
  if (typeof self.navigator === 'undefined' || self.navigator.onLine !== false) {
    return;
  }

  event.respondWith(
    getCoverCache().then(async (cache) => {
      const cached = await cache.match(req);
      if (cached) return cached;

      const networkRes = await fetch(req);
      if (typeof event.waitUntil === 'function') {
        event.waitUntil(storeCoverInCache(cache, req, networkRes.clone()));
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
      await self.clients.claim();
      setTimeout(() => {
        void getCoverCache()
          .then((coverCache) => pruneCoverCache(coverCache))
          .catch(() => {});
      }, 8000);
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
  const data = event.notification.data || {};
  const action = event.action || '';

  if (data.kind === 'dlna' && data.deviceId) {
    event.waitUntil(
      (async () => {
        const headers = {
          'Content-Type': 'application/json',
          ...(data.authToken ? { Authorization: `Bearer ${data.authToken}` } : {}),
        };
        const clients = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        const sameOriginClients = clients.filter((c) => {
          try {
            return new URL(c.url).origin === self.location.origin;
          } catch {
            return false;
          }
        });

        if (action === 'dlna-stop') {
          activeDlnaNotif = null;
          event.notification.close();
          if (sameOriginClients.length > 0) {
            for (const client of sameOriginClients) {
              client.postMessage({ type: 'DLNA_NOTIFICATION_ACTION', action: 'stop', deviceId: data.deviceId });
            }
          } else {
            await fetch('/api/cast/dlna/command', {
              method: 'POST',
              headers,
              credentials: 'include',
              body: JSON.stringify({
                deviceId: data.deviceId,
                action: 'stop',
                forceDisconnect: true,
              }),
            }).catch(() => {});
          }
          return;
        }

        if (action === 'dlna-toggle') {
          const nextAction = data.status === 'playing' ? 'pause' : 'play';
          if (sameOriginClients.length > 0) {
            for (const client of sameOriginClients) {
              client.postMessage({
                type: 'DLNA_NOTIFICATION_ACTION',
                action: nextAction,
                deviceId: data.deviceId,
              });
            }
          } else {
            const res = await fetch('/api/cast/dlna/command', {
              method: 'POST',
              headers,
              credentials: 'include',
              body: JSON.stringify({
                deviceId: data.deviceId,
                action: nextAction,
              }),
            }).catch(() => null);
            if (res && res.ok && activeDlnaNotif && activeDlnaNotif.deviceId === data.deviceId) {
              await showActiveDlnaNotification({
                ...activeDlnaNotif,
                status: nextAction === 'play' ? 'playing' : 'paused',
              });
              return;
            }
          }
          if (activeDlnaNotif && activeDlnaNotif.deviceId === data.deviceId) {
            await showActiveDlnaNotification({
              ...activeDlnaNotif,
              status: nextAction === 'play' ? 'playing' : 'paused',
            });
          }
          return;
        }

        if (action === 'dlna-next') {
          if (sameOriginClients.length > 0) {
            for (const client of sameOriginClients) {
              client.postMessage({
                type: 'DLNA_NOTIFICATION_ACTION',
                action: 'next',
                deviceId: data.deviceId,
                mediaId: data.mediaId,
              });
            }
          } else {
            await fetch('/api/cast/dlna/advance', {
              method: 'POST',
              headers,
              credentials: 'include',
              body: JSON.stringify({
                deviceId: data.deviceId,
                expectedMediaId: data.mediaId,
              }),
            }).catch(() => {});
          }
          return;
        }

        // Body click: reopen or focus PlayOn straight on the live DLNA player
        const targetUrl = new URL('/?dlna=1', self.location.origin).href;
        for (const client of sameOriginClients) {
          client.postMessage({
            type: 'DLNA_NOTIFICATION_ACTION',
            action: 'open',
            deviceId: data.deviceId,
          });
          if ('focus' in client) {
            return client.focus();
          }
        }
        return self.clients.openWindow(targetUrl);
      })()
    );
    return;
  }

  event.notification.close();
  const targetUrl = new URL(data.url || '/?notifications=1', self.location.origin).href;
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

self.addEventListener('notificationclose', (event) => {
  const data = event.notification.data || {};
  // Keep DLNA notification alive if dismissed accidentally; only Stop clears it
  if (
    data.kind === 'dlna' &&
    activeDlnaNotif &&
    activeDlnaNotif.deviceId &&
    activeDlnaNotif.deviceId === data.deviceId
  ) {
    event.waitUntil(showActiveDlnaNotification(activeDlnaNotif));
  }
});
