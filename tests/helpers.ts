import { test as base, expect, type Page, type TestInfo } from '@playwright/test';
import type { AppName } from './routes';

/** Problems seen while a page was open: console errors, uncaught errors, failed requests. */
export type Problems = { console: string[]; page: string[]; requests: string[] };

/** Console noise that is expected and not a defect. */
const IGNORE = [
  /Failed to load resource: the server responded with a status of 404/, // the not-found route itself
  /Download the React DevTools/,
];

export function watch(page: Page, opts: { allow404?: boolean } = {}): Problems {
  const p: Problems = { console: [], page: [], requests: [] };
  page.on('console', (m) => {
    if (m.type() !== 'error' && !/hydrat/i.test(m.text())) return;
    if (IGNORE.some((r) => r.test(m.text()))) return;
    p.console.push(m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => p.page.push(e.message.slice(0, 300)));
  page.on('requestfailed', (r) => {
    const f = r.failure()?.errorText ?? '';
    // navigations aborted by client-side routing / prefetch cancellation are not failures
    if (/ERR_ABORTED|NS_BINDING_ABORTED/.test(f)) return;
    p.requests.push(`${r.method()} ${r.url()} ${f}`);
  });
  page.on('response', (r) => {
    const s = r.status();
    if (s < 400) return;
    if (opts.allow404 && s === 404 && r.request().resourceType() === 'document') return;
    p.requests.push(`${s} ${r.url()}`);
  });
  return p;
}

export function expectClean(p: Problems) {
  expect.soft(p.page, 'uncaught page errors').toEqual([]);
  expect.soft(p.console, 'console errors / hydration warnings').toEqual([]);
  expect.soft(p.requests, 'failed requests').toEqual([]);
}

export function appOf(info: TestInfo): AppName {
  return (info.project.metadata as { app: AppName }).app;
}

/** Waits for client hydration + mock data to settle. */
export async function settle(page: Page, ms = 600) {
  await page.waitForLoadState('load');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(ms);
}

export const test = base;
export { expect };
