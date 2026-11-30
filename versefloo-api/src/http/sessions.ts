/** Server-side sessions for customers and staff. Tokens are random; only their SHA-256 is stored. */
import type { FastifyRequest } from 'fastify';
import { hashIp, randomToken, sha256 } from '../lib/crypto.js';
import { db } from '../lib/db.js';
import { ADMIN_SESSION_HOURS, COOKIES, USER_SESSION_DAYS } from './cookies.js';
import type { AdminCtx, UserCtx } from './context.js';

/** Access tokens are valid for 12 h; the refresh token (30 days) rotates both. */
const ACCESS_HOURS = 12;
const ADMIN_IDLE_MINUTES = 60;

export async function createUserSession(req: FastifyRequest, userId: string, deviceId: string | null, pendingDevice: boolean) {
  const access = randomToken();
  const refresh = randomToken();
  const csrf = randomToken(18);
  const now = Date.now();
  const session = await db().session.create({
    data: {
      userId,
      deviceId,
      pendingDevice,
      tokenHash: sha256(access),
      refreshTokenHash: sha256(refresh),
      expiresAt: new Date(now + ACCESS_HOURS * 3600_000),
      refreshExpiresAt: new Date(now + USER_SESSION_DAYS * 86400_000),
      ipHash: hashIp(req.ip),
      userAgent: req.headers['user-agent']?.slice(0, 200) ?? null,
    },
  });
  return { session, tokens: { access, refresh, csrf } };
}

/** Rotate: revoke the old session row and issue new tokens. Reuse of an old refresh token revokes all sessions (theft signal). */
export async function rotateUserSession(req: FastifyRequest, refreshToken: string) {
  const hash = sha256(refreshToken);
  const s = await db().session.findUnique({ where: { refreshTokenHash: hash }, include: { user: true } });
  if (!s) return null;
  if (s.revokedAt) {
    if (s.revokedReason === 'rotated') {
      await db().session.updateMany({ where: { userId: s.userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'refresh-reuse' } });
    }
    return null;
  }
  if (s.refreshExpiresAt < new Date() || s.user.status !== 'ACTIVE') return null;
  await db().session.update({ where: { id: s.id }, data: { revokedAt: new Date(), revokedReason: 'rotated' } });
  return createUserSession(req, s.userId, s.deviceId, s.pendingDevice);
}

export async function resolveUser(req: FastifyRequest): Promise<UserCtx | null> {
  const token = req.cookies[COOKIES.session()];
  if (!token) return null;
  const s = await db().session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: { select: { email: true, status: true } } } });
  if (!s || s.revokedAt || s.expiresAt < new Date() || s.user.status !== 'ACTIVE') return null;
  // touch at most once a minute
  if (Date.now() - s.lastUsedAt.getTime() > 60_000) {
    await db().session.update({ where: { id: s.id }, data: { lastUsedAt: new Date() } });
    await db().user.update({ where: { id: s.userId }, data: { lastActiveAt: new Date() } });
  }
  return { id: s.userId, email: s.user.email, sessionId: s.id, deviceId: s.deviceId, pendingDevice: s.pendingDevice };
}

export async function revokeUserSessions(userId: string, reason: string, exceptSessionId?: string) {
  await db().session.updateMany({
    where: { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

export async function createAdminSession(req: FastifyRequest, adminId: string, totpVerified: boolean) {
  const token = randomToken();
  const csrf = randomToken(18);
  const session = await db().adminSession.create({
    data: {
      adminId,
      tokenHash: sha256(token),
      totpVerified,
      expiresAt: new Date(Date.now() + ADMIN_SESSION_HOURS * 3600_000),
      ipHash: hashIp(req.ip),
      userAgent: req.headers['user-agent']?.slice(0, 200) ?? null,
    },
  });
  return { session, tokens: { token, csrf } };
}

export async function resolveAdmin(req: FastifyRequest): Promise<AdminCtx | null> {
  const token = req.cookies[COOKIES.admin()];
  if (!token) return null;
  const s = await db().adminSession.findUnique({ where: { tokenHash: sha256(token) }, include: { admin: true } });
  if (!s || s.revokedAt || s.expiresAt < new Date() || s.admin.status !== 'ACTIVE') return null;
  if (Date.now() - s.lastUsedAt.getTime() > ADMIN_IDLE_MINUTES * 60_000) {
    await db().adminSession.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
    return null;
  }
  if (Date.now() - s.lastUsedAt.getTime() > 60_000) {
    await db().adminSession.update({ where: { id: s.id }, data: { lastUsedAt: new Date() } });
    await db().adminUser.update({ where: { id: s.adminId }, data: { lastActiveAt: new Date() } });
  }
  return { id: s.adminId, email: s.admin.email, name: s.admin.name, role: s.admin.role, sessionId: s.id, totpVerified: s.totpVerified };
}
