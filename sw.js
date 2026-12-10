// Shell-only cache (stale-while-revalidate). The console is worthless without
// the network — it exists to talk to PocketBase — so nothing about devices,
// playback, or /fish TTS is ever cached; only the static shell is served
// immediately from cache and refreshed in the background so opening the PWA
// feels instant even on slow cellular networks.
const CACHE = 'soundstitch-console-v77';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './speech-voices.json'];
const SHELL_SET = new Set(['/', '/index.html', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/speech-voices.json']);

function isShellRequest(req, url) {
  if (req.mode === 'navigate') return true;
  if (SHELL_SET.has(url.pathname)) return true;
  // Also match when hosted under a subpath (e.g. GitHub Pages /soundstitch-releases/)
  const base = new URL('./', self.location.href).pathname;
  if (url.pathname.startsWith(base)) {
    const rel = '/' + url.pathname.slice(base.length);
    return SHELL_SET.has(rel);
  }
  return false;
}

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => Promise.all(SHELL.map(u =>
        fetch(new Request(u, { cache: 'no-store' })).then(r => { if (r.ok) return c.put(u, r); })
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Never touch API, TTS proxy, or SSE event streams: a cached device list
  // would be a lie, and a cached SSE response would break realtime outright.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/fish') ||
      e.request.headers.get('accept') === 'text/event-stream') return;
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;

  if (!isShellRequest(e.request, url)) {
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request, { ignoreSearch: true })));
    return;
  }

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = (await cache.match(e.request, { ignoreSearch: true })) ||
      (e.request.mode === 'navigate'
        ? (await cache.match('./')) || (await cache.match('./index.html'))
        : null);

    const refresh = fetch(e.request, { cache: 'no-store' }).then(res => {
      if (res && res.ok) {
        const clone = res.clone();
        cache.put(e.request, clone).catch(() => {});
        if (e.request.mode === 'navigate') {
          cache.put('./', res.clone()).catch(() => {});
          cache.put('./index.html', res.clone()).catch(() => {});
        }
      }
      return res;
    });

    if (cached) {
      e.waitUntil(refresh.catch(() => {}));
      return cached;
    }
    return refresh.catch(() => cached);
  })());
});
