/**
 * Session cookies: httpOnly, Secure (outside development), SameSite=Lax, scoped to COOKIE_DOMAIN
 * (".versefloo.com" in production) so app.versefloo.com and admin.versefloo.com receive them.
 * CSRF uses a double-submit token: a readable cookie whose value must be echoed in X-CSRF-Token.
 */
import type { FastifyReply } from 'fastify';
import { env } from '../config/env.js';

export const COOKIES = {
  session: () => env().SESSION_COOKIE_NAME,
  refresh: () => 'vf_refresh',
  csrf: () => 'vf_csrf',
  admin: () => env().ADMIN_SESSION_COOKIE_NAME,
  adminCsrf: () => 'vf_admin_csrf',
};

function base(maxAgeSeconds: number) {
  const e = env();
  return {
    path: '/',
    sameSite: 'lax' as const,
    secure: e.NODE_ENV !== 'development' && e.NODE_ENV !== 'test',
    maxAge: maxAgeSeconds,
    ...(e.COOKIE_DOMAIN ? { domain: e.COOKIE_DOMAIN } : {}),
  };
}

export const USER_SESSION_DAYS = 30;
export const ADMIN_SESSION_HOURS = 8;

export function setUserCookies(reply: FastifyReply, t: { access: string; refresh: string; csrf: string }) {
  const age = USER_SESSION_DAYS * 86400;
  reply.setCookie(COOKIES.session(), t.access, { ...base(age), httpOnly: true });
  reply.setCookie(COOKIES.refresh(), t.refresh, { ...base(age), httpOnly: true, path: '/v1/auth' });
  reply.setCookie(COOKIES.csrf(), t.csrf, { ...base(age), httpOnly: false });
}

export function clearUserCookies(reply: FastifyReply) {
  for (const [name, path] of [
    [COOKIES.session(), '/'],
    [COOKIES.refresh(), '/v1/auth'],
    [COOKIES.csrf(), '/'],
  ] as const) {
    reply.clearCookie(name, { ...base(0), path });
  }
}

export function setAdminCookies(reply: FastifyReply, t: { token: string; csrf: string }) {
  const age = ADMIN_SESSION_HOURS * 3600;
  reply.setCookie(COOKIES.admin(), t.token, { ...base(age), httpOnly: true, sameSite: 'strict' });
  reply.setCookie(COOKIES.adminCsrf(), t.csrf, { ...base(age), httpOnly: false, sameSite: 'strict' });
}

export function clearAdminCookies(reply: FastifyReply) {
  reply.clearCookie(COOKIES.admin(), { ...base(0), sameSite: 'strict' });
  reply.clearCookie(COOKIES.adminCsrf(), { ...base(0), sameSite: 'strict' });
}
