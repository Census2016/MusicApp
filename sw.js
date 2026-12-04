const CACHE_NAME = 'bluewave-music-v14';
const RELATIVE_ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const urls = RELATIVE_ASSETS.map((path) => new URL(path, self.location).href);
      for (const url of urls) {
        const req = new Request(url, { cache: 'reload' });
        const res = await fetch(req);
        if (res.ok) {
          await cache.put(url, res);
        }
      }
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Allow external API calls (such as iTunes Search / audio previews) to go directly to the network
  if (url.origin !== self.location.origin) {
    return;
  }

  // Always serve cached index.html for offline navigation requests
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((networkRes) => {
          if (networkRes && networkRes.ok) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(new URL('./index.html', self.location).href, copy);
            });
          }
          return networkRes;
        })
        .catch(async () => {
          const indexUrl = new URL('./index.html', self.location).href;
          return (
            (await caches.match(indexUrl, { ignoreSearch: true })) ||
            (await caches.match('./index.html', { ignoreSearch: true })) ||
            (await caches.match('./', { ignoreSearch: true }))
          );
        })
    );
    return;
  }

  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;

      return fetch(event.request).then((networkRes) => {
        if (networkRes && networkRes.ok) {
          const copy = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return networkRes;
      });
    })
  );
});
