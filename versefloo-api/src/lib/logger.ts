/**
 * Pino is the primary logger. Redaction covers OTPs, passwords, tokens, keys, auth headers,
 * payment secrets, transcripts, audio and private song/Bible content.
 */
import type { LoggerOptions } from 'pino';
import { env } from '../config/env.js';

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-csrf-token"]',
  'req.headers["x-paystack-signature"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.code',
  '*.otp',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.resumeToken',
  '*.rotationKey',
  '*.deviceCode',
  '*.userCode',
  '*.secret',
  '*.apiKey',
  '*.key',
  '*.authorization',
  '*.authorizationCode',
  '*.transcript',
  '*.text',
  '*.audio',
  '*.lyrics',
  '*.stanzas',
  '*.recoveryCode',
  '*.recoveryCodes',
  '*.totpSecret',
];

export function loggerOptions(): LoggerOptions {
  return {
    level: env().NODE_ENV === 'test' ? 'silent' : env().LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    base: { service: 'versefloo-api' },
    serializers: {
      // never log query strings: audience tokens and resume tokens travel there
      req: (req: { method?: string; url?: string; id?: string }) => ({ method: req.method, url: req.url?.split('?')[0], id: req.id }),
    },
  };
}
