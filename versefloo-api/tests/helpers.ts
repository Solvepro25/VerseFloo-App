import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { describe } from 'vitest';
import { buildApp } from '../src/app.js';
import { emailProvider, MockEmail } from '../src/integrations/email/index.js';
import { encrypt, randomToken } from '../src/lib/crypto.js';
import { db } from '../src/lib/db.js';
import { hashPassword, totp } from '../src/lib/password.js';
import fixture from './fixtures/kjv-sample.json' with { type: 'json' };
import { BOOKS } from '../src/domain/bible/books.js';

export const hasDb = Boolean(process.env.TEST_DATABASE_URL);
export const describeDb = hasDb ? describe : describe.skip;

let appPromise: Promise<FastifyInstance> | null = null;
export function getApp() {
  appPromise ??= buildApp().then(async (a) => {
    await a.ready();
    return a;
  });
  return appPromise;
}

export const outbox = () => emailProvider() as MockEmail;

export function lastCode(email: string): string {
  const m = outbox().latest(email.toLowerCase());
  const code = m?.text.match(/\b(\d{6})\b/)?.[1];
  if (!code) throw new Error(`No code emailed to ${email}`);
  return code;
}

export const uniqueEmail = (prefix = 'church') => `${prefix}-${randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, '')}@example.com`;

/** Cookie-jar client with CSRF header and a stable device id. */
export class Client {
  cookies = new Map<string, string>();
  constructor(
    public deviceId = randomToken(12),
    public userAgent = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36',
  ) {}
  get cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  async req(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown, headers: Record<string, string> = {}): Promise<LightMyRequestResponse> {
    const app = await getApp();
    const csrf = this.cookies.get('vf_admin_csrf') && url.startsWith('/v1/admin') ? this.cookies.get('vf_admin_csrf') : this.cookies.get('vf_csrf');
    const res = await app.inject({
      method,
      url,
      ...(body !== undefined ? { payload: body as object } : {}),
      headers: { 'user-agent': this.userAgent, origin: 'http://localhost:3001', ...(this.cookies.size ? { cookie: this.cookieHeader } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}), ...headers },
    });
    for (const c of res.cookies as Array<{ name: string; value: string; maxAge?: number }>) {
      if (c.value === '' || c.maxAge === 0) this.cookies.delete(c.name);
      else this.cookies.set(c.name, c.value);
    }
    return res;
  }
}

/** Full signup through the API (start → emailed code → verify). */
export async function signup(email = uniqueEmail(), client = new Client()) {
  const start = await client.req('POST', '/v1/auth/signup/start', { name: 'Grace Chapel', email, city: 'Lagos', country: 'Nigeria', language: 'English', defaultVersion: 'KJV', licenceNumber: '', acceptTerms: true });
  if (start.statusCode !== 200) throw new Error(`signup/start ${start.statusCode} ${start.body}`);
  const verify = await client.req('POST', '/v1/auth/signup/verify', { email, code: lastCode(email), deviceId: client.deviceId });
  if (verify.statusCode !== 200) throw new Error(`signup/verify ${verify.statusCode} ${verify.body}`);
  const user = await db().user.findUniqueOrThrow({ where: { email } });
  return { client, email, user };
}

/** Create an admin with an enrolled authenticator and sign in. */
export async function adminClient(role: 'SUPER' | 'SUPPORT' = 'SUPER') {
  const email = uniqueEmail(`admin-${role.toLowerCase()}`);
  const password = `pw-${randomToken(12)}`;
  const secret = totp.newSecret();
  const admin = await db().adminUser.create({ data: { email, name: `Test ${role}`, role, passwordHash: await hashPassword(password), totpSecretEnc: encrypt(secret) } });
  const client = new Client();
  const res = await client.req('POST', '/v1/admin/auth/login', { email, password, code: totp.generate(secret) });
  if (res.statusCode !== 200) throw new Error(`admin login ${res.statusCode} ${res.body}`);
  return { client, admin, email, password, secret };
}

/** Load the KJV fixture verses and make KJV live (tests only; production uses `npm run bible:import`). */
export async function activateKjvFixture() {
  const v = await db().bibleVersion.findUniqueOrThrow({ where: { code: 'KJV' } });
  if (v.status === 'ACTIVE' && v.verseCount > 0) return v;
  await db().bibleVerse.deleteMany({ where: { versionId: v.id } });
  await db().bibleBook.deleteMany({ where: { versionId: v.id } });
  let n = 0;
  for (const b of fixture.books) {
    const def = BOOKS.find((x) => x.name === b.name)!;
    const book = await db().bibleBook.create({ data: { versionId: v.id, code: def.code, name: def.name, ordinal: BOOKS.indexOf(def), chapterCount: def.chapters } });
    for (const c of b.chapters) for (const vs of c.verses) {
      await db().bibleVerse.create({ data: { versionId: v.id, bookId: book.id, chapter: c.number, verse: vs.number, text: vs.text } });
      n++;
    }
  }
  return db().bibleVersion.update({ where: { id: v.id }, data: { status: 'ACTIVE', verseCount: n, importedAt: new Date() } });
}

export async function setPrice(planCode: string, interval: 'MONTHLY' | 'ANNUAL', amountMinor: number, currency = 'USD') {
  const plan = await db().plan.findUniqueOrThrow({ where: { code: planCode } });
  return db().planPrice.create({ data: { planId: plan.id, interval, amountMinor, currency, effectiveFrom: new Date(Date.now() - 1000), published: true } });
}

export const json = <T = Record<string, unknown>>(r: LightMyRequestResponse) => r.json() as T;
