import type { z } from 'zod';
import { ApiError } from './common';

/** Thrown by mock adapters (dev/test only) for actions that need the real backend. */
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
    readonly details?: Record<string, unknown>,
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
  /** Extra headers (e.g. X-Device-Id). */
  headers?: Record<string, string>;
};

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]!) : null;
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
let refreshing: Promise<boolean> | null = null;

/** Rotate the customer session once (refresh cookie, httpOnly). Concurrent 401s share one refresh. */
async function refreshSession(baseUrl: string): Promise<boolean> {
  refreshing ??= fetch(`${baseUrl}/v1/auth/refresh`, { method: 'POST', credentials: 'include', cache: 'no-store' })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      setTimeout(() => (refreshing = null), 0);
    });
  return refreshing;
}

/**
 * Typed fetch against the VerseFloo API. Cookies are sent (`credentials: 'include'`); no token is
 * stored in JS. Mutations carry the CSRF double-submit header. A customer 401 triggers one session
 * refresh and a retry. Every response is validated with its Zod schema.
 */
export async function apiRequest<T extends z.ZodTypeAny>(baseUrl: string, path: string, schema: T, opts: RequestOptions = {}): Promise<z.infer<T>> {
  if (!baseUrl) throw new NotConnectedError(opts.action ?? path);
  const method = opts.method ?? (opts.body === undefined ? 'GET' : 'POST');
  const isAdmin = path.startsWith('/v1/admin');
  const send = () => {
    const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (MUTATING.has(method)) {
      const csrf = readCookie(isAdmin ? 'vf_admin_csrf' : 'vf_csrf');
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }
    return fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      credentials: 'include',
      signal: opts.signal,
      cache: 'no-store',
    });
  };
  let res = await send();
  if (res.status === 401 && !isAdmin && !path.startsWith('/v1/auth/') && (await refreshSession(baseUrl))) res = await send();
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const parsed = ApiError.safeParse(json);
    if (parsed.success) {
      const e = parsed.data.error;
      const fields = e.fields ?? (e.details?.fields as Record<string, string> | undefined);
      throw new ApiRequestError(res.status, e.code, e.message, fields, e.details);
    }
    throw new ApiRequestError(res.status, 'http_error', `Request failed (${res.status})`);
  }
  return schema.parse(json);
}

/** Human-readable message for any error thrown by a service call. */
export function errorMessage(e: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (isNotConnected(e)) return 'Not connected to backend.';
  if (e instanceof ApiRequestError) return e.message;
  if (e instanceof Error && e.name === 'AbortError') return 'Request cancelled.';
  if (e instanceof TypeError) return 'Cannot reach VerseFloo. Check your connection and try again.';
  return fallback;
}
