const CACHE_NAME = 'jembatankata-shell-v4';
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/fonts/chivo-mono-latin.woff2',
  '/fonts/chivo-mono-latin-ext.woff2',
  '/styles/fonts.css',
  '/styles/tokens.css',
  '/styles/base.css',
  '/styles/app.css',
  '/src/app.js',
  '/src/speech.js',
  '/src/audio/noise-monitor.js',
  '/src/audio/siren-detector.js',
  '/src/deaf/mode1-controller.js',
  '/src/alerts/queue-matcher.js',
  '/src/alerts/mode3-controller.js',
  '/src/vision/camera-guide.js',
  '/src/vision/mode2-controller.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.pathname.startsWith('/api/')) {
    return;
  }
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req)),
  );
});
