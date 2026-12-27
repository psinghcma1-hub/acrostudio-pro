/* AcroStudio Pro — Production Offline-First Service Worker (Network-first app shell, Cache-first heavy vendor binaries) */
const CACHE_NAME = 'acrostudio-pro-v10';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './js/state.js',
  './js/i18n.js',
  './js/pdf-engine.js',
  './js/office-converter.js',
  './js/ocr-engine.js',
  './js/canvas-editor.js',
  './js/modals.js',
  './js/pro-tools.js',
  './js/advanced-tools.js',
  './js/scanner-tools.js',
  './js/preflight-checker.js',
  './js/ai-assistant.js',
  './js/cloud-sync.js',
  './js/app.js',
  './vendor/pdf.min.js',
  './vendor/pdf.worker.min.js',
  './vendor/pdf-lib.min.js',
  './vendor/jszip.min.js',
  './vendor/mammoth.browser.min.js',
  './vendor/xlsx.full.min.js',
  './vendor/qrious.min.js',
  './vendor/supabase.min.js',
  './vendor/lucide.min.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // Bypass browser HTTP cache so deployments never get stuck with stale files
      Promise.all(
        CORE_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => {})
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Heavy immutable assets (vendor libs, WASM cores, OCR traineddata, icons): Cache-first
  const isImmutable =
    url.pathname.includes('/vendor/') ||
    url.pathname.includes('/icons/') ||
    /\.(wasm|gz|png|jpg|jpeg|webp)$/i.test(url.pathname);

  if (isImmutable) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  // App shell (.html, .js, .css, manifest): Network-first so updates land immediately, offline falls back to cache
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || (req.mode === 'navigate' ? caches.match('./index.html') : new Response('Offline', { status: 503 }))))
  );
});
