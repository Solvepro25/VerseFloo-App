import { expect, settle, test } from '../helpers';

test.describe('app: sign in and code', () => {
  test('sign in validates the email, then goes to the code screen', async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByRole('button', { name: 'Send code' }).click();
    await expect(page.getByText('Enter your email')).toBeVisible();
    await page.getByLabel('Email', { exact: true }).fill('pastor@gracechapel.org');
    await page.getByRole('button', { name: 'Send code' }).click();
    await expect(page).toHaveURL(/\/confirm-email$/);
    await expect(page.getByText('pastor@gracechapel.org')).toBeVisible();
  });

  test('code entry: digits advance, paste fills, invalid code is rejected, verification is never faked', async ({ page }) => {
    await page.goto('/confirm-email');
    await settle(page);
    await page.getByRole('button', { name: 'Verify and continue' }).click();
    await expect(page.getByText('Enter the 6-digit code')).toBeVisible();
    await page.getByLabel('Digit 1').fill('4');
    await expect(page.getByLabel('Digit 2')).toBeFocused();
    await page.getByLabel('Digit 2').evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData('text', '482913');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await expect(page.getByLabel('Digit 6')).toHaveValue('3');
    await page.getByRole('button', { name: 'Verify and continue' }).click();
    await expect(page.getByText('Not connected to backend', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/confirm-email$/);
  });

  test('set up validates required fields and consent', async ({ page }) => {
    await page.goto('/setup?plan=growth');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Enter a name')).toBeVisible();
    await expect(page.getByText('Please accept the Terms of Service and Privacy Policy')).toBeVisible();
    await page.getByLabel('Name of church or individual', { exact: true }).fill('Grace Chapel');
    await page.getByLabel('Email', { exact: true }).fill('pastor@gracechapel.org');
    await page.getByLabel('City', { exact: true }).fill('Lagos');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/confirm-email$/);
  });
});

test.describe('app: plans and payment', () => {
  test('plan selection updates the order summary and payment is never faked', async ({ page }) => {
    await page.goto('/plan?plan=starter');
    await settle(page);
    await expect(page.getByText('Starter, monthly')).toBeVisible();
    await page.getByRole('radio', { name: /Growth/ }).check();
    await expect(page.getByText('Growth, monthly')).toBeVisible();
    await page.getByRole('radio', { name: /Annual/ }).click();
    await expect(page.getByText('Growth, annual')).toBeVisible();
    // no price in demo mode: the plan cannot be bought and nothing pretends to be Google Pay
    await expect(page.getByRole('button', { name: /Pay with Google Pay/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Not available yet' })).toBeDisabled();
  });

  test('payment result without a reference shows the failure card, with all states in review mode', async ({ page }) => {
    await page.goto('/payment-result');
    await expect(page.getByText('Your payment did not go through')).toBeVisible();
    await page.goto('/payment-result?states=all');
    for (const t of ['Confirming your payment', 'Payment confirmed', 'Your payment did not go through']) await expect(page.getByText(t)).toBeVisible();
  });

  test('trial states follow the subscription', async ({ page }) => {
    await page.goto('/trial-started?demo=trialing');
    await expect(page.getByRole('heading', { name: 'Your free trial has started' })).toBeVisible();
    await page.getByRole('link', { name: 'Open the live console' }).click();
    await expect(page).toHaveURL(/\/console/);
    await expect(page.getByText(/Free trial · 5 days left/)).toBeVisible();
    await page.goto('/trial-ended?demo=trial-ended');
    await page.getByRole('radio', { name: /Ministry/ }).check();
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await expect(page.getByText('Not connected to backend', { exact: true })).toBeVisible();
  });
});

test.describe('app: live console', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/console?demo=active');
    await settle(page, 900);
  });

  test('suggestions: show updates the preview, dismiss removes it', async ({ page }) => {
    const preview = page.getByLabel('Audience preview');
    await expect(preview).toContainText('John 3:16');
    await page.getByRole('button', { name: 'Show', exact: true }).first().click();
    await expect(preview).toContainText('Psalm 23:1');
    await expect(page.getByText('Recent activity').locator('..')).toContainText('Psalm 23:1 · KJV');
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.getByText('82% match')).toHaveCount(0);
  });

  test('previous / next verse, clear, auto/manual, version picker', async ({ page }) => {
    const preview = page.getByLabel('Audience preview');
    await page.getByRole('button', { name: 'Next verse' }).click();
    await expect(preview).toContainText('John 3:17');
    await page.getByRole('button', { name: 'Previous verse' }).click();
    await page.getByRole('button', { name: 'Previous verse' }).click();
    await expect(preview).toContainText('John 3:15');
    await page.getByLabel('Bible version', { exact: true }).selectOption('NLT');
    await expect(preview).toContainText('John 3:15 · NLT');
    await page.getByRole('radio', { name: 'Manual' }).click();
    await expect(page.getByRole('radio', { name: 'Manual' })).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: /^Clear/ }).click();
    await expect(preview).toContainText('Screen cleared');
    await expect(page.getByRole('button', { name: 'Next verse' })).toBeDisabled();
  });

  test('song following shows the chosen stanza', async ({ page }) => {
    await page.getByRole('button', { name: /Stanza 3/ }).click();
    await expect(page.getByLabel('Audience preview')).toContainText('Amazing Grace · Stanza 3');
  });

  test('microphone: start listening drives the waveform and the session timer, stop ends it', async ({ page, context }) => {
    await context.grantPermissions(['microphone']);
    await page.reload();
    await settle(page, 600);
    await page.getByRole('button', { name: /Tap to start/ }).click();
    await expect(page.getByText('Listening', { exact: true })).toBeVisible();
    await page.waitForTimeout(1300);
    await expect(page.getByText(/00:00:0[1-9]/)).toBeVisible();
    await page.getByRole('button', { name: /Tap to stop/ }).click();
    await expect(page.getByText('Not listening')).toBeVisible();
  });

  test('audience screen stays in sync over BroadcastChannel and reports connected', async ({ page, context }) => {
    const projector = await context.newPage();
    await projector.goto('/present/K7F2-93QA');
    await settle(projector, 800);
    await expect(projector.getByText('For God so loved the world', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Next verse' }).click();
    await expect(projector.getByText(/John 3:17 · KJV/)).toBeVisible();
    await page.getByRole('button', { name: /Stanza 2/ }).click();
    await expect(projector.getByText(/Amazing Grace · Stanza 2/)).toBeVisible();
    await page.getByRole('button', { name: /^Clear/ }).click();
    await expect(projector.getByText('Waiting for the service to begin')).toBeVisible();
    await expect(page.getByText('Audience screen connected')).toBeVisible({ timeout: 8000 });
  });
});

test.describe('app: audience link', () => {
  test('copy and reset (with confirmation)', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/audience-link');
    await settle(page);
    await expect(page.getByRole('img', { name: /QR code for/ })).toBeVisible();
    const link = page.getByLabel('Link', { exact: true });
    const before = await link.inputValue();
    await page.getByRole('button', { name: 'Copy' }).click();
    await expect(page.getByText('Link copied.')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(before);
    await page.getByRole('button', { name: 'Reset link' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('disconnects any open audience screens');
    await dialog.getByRole('button', { name: 'Reset link' }).click();
    await expect(link).not.toHaveValue(before);
  });
});

test.describe('app: library', () => {
  test('song search, rights filter and add to set', async ({ page }) => {
    await page.goto('/songs');
    await settle(page);
    await page.getByLabel('Search songs').fill('grace');
    await expect(page.getByRole('row')).toHaveCount(2);
    await page.getByLabel('Search songs').fill('');
    await page.getByRole('button', { name: 'Licensed', exact: true }).click();
    await expect(page.getByRole('cell', { name: /Great Is Thy Faithfulness/ }).first()).toBeVisible();
    await expect(page.getByRole('cell', { name: /Amazing Grace/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Add Great Is Thy Faithfulness to your set' }).click();
    await expect(page.getByText('Great Is Thy Faithfulness added to your set.')).toBeVisible();
  });

  test('song submission validates and never fakes a review submission', async ({ page }) => {
    await page.goto('/songs');
    await page.getByRole('button', { name: 'Submit for review' }).click();
    await expect(page.getByText('Enter the song title')).toBeVisible();
    await expect(page.getByText('Enter the author')).toBeVisible();
    await expect(page.getByText('Confirm you have the right to share these lyrics')).toBeVisible();
    await page.getByLabel('Title', { exact: true }).fill('Nothing but the Blood');
    await page.getByLabel('Author', { exact: true }).fill('Robert Lowry');
    await page.getByLabel('Lyrics', { exact: true }).fill('What can wash away my sin?\nNothing but the blood of Jesus');
    await page.getByLabel('Credits', { exact: true }).fill('Public domain (Robert Lowry, 1876)');
    await page.getByRole('checkbox', { name: /right to share/ }).check();
    await page.getByRole('button', { name: 'Submit for review' }).click();
    await expect(page.getByText('Not connected to backend', { exact: true })).toBeVisible();
  });

  test('song detail: show on screen goes to the console with the lyrics', async ({ page }) => {
    await page.goto('/songs/amazing-grace');
    await page.getByRole('button', { name: 'Show on screen' }).click();
    await expect(page).toHaveURL(/\/console/);
    await expect(page.getByLabel('Audience preview')).toContainText('Amazing Grace · Stanza 1');
  });

  test('bible versions: toggle and change default', async ({ page }) => {
    await page.goto('/bible-versions?demo=active');
    await settle(page);
    const nkjv = page.getByRole('switch', { name: 'NKJV in use' });
    await nkjv.click();
    await expect(nkjv).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByText('4 of 5 versions in use on your plan')).toBeVisible();
    await page.getByRole('button', { name: 'Change default' }).click();
    await page.getByRole('dialog').getByRole('button', { name: /NLT/ }).click();
    await expect(page.getByText('Default version changed.')).toBeVisible();
  });

  test('service history: view shows that service', async ({ page }) => {
    await page.goto('/history');
    await settle(page);
    await page.getByRole('button', { name: 'View' }).nth(1).click();
    await expect(page.getByRole('heading', { name: 'Wed, Oct 29' })).toBeVisible();
  });
});

test.describe('app: account', () => {
  test('settings save (reversible) and audience colours', async ({ page }) => {
    await page.goto('/settings');
    await settle(page);
    await page.getByLabel('City', { exact: true }).fill('Abuja');
    await page.getByText('High contrast').click();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Settings saved.')).toBeVisible();
  });

  test('data deletion needs a code, the checkbox and a confirmation dialog, and is never faked', async ({ page }) => {
    await page.goto('/settings/data');
    await settle(page);
    const del = page.getByRole('button', { name: 'Delete my data' });
    await expect(del).toBeDisabled();
    await page.getByRole('checkbox', { name: /cannot be undone/ }).check();
    await del.click();
    await expect(page.getByText('Enter the 6-digit code')).toBeVisible();
    for (const [i, d] of [...'482913'].entries()) await page.locator(`#del-${i}`).fill(d);
    await del.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('This cannot be undone');
    await dialog.getByRole('button', { name: 'Delete my data' }).click();
    await expect(dialog.getByText('Not connected to backend', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Request export' }).click();
    await expect(page.getByText('Not connected to backend', { exact: true }).first()).toBeVisible();
  });

  test('terms update: accept is disabled until ticked, then not faked', async ({ page }) => {
    await page.goto('/terms-update');
    await settle(page);
    const accept = page.getByRole('button', { name: 'Accept and continue' });
    await expect(accept).toBeDisabled();
    await page.getByRole('checkbox').check();
    await accept.click();
    await expect(page.getByText('Not connected to backend', { exact: true })).toBeVisible();
  });

  test('switch device: code validation, then not faked; emergency switch not faked', async ({ page }) => {
    await page.goto('/switch-device');
    await settle(page);
    await page.getByRole('button', { name: 'Switch to this device' }).click();
    await expect(page.getByText('Enter the 6-digit code')).toBeVisible();
    for (const [i, d] of [...'123456'].entries()) await page.locator(`#sw-${i}`).fill(d);
    await page.getByRole('button', { name: 'Switch to this device' }).click();
    await expect(page.getByText('Not connected to backend', { exact: true })).toBeVisible();
    await page.goto('/switch-device/unavailable');
    await page.getByRole('button', { name: 'Request emergency switch' }).click();
    await expect(page.getByText('Not connected to backend', { exact: true })).toBeVisible();
  });

  test('billing: cancel asks for confirmation and is not faked', async ({ page }) => {
    await page.goto('/billing?demo=active');
    await settle(page);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Cancel subscription' }).click();
    await expect(dialog.getByText('Not connected to backend', { exact: true })).toBeVisible();
  });

  test('bottom tab bar below 700px navigates', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/console');
    const tabs = page.getByRole('navigation', { name: 'Main' }).last();
    await tabs.getByRole('link', { name: 'Songs' }).click();
    await expect(page).toHaveURL(/\/songs/);
    await expect(tabs.getByRole('link', { name: 'Songs' })).toHaveAttribute('aria-current', 'page');
  });
});
