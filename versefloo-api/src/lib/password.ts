/** Argon2id password hashing (OWASP parameters) and TOTP (RFC 6238, 6 digits, 30 s). */
import { hash, verify } from '@node-rs/argon2';
import { authenticator } from 'otplib';
import { branding } from '../config/branding.js';

// Algorithm.Argon2id is a const enum (value 2); using the literal keeps tsx/esbuild builds working.
const ARGON2ID = 2;
const OPTIONS = { algorithm: ARGON2ID, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export async function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS as never);
}

export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  try {
    return await verify(stored, password);
  } catch {
    return false;
  }
}

export function passwordProblems(pw: string): string[] {
  const p: string[] = [];
  if (pw.length < 12) p.push('Use at least 12 characters.');
  if (pw.length > 128) p.push('Use at most 128 characters.');
  if (/^(.)\1+$/.test(pw)) p.push('Do not repeat one character.');
  return p;
}

authenticator.options = { window: 1, digits: 6, step: 30 };

export const totp = {
  newSecret: () => authenticator.generateSecret(20),
  uri: (email: string, secret: string) => authenticator.keyuri(email, branding.totpIssuer, secret),
  check: (code: string, secret: string) => authenticator.check(code.replace(/\s+/g, ''), secret),
  /** For tests. */
  generate: (secret: string) => authenticator.generate(secret),
};
