/**
 * Error envelope: every non-2xx response is { error: { code, message, details? } }.
 * `details.fields` carries per-field messages for forms.
 */
export type ErrorCode =
  | 'validation'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'payment_required'
  | 'price_unavailable'
  | 'device_switch_required'
  | 'terms_update_required'
  | 'csrf'
  | 'locked'
  | 'provider_unavailable'
  | 'not_configured'
  | 'internal';

const STATUS: Record<ErrorCode, number> = {
  validation: 422,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  payment_required: 402,
  price_unavailable: 409,
  device_switch_required: 409,
  terms_update_required: 409,
  csrf: 403,
  locked: 423,
  provider_unavailable: 503,
  not_configured: 503,
  internal: 500,
};

export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = STATUS[code];
  }
}

export const errors = {
  validation: (message: string, fields?: Record<string, string>) => new AppError('validation', message, fields ? { fields } : undefined),
  unauthenticated: (message = 'Please sign in.') => new AppError('unauthenticated', message),
  forbidden: (message = 'You do not have permission to do this.') => new AppError('forbidden', message),
  notFound: (what = 'Item') => new AppError('not_found', `${what} not found.`),
  conflict: (message: string, details?: Record<string, unknown>) => new AppError('conflict', message, details),
  rateLimited: (message = 'Too many attempts. Please wait and try again.', retryAfterSeconds?: number) =>
    new AppError('rate_limited', message, retryAfterSeconds ? { retryAfterSeconds } : undefined),
};

export function envelope(code: string, message: string, details?: Record<string, unknown>) {
  return { error: { code, message, ...(details ? { details } : {}) } };
}
