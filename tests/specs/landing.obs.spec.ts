/** Public OBS Studio page, in mock mode (tests/playwright.config.ts, project "landing"). */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('the footer links to the OBS page, which is in the sitemap', async ({ page, request }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'OBS Studio' }).click();
  await expect(page).toHaveURL(/\/obs$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('OBS Studio');
  expect(await (await request.get('/sitemap.xml')).text()).toContain('/obs');
});

test('covers how it works, installing, supported systems, downloads, troubleshooting and questions', async ({ page }) => {
  await page.goto('/obs');
  for (const name of ['How it works', 'Install guide', 'Supported systems', 'Downloads', 'Troubleshooting', 'Questions']) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  await expect(page.getByText('OBS Studio 32 or newer').first()).toBeVisible();
  await expect(page.getByText(/you do not need OBS/i).first()).toBeVisible();
});

test('downloads are honest while nothing is released, and nothing claims OBS approval or signing', async ({ page }) => {
  await page.goto('/obs');
  for (const os of ['windows', 'macos', 'linux']) await expect(page.getByTestId(`download-${os}`)).toContainText('Not available yet');
  await expect(page.locator('a[download], a[href$=".exe"], a[href$=".pkg"], a[href$=".deb"]')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText(/official(ly)? (approved|endorsed)|notari[sz]ed|code[- ]signed|partner of OBS/i);
  await expect(page.locator('main')).not.toContainText(/\[[A-Z][^\]]*\]/);
});

for (const width of [390, 820, 1280]) {
  test(`/obs at ${width}px: no sideways scroll, no serious accessibility problems`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/obs');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
    expect(errors).toEqual([]);
  });
}
