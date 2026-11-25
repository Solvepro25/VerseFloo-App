import { expect, settle, test } from '../helpers';

/** Customer app only: installability, service worker, offline fallback and update flow. */
test.describe('app: PWA', () => {
  test('manifest is valid and installable', async ({ request }) => {
    const res = await request.get('/manifest.webmanifest');
    expect(res.status()).toBe(200);
    const m = await res.json();
    expect(m).toMatchObject({ name: 'VerseFloo', short_name: 'VerseFloo', display: 'standalone', theme_color: '#7A1F2B', start_url: '/console' });
    const sizes = m.icons.map((i: { sizes: string; purpose: string }) => `${i.sizes}:${i.purpose}`);
    expect(sizes).toEqual(expect.arrayContaining(['192x192:any', '512x512:any', '192x192:maskable', '512x512:maskable']));
    for (const icon of m.icons) {
      const r = await request.get(icon.src);
      expect(r.status(), icon.src).toBe(200);
      expect(r.headers()['content-type']).toContain('image/png');
    }
  });

  test('iOS standalone meta is present', async ({ page }) => {
    await page.goto('/console');
    await expect(page.locator('meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-capable"]').first()).toHaveAttribute('content', 'yes');
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  });

  test('service worker registers, caches only the shell, and serves the offline page', async ({ page, context }) => {
    await page.goto('/console');
    await settle(page);
    const ready = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return { scope: reg.scope, active: !!reg.active };
    });
    expect(ready.active).toBe(true);
    // make sure this page is controlled by the worker before testing offline behaviour
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    // caches contain the shell, never API or user data
    const cached = await page.evaluate(async () => {
      const keys = await caches.keys();
      const out: string[] = [];
      for (const k of keys) for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname);
      return { keys, out };
    });
    expect(cached.keys.every((k) => k.startsWith('vf-'))).toBe(true);
    expect(cached.out).toEqual(expect.arrayContaining(['/offline', '/manifest.webmanifest']));
    expect(cached.out.some((p) => /^\/(v1|api|present|audience|payment-result|plan)/.test(p))).toBe(false);

    // Playwright's setOffline does not reach service-worker fetches, so also fail them explicitly
    await context.route('**/songs', (r) => r.abort('internetdisconnected'));
    await context.setOffline(true);
    await page.goto('/songs').catch(() => {});
    await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();
    await context.setOffline(false);
    await context.unroute('**/songs');
  });

  test('a waiting worker shows the update toast and refreshes on request', async ({ page }) => {
    await page.goto('/console');
    await settle(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    // simulate a new deploy: register the worker under a new script URL so a new version installs
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg?.update();
      await navigator.serviceWorker.register('/sw.js?v=next', { scope: '/' });
    });
    await expect(page.getByText('A new version is available.')).toBeVisible({ timeout: 15000 });
    const reload = page.waitForEvent('load');
    await page.getByRole('button', { name: 'Refresh' }).click();
    await reload;
  });

  test('sw.js is never HTTP-cached and is versioned', async ({ request }) => {
    const res = await request.get('/sw.js');
    expect(res.headers()['cache-control']).toContain('no-store');
    expect(await res.text()).toMatch(/const VERSION = "[^"]+"/);
  });
});
