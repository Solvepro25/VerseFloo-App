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
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          // admin is never indexed and never cached by shared caches
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Cache-Control', value: 'private, no-store' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default config;
