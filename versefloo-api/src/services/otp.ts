/**
 * Email one-time codes: 6 digits, HMAC-hashed (never stored raw), 10-minute expiry, 5 attempts,
 * 60-second resend cooldown, per-email and per-IP rate limits.
 */
import type { OtpPurpose, Prisma } from '@prisma/client';
import { otpEmail } from '../integrations/email/templates.js';
import { hashIp, hmac, randomDigits, safeEqual } from '../lib/crypto.js';
import { db } from '../lib/db.js';
import { AppError, errors } from '../lib/errors.js';
import { hit, ipLimit } from '../lib/redis.js';
import { sendEmail } from './notify.js';

export const OTP_TTL_MS = 10 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_SECONDS = 60;
const PER_EMAIL_PER_HOUR = 6;
const PER_IP_PER_HOUR = 30;

export const hashOtp = (email: string, purpose: OtpPurpose, code: string) => hmac(`otp:${purpose}:${email.toLowerCase()}:${code}`);

export async function issueOtp(input: { email: string; purpose: OtpPurpose; ip?: string; userId?: string | null; payload?: Prisma.InputJsonValue }) {
  const email = input.email.toLowerCase();
  const latest = await db().emailOtp.findFirst({ where: { email, purpose: input.purpose, consumedAt: null }, orderBy: { createdAt: 'desc' } });
  if (latest && Date.now() - latest.lastSentAt.getTime() < OTP_RESEND_SECONDS * 1000) {
    const wait = Math.ceil((OTP_RESEND_SECONDS * 1000 - (Date.now() - latest.lastSentAt.getTime())) / 1000);
    throw errors.rateLimited(`Please wait ${wait} seconds before asking for another code.`, wait);
  }
  if ((await hit(`otp:email:${email}`, 3600)) > PER_EMAIL_PER_HOUR) throw errors.rateLimited('Too many codes requested for this email. Try again in an hour.');
  if (input.ip && (await hit(`otp:ip:${hashIp(input.ip)}`, 3600)) > ipLimit(PER_IP_PER_HOUR)) throw errors.rateLimited();

  const code = randomDigits(6);
  // one live code per email+purpose: older ones are invalidated
  await db().emailOtp.updateMany({ where: { email, purpose: input.purpose, consumedAt: null }, data: { consumedAt: new Date() } });
  const row = await db().emailOtp.create({
    data: {
      email,
      purpose: input.purpose,
      codeHash: hashOtp(email, input.purpose, code),
      maxAttempts: OTP_MAX_ATTEMPTS,
      expiresAt: new Date(Date.now() + OTP_TTL_MS),
      userId: input.userId ?? null,
      ipHash: hashIp(input.ip),
      ...(input.payload !== undefined ? { payload: input.payload } : {}),
    },
  });
  const sent = await sendEmail(email, otpEmail(code, input.purpose), `otp-${input.purpose.toLowerCase()}`);
  if (!sent) {
    await db().emailOtp.update({ where: { id: row.id }, data: { consumedAt: new Date() } });
    throw new AppError('provider_unavailable', 'We could not send the email. Please try again shortly.');
  }
  return { sentTo: maskEmail(email), resendInSeconds: OTP_RESEND_SECONDS };
}

/** Verify and consume. Returns the OTP row (with payload) on success. */
export async function verifyOtp(emailIn: string, purpose: OtpPurpose, code: string) {
  const email = emailIn.toLowerCase();
  const row = await db().emailOtp.findFirst({ where: { email, purpose, consumedAt: null }, orderBy: { createdAt: 'desc' } });
  if (!row || row.expiresAt < new Date()) throw errors.validation('That code has expired. Ask for a new one.', { code: 'Code expired' });
  if (row.attempts >= row.maxAttempts) throw errors.rateLimited('Too many wrong attempts. Ask for a new code.');
  const ok = safeEqual(row.codeHash, hashOtp(email, purpose, code));
  if (!ok) {
    const attempts = row.attempts + 1;
    await db().emailOtp.update({ where: { id: row.id }, data: { attempts, ...(attempts >= row.maxAttempts ? { consumedAt: new Date() } : {}) } });
    const left = row.maxAttempts - attempts;
    throw errors.validation(left > 0 ? `That code is not right. ${left} attempt${left === 1 ? '' : 's'} left.` : 'Too many wrong attempts. Ask for a new code.', { code: 'Wrong code' });
  }
  // consume atomically (guards against double use in a race)
  const consumed = await db().emailOtp.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } });
  if (consumed.count !== 1) throw errors.validation('That code was already used.', { code: 'Code used' });
  return row;
}

/** Resend: re-issue for the same purpose with the same payload (cooldown applies). */
export async function resendOtp(emailIn: string, purpose: OtpPurpose, ip?: string) {
  const email = emailIn.toLowerCase();
  const prev = await db().emailOtp.findFirst({ where: { email, purpose }, orderBy: { createdAt: 'desc' } });
  if (!prev) throw errors.notFound('Pending code request');
  return issueOtp({ email, purpose, ip, userId: prev.userId, ...(prev.payload !== null ? { payload: prev.payload as Prisma.InputJsonValue } : {}) });
}

export function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  if (!name || !domain) return email;
  return `${name.slice(0, 2)}${'•'.repeat(Math.max(1, name.length - 2))}@${domain}`;
}
