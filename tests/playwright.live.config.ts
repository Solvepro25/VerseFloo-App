import { defineConfig, devices } from '@playwright/test';

/**
 * Live end-to-end suite: the three apps (built with NEXT_PUBLIC_API_MODE=live, API http://localhost:4000)
 * against the real versefloo-api, a PostgreSQL TEST database and mock Paystack/email/speech providers.
 *   E2E_DATABASE_URL=postgresql://…/versefloo_test pnpm exec playwright test -c playwright.live.config.ts
 */
const db = process.env.E2E_DATABASE_URL ?? '';
const apiEnv = {
  NODE_ENV: 'development',
  PORT: '4000',
  DATABASE_URL: db,
  REDIS_URL: 'memory://',
  APP_ENCRYPTION_KEY: 'b'.repeat(64),
  SESSION_SECRET: 'e2e-session-secret-long-enough-0123456789',
  PUBLIC_APP_URL: 'http://localhost:3000',
  PUBLIC_CUSTOMER_APP_URL: 'http://localhost:3001',
  PUBLIC_ADMIN_URL: 'http://localhost:3002',
  API_URL: 'http://localhost:4000',
  CORS_ALLOWED_ORIGINS: 'http://localhost:3000,http://localhost:3001,http://localhost:3002',
  PAYSTACK_MODE: 'mock',
  EMAIL_PROVIDER: 'mock',
  STORAGE_PROVIDER: 'local',
  LOCAL_STORAGE_DIR: '.data/e2e-storage',
  STT_PRIMARY_PROVIDER: 'MOCK',
  STT_FALLBACK_PROVIDER: 'MOCK',
  LLM_PROVIDER: 'MOCK',
  API_BIBLE_MODE: 'mock',
  RATE_LIMIT_SCALE: '50',
  LOG_LEVEL: 'warn',
};
const next = (app: string, port: number) => ({ command: `pnpm --dir ../apps/${app} exec next start -p ${port}`, url: `http://localhost:${port}`, reuseExistingServer: false, timeout: 120_000 });

export default defineConfig({
  testDir: './live',
  outputDir: './test-results-live',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['json', { outputFile: 'report/live-results.json' }]],
  use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, trace: 'retain-on-failure', launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } },
  webServer: [
    { command: 'npx tsx src/server.ts', cwd: '../versefloo-api', url: 'http://localhost:4000/v1/public/health', reuseExistingServer: false, timeout: 120_000, env: apiEnv },
    next('landing', 3000),
    next('app', 3001),
    next('admin', 3002),
  ],
});
