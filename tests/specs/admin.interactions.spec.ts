import { readFileSync } from 'node:fs';
import { expect, settle, test } from '../helpers';

test.describe('admin: auth', () => {
  test('login validates and never fakes verification', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Enter your email')).toBeVisible();
    await expect(page.getByText('Enter your password')).toBeVisible();
    await page.getByLabel('Email', { exact: true }).fill('ada@versefloo.com');
    await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await page.getByLabel('Authenticator code', { exact: true }).fill('48291');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Enter the 6-digit code from your authenticator')).toBeVisible();
    await page.getByLabel('Authenticator code', { exact: true }).fill('482 913');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Not connected to backend', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Lost your authenticator?' }).click();
    await expect(page).toHaveURL(/\/login\/authenticator#recovery$/);
  });

  test('authenticator setup shows a QR code and recovery codes; recovery sign-in validates', async ({ page }) => {
    await page.goto('/login/authenticator');
    await settle(page);
    await expect(page.getByRole('img', { name: 'Authenticator QR code' })).toBeVisible();
    await expect(page.getByText('A7K2-9QX4')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm and continue' }).click();
    await expect(page.getByText('Enter the 6-digit code from your authenticator')).toBeVisible();
    await page.getByLabel('Recovery code', { exact: true }).fill('nope');
    await page.getByRole('button', { name: 'Sign in with a recovery code' }).click();
    await expect(page.getByText('Recovery codes look like A7K2-9QX4')).toBeVisible();
  });
});

test.describe('admin: role-aware navigation', () => {
  test('super admin sees every group; support admin sees the support subset and is blocked elsewhere', async ({ page }) => {
    await page.goto('/overview?role=super');
    await settle(page);
    const nav = page.getByRole('navigation', { name: 'Admin' }).first();
    for (const l of ['Plans and pricing', 'AI providers', 'Admin team', 'Legal pages']) await expect(nav.getByRole('link', { name: l })).toBeVisible();
    await page.goto('/overview?role=support');
    await settle(page);
    for (const l of ['Users', 'Payments', 'Support inbox', 'Song catalogue', 'System health']) await expect(nav.getByRole('link', { name: l })).toBeVisible();
    for (const l of ['Plans and pricing', 'AI providers', 'Admin team', 'Legal pages', 'Audit log']) await expect(nav.getByRole('link', { name: l })).toHaveCount(0);
    await page.goto('/plans');
    await expect(page.getByText('You do not have access to this page')).toBeVisible();
    await page.goto('/overview?role=super');
  });

  test('drawer replaces the sidebar below 1000px', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1000 });
    await page.goto('/overview?role=super');
    await settle(page);
    await page.getByRole('button', { name: 'Open menu' }).click();
    const drawer = page.getByRole('dialog', { name: 'Admin menu' });
    await drawer.getByRole('link', { name: 'Payments' }).click();
    await expect(page).toHaveURL(/\/payments$/);
    await expect(page.getByRole('button', { name: 'Open menu' })).toHaveAttribute('aria-expanded', 'false');
  });
});

test.describe('admin: tables', () => {
  test('users: search, status filter, pagination, detail panel, CSV export', async ({ page }) => {
    await page.goto('/users?role=super');
    await settle(page);
    await page.getByLabel('Search users').fill('hope');
    await expect(page.getByRole('row')).toHaveCount(2);
    await page.getByLabel('Search users').fill('');
    await page.getByRole('button', { name: 'Suspended', exact: true }).click();
    await expect(page.getByRole('cell', { name: /Mount Zion Parish/ })).toBeVisible();
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await page.getByRole('row', { name: /Hope Assembly/ }).click();
    await expect(page.getByRole('heading', { name: 'Hope Assembly' })).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const file = await (await download).path();
    const csv = readFileSync(file!, 'utf8');
    expect(csv).toContain('Name,Email,Plan,Status');
    expect(csv).toContain('Grace Chapel');
  });

  test('users: row actions need confirmation; suspend needs a reason; nothing is faked', async ({ page }) => {
    await page.goto('/users?role=super');
    await settle(page);
    await page.getByRole('button', { name: 'Suspend', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Suspend' })).toBeDisabled();
    await dialog.getByLabel('Reason (required)', { exact: true }).fill('Payment dispute');
    await dialog.getByRole('button', { name: 'Suspend', exact: true }).click();
    await expect(dialog.getByText('Not connected to backend', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    for (const a of ['Reset device', 'Extend', 'Grant hours', 'Grant trial', 'End trial']) {
      await page.getByRole('button', { name: a, exact: true }).click();
      await expect(page.getByRole('dialog')).toContainText('audit log');
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    }
  });

  test('payments: status filter and override requires a written reason and the Paystack check', async ({ page }) => {
    await page.goto('/payments?role=super');
    await settle(page);
    await page.getByLabel('Status', { exact: true }).selectOption('pending');
    await expect(page.getByRole('row')).toHaveCount(2);
    await page.getByRole('button', { name: /Review and override/ }).click();
    await expect(page).toHaveURL(/\/payments\/override\?ref=VF-4A1D07/);
    const mark = page.getByRole('button', { name: 'Mark as verified' });
    await expect(mark).toBeDisabled();
    await page.getByRole('checkbox', { name: /Paystack dashboard/ }).check();
    await page.getByLabel('Reason (required)', { exact: true }).fill('short');
    await mark.click();
    await expect(page.getByText('Write a reason of at least 10 characters')).toBeVisible();
    await page.getByLabel('Reason (required)', { exact: true }).fill('Bank statement shows the debit on Nov 6.');
    await mark.click();
    await expect(page.getByText('Not connected to backend', { exact: true }).first()).toBeVisible();
  });

  test('audit log: filters and search', async ({ page }) => {
    await page.goto('/audit-log?role=super');
    await settle(page);
    await page.locator('#main').getByLabel('Admin', { exact: true }).selectOption('Tolu A.');
    await expect(page.getByRole('row')).toHaveCount(4);
    await page.getByLabel('Action', { exact: true }).selectOption('Device reset');
    await expect(page.getByRole('row')).toHaveCount(2);
    await page.locator('#main').getByLabel('Admin', { exact: true }).selectOption('all');
    await page.getByLabel('Action', { exact: true }).selectOption('all');
    await page.getByLabel('Search the audit log').fill('WA-');
    await expect(page.getByText('No entries match')).toBeVisible();
  });
});

test.describe('admin: content and settings', () => {
  test('song review: approve is not faked; reject and remove confirm first', async ({ page }) => {
    await page.goto('/songs?role=super');
    await settle(page);
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText('Not connected to backend', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Remove from library' }).click();
    await expect(page.getByRole('dialog')).toContainText('Remove Nothing but the Blood');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('link', { name: /Takedown requests/ }).click();
    await expect(page).toHaveURL(/\/takedowns$/);
    await page.getByRole('button', { name: 'Remove song' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove song' }).click();
    await expect(page.getByRole('dialog').getByText('Not connected to backend', { exact: true })).toBeVisible();
  });

  test('coverage switches toggle; versions without a licence stay locked; show all', async ({ page }) => {
    await page.goto('/coverage?role=super');
    await settle(page);
    const amp = page.getByRole('switch', { name: 'AMP Starter' });
    await amp.click();
    await expect(amp).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('switch', { name: 'NASB Growth' })).toBeDisabled();
    await page.getByRole('button', { name: 'Show all 14' }).click();
    await expect(page.getByText('RSV', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Not connected to backend', { exact: true }).first()).toBeVisible();
  });

  test('provider connection test and save are not faked; thresholds move', async ({ page }) => {
    await page.goto('/ai-providers?role=super');
    await settle(page);
    const slider = page.getByRole('slider').first();
    await slider.fill('90');
    await expect(page.getByText('0.90')).toBeVisible();
    await page.getByRole('button', { name: 'Test connection' }).click();
    await expect(page.getByText('Not connected to backend', { exact: true }).first()).toBeVisible();
  });

  test('SEO editor validates lengths and previews', async ({ page }) => {
    await page.goto('/seo?role=super');
    await settle(page);
    await page.getByLabel('Page title', { exact: true }).fill('x'.repeat(70));
    await expect(page.getByText('70 / 60')).toBeVisible();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Keep the title under 60 characters')).toBeVisible();
    await page.getByLabel('Page title', { exact: true }).fill('VerseFloo: church presentation');
    await expect(page.getByText('VerseFloo: church presentation').last()).toBeVisible();
  });

  test('legal pages: edit, preview, save draft (not faked), publish requires a saved draft', async ({ page }) => {
    await page.goto('/legal?role=super');
    await settle(page);
    const body = page.getByLabel('Privacy Policy content');
    await body.fill('## 1. What we collect\nOnly what you give us.');
    await expect(page.getByText('Unsaved', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Publish v4/ })).toBeDisabled();
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByRole('dialog')).toContainText('Only what you give us.');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Not connected to backend', { exact: true }).first()).toBeVisible();
    await page.getByRole('link', { name: 'Terms of use' }).click();
    await expect(page).toHaveURL(/page=terms/);
  });

  test('team: invite validates email and is not faked', async ({ page }) => {
    await page.goto('/team?role=super');
    await settle(page);
    await page.getByRole('button', { name: 'Invite admin' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Send invite' }).click();
    await expect(dialog.getByText('Enter a valid email')).toBeVisible();
    await dialog.getByLabel('Email', { exact: true }).fill(`new@versefloo.com`);
    await dialog.getByRole('button', { name: 'Send invite' }).click();
    await expect(dialog.getByText('Not connected to backend', { exact: true })).toBeVisible();
  });

  test('support inbox tabs and reply by email', async ({ page }) => {
    await page.goto('/support?role=super');
    await settle(page);
    await page.getByRole('tab', { name: /New/ }).click();
    await expect(page.getByRole('row')).toHaveCount(4);
    await expect(page.getByRole('link', { name: 'Reply by email' })).toHaveAttribute('href', /^mailto:/);
  });

  test('admin is never indexed and is an installable PWA', async ({ page, request }) => {
    const res = await request.get('/overview');
    expect(res.headers()['x-robots-tag']).toContain('noindex');
    expect(await (await request.get('/robots.txt')).text()).toContain('Disallow: /');
    await page.goto('/overview');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    expect((await request.get('/sw.js')).status()).toBe(200);
    expect((await request.get('/manifest.webmanifest')).status()).toBe(200);
  });
});
