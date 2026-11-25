import { appOf, expectClean, settle, test, watch } from '../helpers';
import { routesFor } from '../routes';

/** Visits every route of the project's app; fails on console errors, hydration warnings, failed requests. */
for (const app of ['landing', 'app', 'admin'] as const) {
  test.describe(`${app} routes`, () => {
    for (const r of routesFor(app)) {
      test(`renders ${r.path}`, async ({ page }, info) => {
        test.skip(appOf(info) !== app, 'other app');
        const problems = watch(page, { allow404: r.expect404 });
        const res = await page.goto(r.path);
        if (r.expect404) test.expect(res?.status()).toBe(404);
        else test.expect(res?.status(), `status of ${r.path}`).toBeLessThan(400);
        await settle(page);
        await test.expect(page.locator('main').first()).toBeVisible();
        expectClean(problems);
      });
    }
  });
}
