import path from 'node:path';
import type { NextConfig } from 'next';

// Normalise the Windows drive letter: mixed 'c:' / 'C:' paths make webpack load Next's router
// twice ('invariant expected layout router to be mounted').
const monorepoRoot = path.join(__dirname, '../..').replace(/^[a-z]:/, (d) => d.toUpperCase());

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // monorepo root: keeps Next from picking up lockfiles/node_modules outside this repo
  outputFileTracingRoot: monorepoRoot,
  transpilePackages: ['@versefloo/ui', '@versefloo/config', '@versefloo/tokens', '@versefloo/api-types'],
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // microphone is needed by the live console; nothing else
          { key: 'Permissions-Policy', value: 'microphone=(self), camera=(), geolocation=()' },
        ],
      },
      {
        // the service worker must never be cached by the HTTP cache, or updates are missed
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        // the projector view may be embedded/opened anywhere; the rest of the app may not be framed
        source: '/((?!present|audience).*)',
        headers: [{ key: 'X-Frame-Options', value: 'DENY' }],
      },
    ];
  },
};

export default config;
