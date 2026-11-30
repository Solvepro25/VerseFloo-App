import { describe, expect, it } from 'vitest';
import { abuseSignals, canApprove, CREDITS_MAX, SongInput, stanzasFrom } from '../../src/domain/credits.js';
import { BtExport, KNOWN_RIGHTS, validateExport } from '../../src/domain/bible/import-validation.js';
import { canonical, entryHash, GENESIS } from '../../src/lib/audit.js';
import { cleanLine, cleanText, escapeHtml } from '../../src/lib/sanitize.js';
import { formatMoney, parseMajor, toMajorString } from '../../src/lib/money.js';
import { toCsv } from '../../src/lib/csv.js';
import { EnvSchema, productionProblems } from '../../src/config/env.js';
import { hashOtp, maskEmail, OTP_MAX_ATTEMPTS, OTP_RESEND_SECONDS, OTP_TTL_MS } from '../../src/services/otp.js';
import { decrypt, encrypt } from '../../src/lib/crypto.js';
import fixture from '../fixtures/kjv-sample.json' with { type: 'json' };

const base = { title: 'How Great the Morning', author: 'A. Writer', language: 'English', lyrics: 'Verse one line one\nline two\n\nChorus line\nline two', rightsConfirmed: true as const };

describe('credits validation', () => {
  it('accepts credits, preserves exact text, separate from author', () => {
    const r = SongInput.parse({ ...base, credits: 'Words: J. Smith © 2019 Example Music' });
    expect(r.credits).toBe('Words: J. Smith © 2019 Example Music');
    expect(r.author).toBe('A. Writer');
  });
  it('credits are optional and empty becomes null', () => {
    expect(SongInput.parse(base).credits).toBeNull();
    expect(SongInput.parse({ ...base, credits: '   ' }).credits).toBeNull();
  });
  it('strips control and bidi characters but keeps markup-looking text as plain text', () => {
    const r = SongInput.parse({ ...base, credits: '<b>Owner</b>‮\u0007' });
    expect(r.credits).toBe('<b>Owner</b>');
  });
  it('max length', () => {
    expect(() => SongInput.parse({ ...base, credits: 'x'.repeat(CREDITS_MAX + 1) })).toThrow();
  });
  it('rights declaration is mandatory and separate from credits', () => {
    expect(() => SongInput.parse({ ...base, rightsConfirmed: false, credits: 'Owner' })).toThrow();
  });
  it('a song with credits but no rights declaration cannot be approved', () => {
    const c = canApprove({ rightsAttested: false, title: 'X', stanzaCount: 2, openTakedowns: 0 });
    expect(c.ok).toBe(false);
    expect(c.problems[0]).toMatch(/Credits do not grant permission/);
    expect(canApprove({ rightsAttested: true, title: 'X', stanzaCount: 2, openTakedowns: 0 }).ok).toBe(true);
    expect(canApprove({ rightsAttested: true, title: 'X', stanzaCount: 2, openTakedowns: 1 }).ok).toBe(false);
  });
  it('stanzas and abuse signals', () => {
    expect(stanzasFrom(base.lyrics).map((s) => s.label)).toEqual(['Verse 1', 'Chorus']);
    expect(abuseSignals('visit https://spam.example')).toContain('Contains a link');
    expect(abuseSignals('<script>alert(1)</script>')).toContain('Contains HTML-like markup');
  });
});

describe('Bible import validation', () => {
  it('rights records exist for the six candidate translations', () => {
    expect(Object.keys(KNOWN_RIGHTS).sort()).toEqual(['ASV', 'DARBY', 'DRA', 'KJV', 'WEB', 'YLT']);
  });
  it('a partial export fails validation (chapter counts)', () => {
    const r = validateExport(BtExport.parse(fixture));
    expect(r.code).toBe('KJV');
    expect(r.ok).toBe(false);
    expect(r.issues.some((i) => /chapters, expected/.test(i.message))).toBe(true);
  });
  it('unknown translation codes are LICENCE_MISSING', () => {
    const r = validateExport({ info: { translation: 'Other', abbreviation: 'NIV', language: 'English', copyright: '', url: '', fetch_date: '' }, books: [] });
    expect(r.rights).toBe('LICENCE_MISSING');
    expect(r.ok).toBe(false);
  });
  it('detects duplicates, gaps and empty text', () => {
    const r = validateExport({
      info: { translation: 'King James Version', abbreviation: 'KJV', language: 'English', copyright: '', url: '', fetch_date: '' },
      books: [{ name: 'Jude', chapters: [{ number: 1, verses: [{ number: 1, text: 'a' }, { number: 1, text: 'b' }, { number: 3, text: '' }] }] }],
    });
    const msgs = r.issues.map((i) => i.message).join('\n');
    expect(msgs).toMatch(/duplicate verse/);
    expect(msgs).toMatch(/empty text/);
  });
});

describe('audit hash chain (pure)', () => {
  it('canonical JSON sorts keys', () => {
    expect(canonical({ b: 1, a: [2, { d: null, c: 'x' }] })).toBe('{"a":[2,{"c":"x","d":null}],"b":1}');
  });
  it('hash depends on previous hash and content', () => {
    const e = { at: new Date('2026-01-01T00:00:00Z'), actorType: 'ADMIN' as const, actorLabel: 'a@versefloo.com', action: 'pricing.updated', targetType: 'Plan', after: { amountMinor: 100 } };
    const h1 = entryHash(GENESIS, e);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(entryHash(GENESIS, e)).toBe(h1);
    expect(entryHash(h1, e)).not.toBe(h1);
    expect(entryHash(GENESIS, { ...e, after: { amountMinor: 101 } })).not.toBe(h1);
  });
});

describe('OTP policy', () => {
  it('constants match the spec', () => {
    expect(OTP_TTL_MS).toBe(10 * 60_000);
    expect(OTP_MAX_ATTEMPTS).toBe(5);
    expect(OTP_RESEND_SECONDS).toBe(60);
  });
  it('codes are hashed, scoped by purpose and email', () => {
    const h = hashOtp('a@b.co', 'LOGIN', '123456');
    expect(h).not.toContain('123456');
    expect(h).toBe(hashOtp('A@B.CO', 'LOGIN', '123456'));
    expect(h).not.toBe(hashOtp('a@b.co', 'SIGNUP', '123456'));
  });
  it('masks emails', () => {
    expect(maskEmail('pastor@church.org')).toBe('pa••••@church.org');
  });
});

describe('utilities', () => {
  it('sanitize', () => {
    expect(cleanLine('  a \n b\t​ c ')).toBe('a b c');
    expect(cleanText('l1  \r\n\r\n\r\n\r\nl2')).toBe('l1\n\nl2');
    expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  });
  it('money is integer minor units', () => {
    expect(parseMajor('29.99', 'USD')).toBe(2999);
    expect(parseMajor('30', 'USD')).toBe(3000);
    expect(() => parseMajor('29.999', 'USD')).toThrow();
    expect(() => parseMajor('abc', 'USD')).toThrow();
    expect(toMajorString(2999, 'USD')).toBe('29.99');
    expect(formatMoney(2999, 'USD')).toBe('$29.99');
  });
  it('CSV escapes and blocks formula injection', () => {
    expect(toCsv(['a', 'b'], [['=1+1', 'x,"y"']])).toBe('a,b\r\n\'=1+1,"x,""y"""\r\n');
  });
  it('AES-256-GCM round trip, tamper detected', () => {
    const c = encrypt('sk_live_secret');
    expect(c).not.toContain('secret');
    expect(decrypt(c)).toBe('sk_live_secret');
    const parts = c.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => decrypt(parts.join('.'))).toThrow();
  });
});

describe('production environment guard', () => {
  const good = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://u:p@db/x',
    REDIS_URL: 'redis://r:6379',
    APP_ENCRYPTION_KEY: 'f'.repeat(64),
    SESSION_SECRET: 's'.repeat(40),
    CORS_ALLOWED_ORIGINS: 'https://app.versefloo.com',
    PAYSTACK_MODE: 'live',
    PAYSTACK_SECRET_KEY: 'sk_live_abc123',
    EMAIL_PROVIDER: 'resend',
    RESEND_API_KEY: 're_live_123',
    STORAGE_PROVIDER: 'r2',
    R2_ACCESS_KEY_ID: 'id',
    R2_SECRET_ACCESS_KEY: 'secret',
    R2_BUCKET: 'versefloo',
    R2_ENDPOINT: 'https://acc.r2.cloudflarestorage.com',
    GEMINI_API_KEY: 'g',
    GEMINI_TRANSCRIBE_MODEL: 'model',
    DEEPGRAM_API_KEY: 'd',
    DEEPGRAM_MODEL_ID: 'nova-3',
    ANTHROPIC_API_KEY: 'a',
    ANTHROPIC_MODEL_ID: 'claude-sonnet-5-5',
    API_BIBLE_MODE: 'live',
    API_BIBLE_KEY: 'b',
  };
  it('accepts a complete live configuration', () => {
    expect(productionProblems(EnvSchema.parse(good))).toEqual([]);
  });
  it('refuses mock providers, memory Redis and placeholders', () => {
    const p = productionProblems(EnvSchema.parse({ ...good, PAYSTACK_MODE: 'mock', REDIS_URL: 'memory://', RESEND_API_KEY: 'changeme', STT_PRIMARY_PROVIDER: 'MOCK', PAYSTACK_SECRET_KEY: 'sk_test_x' }));
    expect(p.join('\n')).toMatch(/PAYSTACK_MODE/);
    expect(p.join('\n')).toMatch(/memory/);
    expect(p.join('\n')).toMatch(/RESEND_API_KEY/);
    expect(p.join('\n')).toMatch(/MOCK/);
    expect(p.join('\n')).toMatch(/test key/);
  });
  it('has no price variables', () => {
    expect(Object.keys(EnvSchema.shape).filter((k) => /PRICE/i.test(k))).toEqual([]);
  });
});
