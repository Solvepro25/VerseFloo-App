/**
 * Staff authentication: email + password (Argon2id) + 6-digit TOTP. TOTP enrolment (QR) is required
 * on first sign-in. Recovery codes are single-use. Lockout after repeated failures. Staff sessions are
 * completely separate from church sessions (own cookie, own table).
 */
import type { FastifyInstance } from 'fastify';
import type { AdminUser } from '@prisma/client';
import { z } from 'zod';
import { audit } from '../../lib/audit.js';
import { decrypt, encrypt, hashIp, hmac, randomCode, safeEqual, sha256 } from '../../lib/crypto.js';
import { db } from '../../lib/db.js';
import { AppError, errors } from '../../lib/errors.js';
import { hit, ipLimit } from '../../lib/redis.js';
import { cleanLine } from '../../lib/sanitize.js';
import { hashPassword, passwordProblems, totp, verifyPassword } from '../../lib/password.js';
import { clearAdminCookies, setAdminCookies } from '../../http/cookies.js';
import { route } from '../../http/route.js';
import { Email } from '../../http/schemas.js';
import { createAdminSession } from '../../http/sessions.js';
import { initials } from '../../services/accounts.js';

export const Staff = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  initials: z.string(),
  role: z.enum(['super', 'support']),
  twoFactor: z.enum(['enabled', 'pending']),
  lastActive: z.string(),
  status: z.enum(['active', 'disabled', 'invited']),
});
export const AdminSessionView = z.object({ staff: Staff, needsTotpSetup: z.boolean() });

export function staffView(a: AdminUser) {
  return {
    id: a.id,
    name: a.name,
    email: a.email,
    initials: initials(a.name),
    role: a.role === 'SUPER' ? ('super' as const) : ('support' as const),
    twoFactor: a.totpSecretEnc ? ('enabled' as const) : ('pending' as const),
    lastActive: (a.lastActiveAt ?? a.createdAt).toISOString(),
    status: a.status === 'ACTIVE' ? ('active' as const) : ('disabled' as const),
  };
}

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const recoveryHash = (adminId: string, code: string) => hmac(`recovery:${adminId}:${code.toUpperCase().replace(/[^A-Z0-9]/g, '')}`);

async function failLogin(a: AdminUser | null, email: string, ip: string, reason: string) {
  if (a) {
    const fails = a.failedLogins + 1;
    await db().adminUser.update({ where: { id: a.id }, data: { failedLogins: fails, ...(fails >= MAX_FAILS ? { lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000), failedLogins: 0 } : {}) } });
    await audit({ actorType: 'ADMIN', actorId: a.id, actorLabel: a.email, action: 'admin.login_failed', targetType: 'AdminUser', targetId: a.id, after: { reason }, ipHash: hashIp(ip) });
  }
  void email;
  throw errors.unauthenticated('Email, password or code is not right.');
}

export function adminAuthRoutes(app: FastifyInstance) {
  route(
    app,
    {
      method: 'POST',
      url: '/v1/admin/auth/login',
      auth: 'public',
      tags: ['admin-auth'],
      summary: 'Email + password + authenticator code (code ignored until enrolment)',
      body: z.object({ email: Email, password: z.string().min(1).max(200), code: z.string().transform((s) => s.replace(/\s+/g, '')).pipe(z.string().regex(/^\d{6}$/, 'Enter the 6-digit code')).optional() }),
      response: AdminSessionView,
      rateLimit: { max: 10, timeWindow: '1 minute' },
    },
    async ({ body, req, reply }) => {
      if ((await hit(`admin-login:ip:${hashIp(req.ip)}`, 900)) > ipLimit(30)) throw errors.rateLimited();
      if ((await hit(`admin-login:email:${body.email}`, 900)) > 15) throw errors.rateLimited();
      const a = await db().adminUser.findUnique({ where: { email: body.email } });
      if (a?.lockedUntil && a.lockedUntil > new Date()) throw new AppError('locked', 'Too many failed attempts. Try again in 15 minutes.');
      if (!a || a.status !== 'ACTIVE' || !(await verifyPassword(a.passwordHash, body.password))) return failLogin(a, body.email, req.ip, 'password');
      let verified = false;
      if (a.totpSecretEnc) {
        if (!body.code || !totp.check(body.code, decrypt(a.totpSecretEnc))) return failLogin(a, body.email, req.ip, 'totp');
        verified = true;
      }
      await db().adminUser.update({ where: { id: a.id }, data: { failedLogins: 0, lockedUntil: null, lastActiveAt: new Date() } });
      const { tokens } = await createAdminSession(req, a.id, verified);
      setAdminCookies(reply, tokens);
      await audit({ actorType: 'ADMIN', actorId: a.id, actorLabel: a.email, action: 'admin.login', targetType: 'AdminUser', targetId: a.id, after: { totp: verified }, ipHash: hashIp(req.ip) });
      return { staff: staffView(a), needsTotpSetup: !a.totpSecretEnc };
    },
  );

  route(
    app,
    {
      method: 'POST',
      url: '/v1/admin/auth/recovery',
      auth: 'public',
      tags: ['admin-auth'],
      summary: 'Sign in with a single-use recovery code (password still required)',
      body: z.object({ email: Email, password: z.string().min(1).max(200).optional(), recoveryCode: z.string().trim().regex(/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/i, 'Recovery codes look like A7K2-9QX4') }),
      response: AdminSessionView,
      rateLimit: { max: 5, timeWindow: '1 minute' },
    },
    async ({ body, req, reply }) => {
      if ((await hit(`admin-recovery:${body.email}`, 3600)) > 5) throw errors.rateLimited();
      const a = await db().adminUser.findUnique({ where: { email: body.email }, include: { recoveryCodes: { where: { usedAt: null } } } });
      if (!a || a.status !== 'ACTIVE') return failLogin(null, body.email, req.ip, 'recovery');
      if (a.lockedUntil && a.lockedUntil > new Date()) throw new AppError('locked', 'Too many failed attempts. Try again in 15 minutes.');
      if (body.password !== undefined && !(await verifyPassword(a.passwordHash, body.password))) return failLogin(a, body.email, req.ip, 'password');
      const h = recoveryHash(a.id, body.recoveryCode);
      const match = a.recoveryCodes.find((c) => safeEqual(c.codeHash, h));
      if (!match) return failLogin(a, body.email, req.ip, 'recovery-code');
      const used = await db().adminRecoveryCode.updateMany({ where: { id: match.id, usedAt: null }, data: { usedAt: new Date() } });
      if (used.count !== 1) return failLogin(a, body.email, req.ip, 'recovery-code-reused');
      const { tokens } = await createAdminSession(req, a.id, true);
      setAdminCookies(reply, tokens);
      await audit({ actorType: 'ADMIN', actorId: a.id, actorLabel: a.email, action: 'admin.login_recovery_code', targetType: 'AdminUser', targetId: a.id, ipHash: hashIp(req.ip) });
      return { staff: staffView(a), needsTotpSetup: !a.totpSecretEnc };
    },
  );

  route(
    app,
    { method: 'POST', url: '/v1/admin/auth/totp', auth: 'admin-pending', tags: ['admin-auth'], summary: 'Start authenticator enrolment (QR URI + recovery codes)', response: z.object({ otpauthUrl: z.string(), recoveryCodes: z.array(z.string()) }) },
    async ({ admin }) => {
      const a = await db().adminUser.findUniqueOrThrow({ where: { id: admin.id } });
      if (a.totpSecretEnc && admin.totpVerified === false) throw errors.forbidden('Enter your authenticator code to sign in.');
      const secret = totp.newSecret();
      const codes = Array.from({ length: 8 }, () => `${randomCode(4)}-${randomCode(4)}`);
      await db().$transaction([
        db().adminUser.update({ where: { id: a.id }, data: { totpPendingEnc: encrypt(secret) } }),
        db().adminRecoveryCode.deleteMany({ where: { adminId: a.id } }),
        db().adminRecoveryCode.createMany({ data: codes.map((c) => ({ adminId: a.id, codeHash: recoveryHash(a.id, c) })) }),
      ]);
      return { otpauthUrl: totp.uri(a.email, secret), recoveryCodes: codes };
    },
  );

  route(app, { method: 'POST', url: '/v1/admin/auth/totp/confirm', auth: 'admin-pending', tags: ['admin-auth'], summary: 'Confirm enrolment with the first code', body: z.object({ code: z.string().transform((s) => s.replace(/\s+/g, '')).pipe(z.string().regex(/^\d{6}$/)) }) }, async ({ admin, body, req }) => {
    const a = await db().adminUser.findUniqueOrThrow({ where: { id: admin.id } });
    if (!a.totpPendingEnc) throw errors.conflict('Start authenticator setup first.');
    const secret = decrypt(a.totpPendingEnc);
    if (!totp.check(body.code, secret)) throw errors.validation('That code is not right. Check the time on your phone and try again.', { code: 'Wrong code' });
    await db().adminUser.update({ where: { id: a.id }, data: { totpSecretEnc: encrypt(secret), totpPendingEnc: null } });
    await db().adminSession.update({ where: { id: admin.sessionId }, data: { totpVerified: true } });
    await audit({ actorType: 'ADMIN', actorId: a.id, actorLabel: a.email, action: 'admin.totp_enrolled', targetType: 'AdminUser', targetId: a.id, ipHash: hashIp(req.ip) });
  });

  route(app, { method: 'GET', url: '/v1/admin/auth/me', auth: 'admin-pending', tags: ['admin-auth'], summary: 'Current staff session', response: AdminSessionView }, async ({ admin }) => {
    const a = await db().adminUser.findUniqueOrThrow({ where: { id: admin.id } });
    return { staff: staffView(a), needsTotpSetup: !a.totpSecretEnc || !admin.totpVerified };
  });

  route(app, { method: 'DELETE', url: '/v1/admin/auth/session', auth: 'admin-pending', tags: ['admin-auth'], summary: 'Sign out' }, async ({ admin, reply }) => {
    await db().adminSession.update({ where: { id: admin.sessionId }, data: { revokedAt: new Date() } });
    clearAdminCookies(reply);
  });

  route(
    app,
    { method: 'GET', url: '/v1/admin/auth/sessions', auth: { admin: 'any' }, tags: ['admin-auth'], summary: 'My active sessions', response: z.array(z.object({ id: z.string(), createdAt: z.string(), lastUsedAt: z.string(), userAgent: z.string().nullable(), current: z.boolean() })) },
    async ({ admin }) => {
      const list = await db().adminSession.findMany({ where: { adminId: admin.id, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
      return list.map((s) => ({ id: s.id, createdAt: s.createdAt.toISOString(), lastUsedAt: s.lastUsedAt.toISOString(), userAgent: s.userAgent, current: s.id === admin.sessionId }));
    },
  );

  route(app, { method: 'DELETE', url: '/v1/admin/auth/sessions/:id', auth: { admin: 'any' }, tags: ['admin-auth'], summary: 'Revoke one of my sessions', params: z.object({ id: z.string() }) }, async ({ admin, params }) => {
    await db().adminSession.updateMany({ where: { id: params.id, adminId: admin.id }, data: { revokedAt: new Date() } });
    await audit({ actorType: 'ADMIN', actorId: admin.id, actorLabel: admin.email, action: 'admin.session_revoked', targetType: 'AdminSession', targetId: params.id });
  });

  route(
    app,
    {
      method: 'POST',
      url: '/v1/admin/auth/accept-invite',
      auth: 'public',
      tags: ['admin-auth'],
      summary: 'Accept an invitation: set name and password, then enrol an authenticator',
      body: z.object({ token: z.string().min(20).max(100), name: z.string().transform(cleanLine).pipe(z.string().min(2).max(80)), password: z.string().min(1).max(128) }),
      response: AdminSessionView,
      rateLimit: { max: 5, timeWindow: '1 minute' },
    },
    async ({ body, req, reply }) => {
      const problems = passwordProblems(body.password);
      if (problems.length) throw errors.validation(problems[0]!, { password: problems[0]! });
      const inv = await db().adminInvite.findUnique({ where: { tokenHash: sha256(body.token) } });
      if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) throw errors.validation('This invitation is not valid any more. Ask for a new one.');
      if (await db().adminUser.findUnique({ where: { email: inv.email } })) throw errors.conflict('An admin with this email already exists.');
      const a = await db().adminUser.create({ data: { email: inv.email, name: body.name, role: inv.role, passwordHash: await hashPassword(body.password) } });
      await db().adminInvite.update({ where: { id: inv.id }, data: { acceptedAt: new Date() } });
      const { tokens } = await createAdminSession(req, a.id, false);
      setAdminCookies(reply, tokens);
      await audit({ actorType: 'ADMIN', actorId: a.id, actorLabel: a.email, action: 'admin.invite_accepted', targetType: 'AdminUser', targetId: a.id, after: { role: a.role } });
      return { staff: staffView(a), needsTotpSetup: true };
    },
  );
}
