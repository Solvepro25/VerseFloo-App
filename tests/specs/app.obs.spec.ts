/** OBS Studio pages in the customer app, in mock mode (tests/playwright.config.ts, project "app"). */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const AUTHORIZE = '/integrations/obs/authorize';

test.describe('OBS Studio integration page', () => {
  test('is linked from Settings, and the addendum’s path redirects to it', async ({ page }) => {
    await page.goto('/settings');
    await page.getByRole('link', { name: 'OBS Studio' }).click();
    await expect(page).toHaveURL(/\/integrations\/obs$/);
    await expect(page.getByRole('heading', { level: 1, name: 'OBS Studio' })).toBeVisible();
    await page.goto('/app/integrations/obs');
    await expect(page).toHaveURL(/\/integrations\/obs$/);
  });

  test('shows connection details, versions and install steps, and says OBS is optional', async ({ page }) => {
    await page.goto('/integrations/obs');
    const row = page.getByRole('listitem').filter({ hasText: 'Sound desk PC' });
    await expect(row).toContainText('Online');
    await expect(row).toContainText('Plugin 1.0.0');
    await expect(row).toContainText('OBS 32.2.2');
    await expect(row).toContainText('Windows');
    await expect(page.getByText('OBS Studio 32 or newer')).toBeVisible();
    await expect(page.getByText(/OBS is optional/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Install the plugin' })).toBeVisible();
  });

  test('never offers a download that does not exist', async ({ page }) => {
    await page.goto('/integrations/obs');
    for (const os of ['Windows', 'macOS', 'Linux']) {
      await expect(page.getByTestId(`download-${os.toLowerCase()}`)).toContainText('Not available yet');
    }
    await expect(page.locator('a[download], a[href$=".exe"], a[href$=".pkg"], a[href$=".deb"]')).toHaveCount(0);
  });

  test('revoke and disconnect all need confirmation, and demo mode never fakes them', async ({ page }) => {
    await page.goto('/integrations/obs');
    await page.getByRole('button', { name: 'Disconnect Sound desk PC' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Sound desk PC');
    await dialog.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(dialog.getByText(/Not connected to backend/i)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Sound desk PC')).toBeVisible();
    await page.getByRole('button', { name: 'Disconnect all' }).click();
    await expect(page.getByRole('dialog')).toContainText('every OBS Studio');
  });
});

test.describe('OBS approval page', () => {
  test('a link with a code shows what is connecting, and only the user can decide', async ({ page }) => {
    await page.goto(`${AUTHORIZE}?code=BCDF-GHJK`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Connect OBS Studio?');
    for (const text of ['Sound desk PC', 'Windows', '32.2.2', '1.0.0', 'BCDF-GHJK']) await expect(page.getByText(text, { exact: false }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Deny' })).toBeEnabled();
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText(/Not connected to backend/i)).toBeVisible();
    await expect(page.getByText(/OBS Studio is connected/i)).toHaveCount(0);
  });

  test('a typed code is checked before anything can be approved', async ({ page }) => {
    await page.goto(AUTHORIZE);
    await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    const input = page.getByLabel('Code shown in OBS');
    await input.fill('BCDF');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Enter the 8-character code')).toBeVisible();
    await input.fill('bcdfghjk');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('button', { name: 'Approve' })).toBeVisible();
  });
});

test.describe('return address after sign-in', () => {
  const pending = (next: string) => `/sign-in?next=${encodeURIComponent(next)}`;

  for (const bad of ['https://evil.example/x', '//evil.example/x', '/\\evil.example', 'javascript:alert(1)', '/\t/evil.example']) {
    test(`ignores an outside address: ${JSON.stringify(bad)}`, async ({ page }) => {
      await page.goto(pending(bad));
      await page.getByLabel('Email').fill('church@example.com');
      await page.getByRole('button', { name: 'Send code' }).click();
      await expect(page).toHaveURL(/\/confirm-email$/);
      const stored = await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }));
      expect(stored).not.toContain('evil.example');
      expect(stored).not.toContain('javascript:');
    });
  }

  test('keeps the OBS approval page and its code', async ({ page }) => {
    await page.goto(pending(`${AUTHORIZE}?code=BCDF-GHJK`));
    await page.getByLabel('Email').fill('church@example.com');
    await page.getByRole('button', { name: 'Send code' }).click();
    await expect(page).toHaveURL(/\/confirm-email$/);
    const stored = await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }));
    expect(stored).toContain('/integrations/obs/authorize?code=BCDF-GHJK');
  });
});

for (const width of [390, 820, 1280]) {
  for (const path of ['/integrations/obs', `${AUTHORIZE}?code=BCDF-GHJK`]) {
    test(`${path} at ${width}px: no sideways scroll, no serious accessibility problems`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}
