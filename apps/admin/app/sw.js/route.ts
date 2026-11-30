/**
 * Versioned service worker, served at /sw.js.
 * Caches ONLY the offline page, manifest, icons and hashed /_next/static assets.
 * Never caches page navigations (network first, offline page as fallback), API calls, payment pages,
 * WebSocket traffic, or any non-GET / cross-origin request.
 */
export const dynamic = 'force-static';

const VERSION = process.env.NEXT_PUBLIC_BUILD_ID || process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) || `b${Date.now()}`;

const source = `/* VerseFloo admin service worker ${VERSION} */
const VERSION = ${JSON.stringify(VERSION)};
const STATIC_CACHE = 'vfa-static-' + VERSION;
const SHELL_CACHE = 'vfa-shell-' + VERSION;
const SHELL = ['/offline', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('vfa-') && !k.endsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // API, Paystack, WebSockets: straight to the network
  if (url.pathname.startsWith('/v1/') || url.pathname === '/sw.js') return;
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/offline', { cacheName: SHELL_CACHE })));
    return;
  }
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.open(STATIC_CACHE).then((cache) =>
        cache.match(req).then((hit) => hit || fetch(req).then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })),
      ),
    );
    return;
  }
  if (SHELL.includes(url.pathname)) {
    event.respondWith(caches.match(req, { cacheName: SHELL_CACHE }).then((hit) => hit || fetch(req)));
  }
});
`;

export function GET() {
  return new Response(source, {
    headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Service-Worker-Allowed': '/' },
  });
}
