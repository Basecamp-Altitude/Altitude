const CACHE = 'altitude-v19';

const PRECACHE = [
  './',
  './index.html',
  './theme.js',
  './store.js',
  './app.js',
  './money-store.js',
  './money-calc.js',
  './money-charts.js',
  './money-charts.css',
  './money.css',
  './money.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/favicon.svg',
  './icons/icon-maskable.svg',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/favicon-32.png'
];

const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const NETWORK_FIRST_TIMEOUT = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Straight from the network, past the browser's own cache, so a new version never stores an old file.
    await Promise.all(PRECACHE.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => {})));
  })());
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('altitude-') && key !== CACHE)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

async function networkFirst(req, key) {
  const cache = await caches.open(CACHE);
  const fresh = fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res.ok) cache.put(key || req, res.clone()).catch(() => {});
    return res;
  });
  try {
    return await withTimeout(fresh, NETWORK_FIRST_TIMEOUT);
  } catch (err) {
    const cached = await cache.match(key || req);
    if (cached) return cached;
    return fresh;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone()).catch(() => {});
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  if (url.origin !== self.location.origin) {
    if (FONT_HOSTS.includes(url.hostname)) {
      event.respondWith(cacheFirst(req));
    }
    // Any other cross-origin host (api.github.com included): not intercepted.
    return;
  }

  const path = url.pathname;
  if (req.mode === 'navigate') {            // one stored page, whatever the address carries after it
    event.respondWith(networkFirst(req, new URL('./', self.location).href));
    return;
  }
  if (/\.(html|js|css|webmanifest)$/i.test(path)) {
    event.respondWith(networkFirst(req));
    return;
  }

  if (req.destination === 'image' || /\.(png|jpe?g|gif|webp|svg|ico)$/i.test(path)) {
    event.respondWith(cacheFirst(req));
  }
});
