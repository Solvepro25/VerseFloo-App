import AxeBuilder from '@axe-core/playwright';
import { appOf, settle, test } from '../helpers';
import { routesFor } from '../routes';

/** axe-core on every route: no serious or critical violations (WCAG 2.1 AA rules). */
for (const app of ['landing', 'app', 'admin'] as const) {
  test.describe(`${app} accessibility`, () => {
    for (const r of routesFor(app)) {
      test(`axe ${r.path}`, async ({ page }, info) => {
        test.skip(appOf(info) !== app, 'other app');
        await page.goto(r.path);
        await settle(page);
        const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).exclude('[role="note"]').analyze();
        const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
        test.expect(serious.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')})`)).toEqual([]);
      });
    }
  });
}
