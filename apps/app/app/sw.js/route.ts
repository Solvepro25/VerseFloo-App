/**
 * Versioned service worker, served at /sw.js (static at build time).
 *
 * Caches ONLY: the offline fallback page, the web manifest, icons and hashed /_next/static assets.
 * Never caches: navigations to app pages (they may be user-specific), API calls, the projector
 * view, payment hand-offs, or any non-GET / cross-origin request (microphone audio never goes
 * through fetch). Navigations are network-only with the offline page as fallback.
 */
export const dynamic = 'force-static';

const VERSION = process.env.NEXT_PUBLIC_BUILD_ID || process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) || `b${Date.now()}`;

const source = `/* VerseFloo service worker ${VERSION} */
const VERSION = ${JSON.stringify(VERSION)};
const STATIC_CACHE = 'vf-static-' + VERSION;
const SHELL_CACHE = 'vf-shell-' + VERSION;
const SHELL = ['/offline', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)));
  // wait for the page to confirm before activating (update-available toast)
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data && event.data.type === 'GET_VERSION') event.source && event.source.postMessage({ type: 'VERSION', version: VERSION });
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('vf-') && !k.endsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const NEVER = [/^\\/v1\\//, /^\\/api\\//, /^\\/present\\//, /^\\/audience\\//, /^\\/payment-result/, /^\\/plan/, /^\\/sw\\.js$/];

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // API, Paystack, fonts CDN: straight to network
  if (NEVER.some((r) => r.test(url.pathname))) return;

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
    headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache, no-store, must-revalidate' },
  });
}
