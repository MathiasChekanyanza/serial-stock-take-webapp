// Serial Stock Take PWA offline cache (Desktop, iPhone Safari, Android Chrome)
const CACHE = 'serial-stocktake-2.4.2';
const CORE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'icon-180.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(async cache => {
      await cache.addAll(CORE);
      // Pre-cache hashed Vite JS/CSS bundles referenced by index.html
      try {
        const res = await fetch('index.html', { cache: 'no-cache' });
        const html = await res.text();
        await cache.put('index.html', new Response(html, { headers: res.headers }));
        const assetMatches = [...html.matchAll(/(?:src|href)=["']([^"']*assets\/[^"']+)["']/g)];
        const assets = [...new Set(assetMatches.map(m => m[1]))];
        if (assets.length) await cache.addAll(assets);
      } catch {}
      await self.skipWaiting();
    })
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isFont = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (url.origin !== self.location.origin && !isFont) return;
  if (url.pathname.includes('/api/')) return;

  event.respondWith(
    caches.open(CACHE).then(async cache => {
      const isImmutableAsset = url.origin === self.location.origin && url.pathname.includes('/assets/');
      const cached = await cache.match(req, { ignoreSearch: url.origin === self.location.origin && !isImmutableAsset });
      if (isImmutableAsset && cached) return cached;

      const networkPromise = fetch(req)
        .then(res => {
          if (res && (res.ok || res.type === 'opaque')) {
            cache.put(req, res.clone());
          }
          return res;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }
      const netRes = await networkPromise;
      return netRes || (req.mode === 'navigate' ? cache.match('index.html') : Response.error());
    })
  );
});
