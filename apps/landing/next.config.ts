import path from 'node:path';
import type { NextConfig } from 'next';

// Normalise the Windows drive letter: mixed 'c:' / 'C:' paths make webpack load Next's router
// twice ('invariant expected layout router to be mounted').
const monorepoRoot = path.join(__dirname, '../..').replace(/^[a-z]:/, (d) => d.toUpperCase());

const config: NextConfig = {
  reactStrictMode: true,
  // monorepo root: keeps Next from picking up lockfiles/node_modules outside this repo
  outputFileTracingRoot: monorepoRoot,
  poweredByHeader: false,
  transpilePackages: ['@versefloo/ui', '@versefloo/config', '@versefloo/tokens', '@versefloo/api-types'],
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
    ];
  },
};

export default config;
