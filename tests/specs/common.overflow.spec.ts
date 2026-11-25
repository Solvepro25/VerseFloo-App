import { appOf, settle, test } from '../helpers';
import { routesFor, WIDTHS } from '../routes';

/** No horizontal page overflow at any of the required widths (tables scroll inside their card). */
for (const app of ['landing', 'app', 'admin'] as const) {
  test.describe(`${app} overflow`, () => {
    for (const r of routesFor(app)) {
      test(`no horizontal overflow on ${r.path}`, async ({ page }, info) => {
        test.skip(appOf(info) !== app, 'other app');
        await page.goto(r.path);
        await settle(page, 400);
        const bad: string[] = [];
        for (const w of WIDTHS) {
          await page.setViewportSize({ width: w, height: 900 });
          await page.waitForTimeout(120);
          const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
          if (scroll > client + 1) bad.push(`${w}px: scrollWidth ${scroll} > ${client}`);
        }
        test.expect(bad).toEqual([]);
      });
    }
  });
}
