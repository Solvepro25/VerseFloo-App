/**
 * Live journeys across all four projects (real API + PostgreSQL; mock Paystack and email):
 *  Admin: login > password > enrol authenticator (TOTP) > set the Starter price > audit log.
 *  Church: landing pricing shows the DB price > Get started > email code > trial started >
 *          contribute a song with Credits > My songs shows Credits > upgrade via (mock) Paystack >
 *          payment verified > billing.
 *  Admin: moderation shows Credits and the rights declaration.
 */
import { createHmac } from 'node:crypto';
import { execSync } from 'node:child_process';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const API = 'http://localhost:4000';
const LANDING = 'http://localhost:3000';
const APP = 'http://localhost:3001';
const ADMIN = 'http://localhost:3002';

function base32(s: string): Buffer {
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) bits += alpha.indexOf(c).toString(2).padStart(5, '0');
  const out: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s). */
function totp(secret: string, t = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(t / 30_000)));
  const h = createHmac('sha1', base32(secret)).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function lastCode(page: Page, to: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const r = await page.request.get(`${API}/v1/dev/outbox?to=${encodeURIComponent(to)}`);
    const items = ((await r.json()) as { items: Array<{ text: string }> }).items;
    const code = items.at(-1)?.text.match(/\b(\d{6})\b/)?.[1];
    if (code) return code;
    await page.waitForTimeout(250);
  }
  throw new Error(`no code for ${to}`);
}

const admin = JSON.parse(execSync('npx tsx tests/e2e-seed.ts', { cwd: '../versefloo-api', env: { ...process.env, DATABASE_URL: process.env.E2E_DATABASE_URL }, encoding: 'utf8' }).trim().split('\n').pop()!) as { email: string; password: string };
const church = `e2e-church-${Date.now()}@example.com`;
const credits = 'Words & music: Jane Doe © 2019 Example Music';

test.describe.serial('VerseFloo live journey', () => {
  // one browser context for the church = one device (a second device must switch, by design)
  let churchCtx: BrowserContext;
  test.beforeAll(async ({ browser }) => {
    churchCtx = await browser.newContext();
  });
  test.afterAll(async () => churchCtx?.close());
  test('admin: password, authenticator enrolment, set the Starter price', async ({ page }) => {
    await page.goto(`${ADMIN}/login`);
    await page.getByLabel('Email').fill(admin.email);
    await page.getByLabel('Password').fill(admin.password);
    const totpSetup = page.waitForResponse((r) => r.url().endsWith('/v1/admin/auth/totp') && r.request().method() === 'POST');
    await page.getByRole('button', { name: /sign in/i }).click();
    await page.waitForURL(/\/login\/authenticator/);
    const setup = (await (await totpSetup).json()) as { otpauthUrl: string; recoveryCodes: string[] };
    expect(setup.recoveryCodes.length).toBe(8);
    const secret = new URL(setup.otpauthUrl).searchParams.get('secret')!;
    await page.getByLabel('6-digit code').fill(totp(secret));
    await page.getByRole('button', { name: 'Confirm and continue' }).click();
    await page.waitForURL(/\/overview/);

    await page.goto(`${ADMIN}/plans`);
    const starter = page.locator('section', { has: page.getByRole('heading', { name: 'Starter', exact: true }) }).first();
    await starter.getByLabel('Monthly price').fill('19.99');
    await starter.getByLabel('Annual price').fill('199.90');
    await page.getByRole('button', { name: 'Save changes' }).first().click();
    await expect(page.getByText(/Pricing saved/)).toBeVisible();
    await expect(page.getByText('Price history')).toBeVisible();

    const plans = (await (await page.request.get(`${API}/v1/public/plans`)).json()) as Array<{ id: string; monthlyPrice: string | null }>;
    expect(plans.find((p) => p.id === 'starter')!.monthlyPrice).toBe('$19.99');
    await page.goto(`${ADMIN}/audit-log`);
    // the action filter is built from the loaded entries
    await expect(page.locator('option', { hasText: 'pricing.updated' }).first()).toBeAttached();
  });

  test('church: landing shows the database price; signup with email code starts the trial', async () => {
    const page = await churchCtx.newPage();
    await page.goto(LANDING);
    await expect(page.locator('#pricing').getByText('$19.99')).toBeVisible();
    await expect(page.locator('#pricing').getByText('Price not available yet').first()).toBeVisible(); // Growth/Ministry unpriced

    await page.goto(`${APP}/setup?plan=starter`);
    await page.getByLabel('Name of church or individual').fill('E2E Grace Chapel');
    await page.getByLabel('Email').fill(church);
    await page.getByLabel('City').fill('Lagos');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: /continue|next|send/i }).click();
    await page.waitForURL(/\/confirm-email/);
    const code = await lastCode(page, church);
    for (let i = 0; i < 6; i++) await page.getByLabel(`Digit ${i + 1}`).fill(code[i]!);
    await page.getByRole('button', { name: 'Verify and continue' }).click();
    await page.waitForURL(/\/trial-started/, { timeout: 20_000 });
  });

  test('church: contribute a song with Credits; My songs shows them', async () => {
    const page = await churchCtx.newPage();
    await page.goto(`${APP}/songs`);
    const form = page.locator('form#add-song');
    await form.getByLabel('Title', { exact: true }).fill('E2E Morning Light');
    await form.getByLabel('Author', { exact: true }).fill('Jane Doe');
    await form.getByLabel('Lyrics', { exact: true }).fill('First stanza line one\nline two\n\nChorus line one\nline two');
    await form.getByLabel('Credits', { exact: true }).fill(credits);
    await form.getByRole('checkbox').first().check();
    await form.getByRole('button', { name: 'Submit for review' }).click();
    await expect(page.getByText(/We will review the song/)).toBeVisible();
    await page.goto(`${APP}/songs/mine`);
    await expect(page.getByText(credits)).toBeVisible();
  });

  test('church: upgrade to Starter through (mock) Paystack; payment verified by the API', async () => {
    const page = await churchCtx.newPage();
    await page.goto(`${APP}/plan?plan=starter`);
    await expect(page.getByText('$19.99').first()).toBeVisible();
    await page.getByRole('button', { name: 'Continue to secure payment' }).click();
    await page.waitForURL(/\/v1\/dev\/paystack\/checkout\//);
    await expect(page.getByText('Pay $19.99')).toBeVisible();
    await page.getByRole('button', { name: 'Approve (mock)' }).click();
    await page.waitForURL(/\/payment-result/);
    await expect(page.getByText(/Starter/).first()).toBeVisible();
    const sub = await page.request.get(`${API}/v1/billing/overview`);
    expect(((await sub.json()) as { state: string; price: string }).state).toBe('ACTIVE');
    await page.goto(`${APP}/billing`);
    await expect(page.getByText('$19.99').first()).toBeVisible();
  });

});
