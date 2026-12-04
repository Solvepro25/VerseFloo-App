/** Admin OBS Studio section, in mock mode (tests/playwright.config.ts, project "admin"). */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const NOT_CONNECTED = /Not connected to backend/i;

test('is in the menu, and shows connections, versions, latency and errors', async ({ page }) => {
  await page.goto('/overview');
  await page.getByRole('link', { name: 'OBS Studio' }).click();
  await expect(page).toHaveURL(/\/obs$/);
  await expect(page.getByRole('heading', { level: 1, name: 'OBS Studio' })).toBeVisible();
  for (const label of ['Connected instances', 'Online now', 'Average latency', 'Errors, 24 hours']) await expect(page.getByText(label, { exact: true })).toBeVisible();
  for (const name of ['Plugin versions', 'OBS versions', 'Systems', 'Connections', 'Recent events']) await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Connections' })).toContainText('Grace Chapel');
  await expect(page.getByRole('table', { name: 'Recent events' })).toContainText('invalid_grant');
});

test('revoking needs a reason and confirmation, and demo mode never fakes it', async ({ page }) => {
  await page.goto('/obs');
  await page.getByRole('button', { name: 'Revoke Sound desk PC' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Revoke connection' }).click();
  await expect(dialog.getByText('Give a reason (5 characters or more)')).toBeVisible();
  await dialog.getByLabel('Reason').fill('Laptop reported stolen');
  await dialog.getByRole('button', { name: 'Revoke connection' }).click();
  await expect(dialog.getByText(NOT_CONNECTED).first()).toBeVisible();
});

test('SUPER can edit the minimum version and notice, and bad versions are rejected', async ({ page }) => {
  await page.goto('/obs?role=super');
  const min = page.getByLabel('Minimum plugin version');
  await min.fill('one point two');
  await page.getByRole('button', { name: 'Save version rules' }).click();
  await expect(page.getByText('Use a version such as 1.2.3')).toBeVisible();
  await min.fill('1.2.0');
  await page.getByLabel('Compatibility notice').fill('Please update before Sunday.');
  await page.getByRole('button', { name: 'Save version rules' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('1.2.0');
  await dialog.getByRole('button', { name: 'Save rules' }).click();
  await expect(dialog.getByText(NOT_CONNECTED).first()).toBeVisible();
});

test('SUPER can deprecate or disable a release, and must confirm disabling it', async ({ page }) => {
  await page.goto('/obs?role=super');
  const row = page.getByRole('row').filter({ hasText: '0.9.0' });
  await expect(row).toContainText('Draft');
  await page.getByLabel('Support for 0.9.0').selectOption('DISABLED');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('can no longer connect');
  await dialog.getByRole('button', { name: 'Disable version' }).click();
  await expect(dialog.getByText(NOT_CONNECTED).first()).toBeVisible();
});

test('adding a release checks the version, link and checksum first', async ({ page }) => {
  await page.goto('/obs?role=super');
  await page.getByRole('button', { name: 'Add release' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Version', { exact: true }).fill('1.0');
  await dialog.getByLabel('Download link').fill('https://evil.example/setup.exe');
  await dialog.getByLabel('SHA-256 checksum').fill('abc');
  await dialog.getByLabel('File size in bytes').fill('0');
  await dialog.getByRole('button', { name: 'Save as draft' }).click();
  for (const text of ['Use a version such as 1.2.3', 'Use an https:// link on versefloo.com', 'Use the 64-character lowercase SHA-256 checksum', 'Enter the file size']) await expect(dialog.getByText(text)).toBeVisible();
  await dialog.getByLabel('Version', { exact: true }).fill('1.0.0');
  await dialog.getByLabel('Download link').fill('https://versefloo.com/downloads/VerseFloo-OBS-Plugin-v1.0.0-Windows-x64.exe');
  await dialog.getByLabel('SHA-256 checksum').fill('a'.repeat(64));
  await dialog.getByLabel('File size in bytes').fill('1200000');
  await expect(dialog.getByLabel('This file is signed')).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Save as draft' }).click();
  await expect(dialog.getByText(NOT_CONNECTED).first()).toBeVisible();
});

test('SUPPORT can view everything and revoke connections, but cannot change versions', async ({ page }) => {
  await page.goto('/obs?role=support');
  await expect(page.getByRole('button', { name: 'Revoke Sound desk PC' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Releases', exact: true })).toBeVisible();
  for (const name of ['Save version rules', 'Add release']) await expect(page.getByRole('button', { name })).toHaveCount(0);
  await expect(page.getByLabel('Minimum plugin version')).toHaveCount(0);
  await expect(page.getByLabel('Support for 0.9.0')).toHaveCount(0);
});

for (const width of [390, 820, 1280]) {
  test(`/obs at ${width}px: no sideways scroll, no serious accessibility problems`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/obs');
    await expect(page.getByRole('heading', { name: 'Recent events' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
    expect(errors).toEqual([]);
  });
}
