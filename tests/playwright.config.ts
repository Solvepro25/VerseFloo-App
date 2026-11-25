import { defineConfig, devices } from '@playwright/test';
import { baseUrl } from './routes';

// lets context.route() see requests made by the service worker (offline fallback test)
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';

/**
 * Three projects, one per app. Each app must be built first (`pnpm build`) with
 * NEXT_PUBLIC_USE_MOCKS=true; the web servers below start them with `next start`
 * (or reuse servers already running on 3000/3001/3002).
 */
const root = '..';
const server = (app: 'landing' | 'app' | 'admin', port: number) => ({
  command: `pnpm --dir ${root}/apps/${app} exec next start -p ${port}`,
  url: `http://localhost:${port}`,
  reuseExistingServer: true,
  timeout: 120_000,
  env: { NEXT_PUBLIC_USE_MOCKS: 'true' },
});

export default defineConfig({
  testDir: './specs',
  outputDir: './test-results',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['json', { outputFile: 'report/results.json' }], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 800 },
    // a fake microphone so the live console can be tested headless
    launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
  },
  webServer: [server('landing', 3000), server('app', 3001), server('admin', 3002)],
  projects: [
    { name: 'landing', testMatch: /landing\..*spec\.ts|common\..*spec\.ts/, use: { baseURL: baseUrl('landing') }, metadata: { app: 'landing' } },
    { name: 'app', testMatch: /app\..*spec\.ts|pwa\.spec\.ts|common\..*spec\.ts/, use: { baseURL: baseUrl('app') }, metadata: { app: 'app' } },
    { name: 'admin', testMatch: /admin\..*spec\.ts|common\..*spec\.ts/, use: { baseURL: baseUrl('admin') }, metadata: { app: 'admin' } },
  ],
});
