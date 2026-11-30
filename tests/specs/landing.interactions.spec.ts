import { expect, settle, test } from '../helpers';

test.describe('landing: navigation', () => {
  test('header section links scroll to their sections', async ({ page }) => {
    await page.goto('/');
    for (const [label, id] of [
      ['Features', 'features'],
      ['How it works', 'how-it-works'],
      ['Bible versions', 'bible-versions'],
      ['Pricing', 'pricing'],
      ['FAQ', 'faq'],
      ['Support', 'support'],
    ] as const) {
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`#${id}$`));
      await expect(page.locator(`#${id}`)).toBeInViewport();
    }
  });

  test('header stays sticky while scrolling', async ({ page }) => {
    await page.goto('/');
    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(300);
    const top = await page.locator('header').first().evaluate((h) => h.getBoundingClientRect().top);
    expect(top).toBe(0);
  });

  test('mobile menu opens, links work, Escape closes', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Menu' });
    await menu.click();
    const nav = page.getByRole('navigation', { name: 'Mobile' });
    await expect(nav).toBeVisible();
    await nav.getByRole('link', { name: 'Pricing' }).click();
    await expect(page).toHaveURL(/#pricing$/);
    await expect(nav).toBeHidden();
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.keyboard.press('Escape');
    await expect(nav).toBeHidden();
  });

  test('sign in and get started go to the app (env-driven URLs)', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Sign in' }).first()).toHaveAttribute('href', /\/sign-in$/);
    await expect(page.getByRole('link', { name: 'Get started' })).toHaveAttribute('href', /\/setup$/);
    await expect(page.getByRole('link', { name: 'Start free trial' }).first()).toHaveAttribute('href', /\/setup$/);
  });

  test('footer legal links open the legal pages', async ({ page }) => {
    await page.goto('/');
    const footer = page.getByRole('navigation', { name: 'Footer' });
    for (const [name, path, title] of [
      ['Privacy Policy', '/privacy', 'Privacy Policy'],
      ['Terms of Service', '/terms', 'Terms of Service'],
      ['Refund policy', '/refund', 'Refund Policy'],
    ] as const) {
      await footer.getByRole('link', { name }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      await page.goBack();
    }
  });
});

test.describe('landing: pricing and FAQ', () => {
  test('monthly / annual toggle switches prices and labels', async ({ page }) => {
    await page.goto('/#pricing');
    const group = page.getByRole('radiogroup', { name: 'Billing period' });
    await expect(group.getByRole('radio', { name: 'Monthly' })).toHaveAttribute('aria-checked', 'true');
    // prices come only from the database (GET /v1/public/plans); demo mode has none, so none is invented
    await expect(page.getByText('$29.99')).toHaveCount(0);
    await expect(page.getByText('Price not available yet').first()).toBeVisible();
    await group.getByRole('radio', { name: /Annual/ }).click();
    await expect(group.getByRole('radio', { name: /Annual/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText('Price not available yet').first()).toBeVisible(); // no annual price either until an admin sets one
    await group.getByRole('radio', { name: /Annual/ }).press('ArrowLeft');
    await expect(group.getByRole('radio', { name: 'Monthly' })).toHaveAttribute('aria-checked', 'true');
  });

  test('each plan CTA starts a trial with that plan', async ({ page }) => {
    await page.goto('/#pricing');
    for (const plan of ['starter', 'growth', 'ministry']) {
      const name = plan[0]!.toUpperCase() + plan.slice(1);
      await expect(page.getByRole('link', { name: `Start free trial on ${name}` })).toHaveAttribute('href', new RegExp(`/setup\\?plan=${plan}$`));
    }
  });

  test('FAQ accordion: first open, others toggle', async ({ page }) => {
    await page.goto('/#faq');
    const first = page.getByRole('button', { name: /How does VerseFloo work\?/ });
    await expect(first).toHaveAttribute('aria-expanded', 'true');
    const second = page.getByRole('button', { name: 'Which Bible versions are included?' });
    await expect(second).toHaveAttribute('aria-expanded', 'false');
    await second.click();
    await expect(second).toHaveAttribute('aria-expanded', 'true');
    await first.click();
    await expect(first).toHaveAttribute('aria-expanded', 'false');
  });
});

test.describe('landing: contact form', () => {
  test('invalid submission shows field errors', async ({ page }) => {
    await page.goto('/#support');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText('Enter your name')).toBeVisible();
    await expect(page.getByText('Enter your email')).toBeVisible();
    await page.getByLabel('Email', { exact: true }).fill('not-an-email');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText('Enter a valid email')).toBeVisible();
  });

  test('valid submission without a backend shows "Not connected to backend"', async ({ page }) => {
    await page.goto('/#support');
    await page.getByLabel('Name', { exact: true }).fill('Grace Chapel');
    await page.getByLabel('Email', { exact: true }).fill('pastor@gracechapel.org');
    await page.getByLabel('Message', { exact: true }).fill('How do I add my church licence number?');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText('Not connected to backend', { exact: true })).toBeVisible();
    await expect(page.getByText('Message sent')).toHaveCount(0);
  });
});

test.describe('landing: legal pages', () => {
  test('table of contents jumps to sections and tracks the current one', async ({ page }) => {
    await page.goto('/privacy');
    await settle(page);
    const toc = page.getByRole('link', { name: '7. Your rights' });
    await toc.click();
    await expect(page).toHaveURL(/#your-rights$/);
    await expect(toc).toHaveAttribute('aria-current', 'location');
  });

  test('mobile section select jumps to the chosen section', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/terms');
    await page.getByLabel('On this page').selectOption({ label: '4. Talk hours' });
    await expect(page.locator('#talk-hours')).toBeInViewport();
  });

  test('placeholders from config are resolved and the rebrand applied', async ({ page }) => {
    await page.goto('/privacy');
    const text = (await page.locator('main').innerText()) + (await page.locator('footer').innerText());
    expect(text).not.toMatch(/WordAlive/i);
    expect(text).not.toContain('[SUPPORT EMAIL]');
    expect(text).toContain('support@versefloo.com');
  });

  test('404 page links back home', async ({ page }) => {
    const res = await page.goto('/nope/not-here');
    expect(res?.status()).toBe(404);
    await page.getByRole('link', { name: 'Back to the homepage' }).click();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe('landing: SEO', () => {
  test('metadata, sitemap, robots and OG image', async ({ page, request }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/VerseFloo/);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /Bible scriptures/);
    await expect(page.locator('meta[property="og:image"]')).toHaveCount(1);
    expect((await request.get('/sitemap.xml')).status()).toBe(200);
    expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap:');
    const og = await request.get('/opengraph-image');
    expect(og.headers()['content-type']).toContain('image/png');
    // installable PWA: manifest and a versioned service worker
    expect((await request.get('/sw.js')).status()).toBe(200);
    expect((await request.get('/manifest.webmanifest')).status()).toBe(200);
  });
});
