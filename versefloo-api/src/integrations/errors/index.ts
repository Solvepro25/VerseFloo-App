/**
 * Central error reporting. Sentry when SENTRY_DSN is set, otherwise a no-op. Pino stays the primary
 * logger. Events are scrubbed: no request bodies, cookies, auth headers, OTPs, tokens, keys,
 * transcripts, audio or private song/Bible content ever reach Sentry.
 */
import * as Sentry from '@sentry/node';
import { env } from '../../config/env.js';

let enabled = false;

const SENSITIVE = /(password|passcode|otp|code|token|secret|key|authorization|cookie|transcript|audio|lyrics|stanza|text|content)/i;

function scrub(obj: unknown, depth = 0): unknown {
  if (depth > 6 || obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map((v) => scrub(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) out[k] = SENSITIVE.test(k) ? '[redacted]' : scrub(v, depth + 1);
  return out;
}

export function initErrorReporting(component: 'api' | 'worker'): void {
  const e = env();
  if (!e.SENTRY_DSN) return;
  Sentry.init({
    dsn: e.SENTRY_DSN,
    environment: e.SENTRY_ENVIRONMENT || e.NODE_ENV,
    release: e.SENTRY_RELEASE || undefined,
    tracesSampleRate: e.SENTRY_TRACES_SAMPLE_RATE,
    initialScope: { tags: { component } },
    beforeSend(event) {
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        delete event.request.query_string;
        if (event.request.headers) event.request.headers = scrub(event.request.headers) as Record<string, string>;
      }
      if (event.extra) event.extra = scrub(event.extra) as Record<string, unknown>;
      if (event.contexts) event.contexts = scrub(event.contexts) as typeof event.contexts;
      return event;
    },
    beforeBreadcrumb(crumb) {
      if (crumb.data) crumb.data = scrub(crumb.data) as Record<string, unknown>;
      return crumb;
    },
  });
  enabled = true;
}

export function reportError(err: unknown, context: Record<string, string | number | boolean | null> = {}): void {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    for (const [k, v] of Object.entries(scrub(context) as Record<string, string>)) scope.setTag(k, String(v));
    Sentry.captureException(err);
  });
}

export async function flushErrors(): Promise<void> {
  if (enabled) await Sentry.flush(2000);
}

export const errorReportingEnabled = () => enabled;
