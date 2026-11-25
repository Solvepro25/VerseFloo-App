import type { z } from 'zod';
import { ApiError } from './common';

/** Thrown by mock adapters (and by the HTTP client when no API URL is set) for actions that need the real backend. */
export class NotConnectedError extends Error {
  readonly code = 'not_connected' as const;
  constructor(action: string) {
    super(`${action}: not connected to backend`);
    this.name = 'NotConnectedError';
  }
}

/** Non-2xx response, carrying the backend's error envelope when it sent one. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

export function isNotConnected(e: unknown): e is NotConnectedError {
  return e instanceof NotConnectedError || (typeof e === 'object' && e !== null && (e as { code?: string }).code === 'not_connected');
}

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Human name of the action, used in NotConnectedError messages. */
  action?: string;
};

/**
 * Typed fetch against the VerseFloo API. Cookies are sent (`credentials: 'include'`) so the
 * backend can authenticate with httpOnly session cookies; no token is ever stored in JS.
 */
export async function apiRequest<T extends z.ZodTypeAny>(
  baseUrl: string,
  path: string,
  schema: T,
  opts: RequestOptions = {},
): Promise<z.infer<T>> {
  if (!baseUrl) throw new NotConnectedError(opts.action ?? path);
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers: opts.body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    credentials: 'include',
    signal: opts.signal,
    cache: 'no-store',
  });
  const text = await res.text();
  const json: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const parsed = ApiError.safeParse(json);
    if (parsed.success) throw new ApiRequestError(res.status, parsed.data.error.code, parsed.data.error.message, parsed.data.error.fields);
    throw new ApiRequestError(res.status, 'http_error', `Request failed (${res.status})`);
  }
  return schema.parse(json);
}

/** Human-readable message for any error thrown by a service call. */
export function errorMessage(e: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (isNotConnected(e)) return 'Not connected to backend.';
  if (e instanceof ApiRequestError) return e.message;
  if (e instanceof Error && e.name === 'AbortError') return 'Request cancelled.';
  return fallback;
}
