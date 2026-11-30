'use client';

/**
 * Central error reporting. Sentry is loaded only when NEXT_PUBLIC_SENTRY_DSN is set. Events are
 * scrubbed: no request bodies, cookies, query strings, OTPs, tokens, keys, audio, transcripts, lyrics
 * or Bible text are sent. console.error stays the local log.
 */
import { useEffect } from 'react';

const SENSITIVE = /(password|passcode|otp|code|token|secret|key|authorization|cookie|transcript|audio|lyrics|stanza|text|content|email)/i;

function scrub(v: unknown, depth = 0): unknown {
  if (depth > 5 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1));
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, SENSITIVE.test(k) ? '[redacted]' : scrub(x, depth + 1)]));
}

type SentryLike = { captureException: (e: unknown) => void };
let sentry: SentryLike | null = null;

export async function initErrorReporting(app: 'landing' | 'app' | 'admin') {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn || sentry) return;
  const S = await import('@sentry/browser');
  S.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NODE_ENV,
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE || process.env.NEXT_PUBLIC_BUILD_ID || undefined,
    tracesSampleRate: 0.05,
    initialScope: { tags: { app } },
    beforeSend(event) {
      if (event.request) {
        delete event.request.cookies;
        delete event.request.data;
        delete event.request.query_string;
        if (event.request.url) event.request.url = event.request.url.split('?')[0];
      }
      if (event.extra) event.extra = scrub(event.extra) as Record<string, unknown>;
      return event;
    },
    beforeBreadcrumb(crumb) {
      if (crumb.category === 'console' || crumb.category === 'ui.input') return null;
      if (crumb.data) crumb.data = scrub(crumb.data) as Record<string, unknown>;
      if (crumb.data && typeof crumb.data.url === 'string') crumb.data.url = crumb.data.url.split('?')[0];
      return crumb;
    },
  });
  sentry = S;
}

export function reportError(e: unknown) {
  sentry?.captureException(e);
}

/** Mount once in the root layout. */
export function ErrorReporting({ app }: { app: 'landing' | 'app' | 'admin' }) {
  useEffect(() => {
    void initErrorReporting(app);
  }, [app]);
  return null;
}
