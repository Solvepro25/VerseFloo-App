/**
 * OBS sign-in: device authorization grant, then rotating tokens (docs/OBS_ARCHITECTURE.md).
 * Codes and tokens are random and stored only as hashes. Nothing here may log a code or token.
 */
import { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { env } from '../../config/env.js';
import { DEVICE_CODE_TTL_SECONDS, formatUserCode, normaliseUserCode, pollDecision, POLL_INTERVAL_SECONDS, USER_CODE_ALPHABET, USER_CODE_LENGTH } from '../../domain/obs-auth.js';
import type { ObsCtx, UserCtx } from '../../http/context.js';
import { auditTx } from '../../lib/audit.js';
import { hmac, randomCode, randomToken, safeEqual, sha256 } from '../../lib/crypto.js';
import { db, type Tx } from '../../lib/db.js';
import { AppError, errors } from '../../lib/errors.js';
import { hit } from '../../lib/redis.js';
import { recordObsEvent, revokeConnections } from './connections.js';
import { assertConnectionSlot, lockConnectionSlot, type ClientInfo } from './devices.js';
import { assertPluginAllowed } from './releases.js';

const hashUserCode = (code: string) => hmac(`obs-user-code:${code}`);
const invalidGrant = () => new AppError('invalid_grant', 'This sign-in is no longer valid. Connect OBS again.');

/* ───────────── device authorization ───────────── */

export async function startAuthorization(info: z.infer<typeof ClientInfo>) {
  await assertPluginAllowed(info.pluginVersion, info);
  const verificationUri = `${env().PUBLIC_CUSTOMER_APP_URL}/integrations/obs/authorize`;
  for (let attempt = 0; ; attempt++) {
    const deviceCode = randomToken();
    const userCode = randomCode(USER_CODE_LENGTH, USER_CODE_ALPHABET);
    try {
      await db().obsDeviceAuthorization.create({
        data: {
          ...info,
          osVersion: info.osVersion ?? null,
          deviceCodeHash: sha256(deviceCode),
          userCodeHash: hashUserCode(userCode),
          intervalSeconds: POLL_INTERVAL_SECONDS,
          expiresAt: new Date(Date.now() + DEVICE_CODE_TTL_SECONDS * 1000),
        },
      });
      const shown = formatUserCode(userCode);
      return { deviceCode, userCode: shown, verificationUri, verificationUriComplete: `${verificationUri}?code=${shown}`, expiresIn: DEVICE_CODE_TTL_SECONDS, interval: POLL_INTERVAL_SECONDS };
    } catch (e) {
      const collision = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
      if (!collision || attempt >= 3) throw e; // a user code collision is rare: try another code
    }
  }
}

async function findByUserCode(user: UserCtx, input: string) {
  // user codes are short, so guessing is limited per account as well as per IP
  if ((await hit(`vf:obs:code:${user.id}`, 600)) > 30) throw errors.rateLimited('Too many codes tried. Wait a few minutes and try again.', 600);
  const code = normaliseUserCode(input);
  const row = code ? await db().obsDeviceAuthorization.findUnique({ where: { userCodeHash: hashUserCode(code) } }) : null;
  if (!row || (row.userId && row.userId !== user.id)) throw errors.notFound('Code');
  return row;
}

export async function authorizationStatus(user: UserCtx, userCode: string) {
  const a = await findByUserCode(user, userCode);
  const expired = a.expiresAt <= new Date() && a.status !== 'CONSUMED';
  return {
    status: expired ? ('expired' as const) : a.status === 'PENDING' ? ('pending' as const) : a.status === 'DENIED' ? ('denied' as const) : ('approved' as const),
    clientName: a.clientName,
    os: a.os,
    osVersion: a.osVersion,
    arch: a.arch,
    obsVersion: a.obsVersion,
    pluginVersion: a.pluginVersion,
    requestedAt: a.createdAt.toISOString(),
    expiresAt: a.expiresAt.toISOString(),
  };
}

/** The user's explicit decision. It can be made once, and only before the code expires. */
export async function decideAuthorization(user: UserCtx, userCode: string, decision: 'APPROVED' | 'DENIED') {
  const a = await findByUserCode(user, userCode);
  if (decision === 'APPROVED') await assertConnectionSlot(user.id);
  await db().$transaction(async (tx) => {
    const { count } = await tx.obsDeviceAuthorization.updateMany({
      where: { id: a.id, status: 'PENDING', expiresAt: { gt: new Date() } },
      data: { status: decision, userId: user.id, decidedAt: new Date() },
    });
    if (count === 0) throw errors.conflict('This code has expired or was already used. Start again in OBS.');
    await auditTx(tx, {
      actorType: 'USER',
      actorId: user.id,
      actorLabel: user.email,
      action: decision === 'APPROVED' ? 'obs.authorization_approved' : 'obs.authorization_denied',
      targetType: 'ObsDeviceAuthorization',
      targetId: a.id,
      after: { clientName: a.clientName, os: a.os, pluginVersion: a.pluginVersion },
    });
  });
  return { status: decision === 'APPROVED' ? ('approved' as const) : ('denied' as const) };
}

/* ───────────── tokens ───────────── */

function newTokens() {
  const now = Date.now();
  const expiresIn = env().OBS_ACCESS_TOKEN_MINUTES * 60;
  return {
    access: randomToken(),
    refresh: randomToken(),
    expiresIn,
    accessExpiresAt: new Date(now + expiresIn * 1000),
    refreshExpiresAt: new Date(now + env().OBS_REFRESH_TOKEN_DAYS * 86_400_000),
  };
}
type NewTokens = ReturnType<typeof newTokens>;

const tokenReply = (t: NewTokens, connectionId: string) => ({ tokenType: 'Bearer' as const, accessToken: t.access, refreshToken: t.refresh, expiresIn: t.expiresIn, connectionId });

const storeRefresh = (tx: Tx, t: NewTokens, connectionId: string) =>
  tx.obsRefreshToken.create({ data: { connectionId, tokenHash: sha256(t.refresh), expiresAt: t.refreshExpiresAt } });

/** One poll by the plugin. Approval is turned into tokens exactly once. */
export async function exchangeDeviceCode(deviceCode: string) {
  const a = await db().obsDeviceAuthorization.findUnique({ where: { deviceCodeHash: sha256(deviceCode) } });
  if (!a) throw invalidGrant();
  const now = new Date();
  const d = pollDecision(a, now);
  if (d.result !== 'approved') {
    if (d.result === 'authorization_pending' || d.result === 'slow_down') {
      await db().obsDeviceAuthorization.update({ where: { id: a.id }, data: { lastPolledAt: now, intervalSeconds: d.intervalSeconds } });
    } else {
      recordObsEvent({ kind: 'auth_failed', code: d.result, userId: a.userId, pluginVersion: a.pluginVersion, obsVersion: a.obsVersion, os: a.os });
    }
    const messages = {
      authorization_pending: 'Waiting for approval in the browser.',
      slow_down: 'Checking too often. Wait longer between checks.',
      access_denied: 'The request was denied.',
      expired_token: 'The code has expired. Start again.',
      invalid_grant: 'This sign-in is no longer valid. Connect OBS again.',
    };
    throw new AppError(d.result, messages[d.result], d.result === 'slow_down' || d.result === 'authorization_pending' ? { interval: d.intervalSeconds } : undefined);
  }

  await assertPluginAllowed(a.pluginVersion, a);
  const t = newTokens();
  const connectionId = await db().$transaction(async (tx) => {
    const { count } = await tx.obsDeviceAuthorization.updateMany({ where: { id: a.id, status: 'APPROVED' }, data: { status: 'CONSUMED', lastPolledAt: now } });
    if (count === 0 || !a.userId) throw invalidGrant();
    await lockConnectionSlot(tx, a.userId);
    const user = await tx.user.findUniqueOrThrow({ where: { id: a.userId }, select: { email: true, status: true } });
    if (user.status !== 'ACTIVE') throw invalidGrant();
    const c = await tx.obsConnection.create({
      data: {
        userId: a.userId,
        clientName: a.clientName,
        os: a.os,
        osVersion: a.osVersion,
        arch: a.arch,
        obsVersion: a.obsVersion,
        pluginVersion: a.pluginVersion,
        accessTokenHash: sha256(t.access),
        accessExpiresAt: t.accessExpiresAt,
      },
    });
    await storeRefresh(tx, t, c.id);
    await auditTx(tx, { actorType: 'USER', actorId: a.userId, actorLabel: user.email, action: 'obs.connected', targetType: 'ObsConnection', targetId: c.id, after: { clientName: a.clientName, os: a.os, pluginVersion: a.pluginVersion } });
    return c.id;
  });
  return tokenReply(t, connectionId);
}

/**
 * The new refresh token for a request with a rotation key. It is worked out from a server secret, so
 * the same token and key always give the same result and it never has to be stored.
 */
const nextRefreshToken = (connectionId: string, refreshToken: string, rotationKey: string) => hmac(JSON.stringify(['obs-refresh', connectionId, refreshToken, rotationKey]));

/**
 * Whether a used token is being retried because the first reply was lost. The caller must send the
 * rotation key from the first request, which a thief who has only the token does not have. The new
 * token must also still be unused: once it has been used, the reply cannot have been lost.
 */
async function isRetry(tx: Pick<Tx, 'obsRefreshToken'>, row: { connectionId: string; usedAt: Date | null; rotationKeyHash: string | null }, refreshToken: string, rotationKey: string | undefined): Promise<boolean> {
  if (!row.usedAt || !row.rotationKeyHash || !rotationKey || !safeEqual(row.rotationKeyHash, sha256(rotationKey))) return false;
  const next = await tx.obsRefreshToken.findUnique({ where: { tokenHash: sha256(nextRefreshToken(row.connectionId, refreshToken, rotationKey)) } });
  return next !== null && next.connectionId === row.connectionId && next.usedAt === null && next.expiresAt > new Date();
}

/**
 * Rotate both tokens. A refresh token works once. Presenting it again means someone else may have a
 * copy, so the whole connection is revoked, unless it is a retry after a lost reply (see isRetry).
 * The version is checked first, so a plugin that must update keeps its sign-in and can refresh after
 * updating.
 */
export async function refreshTokens(refreshToken: string, request: { pluginVersion?: string | undefined; obsVersion?: string | undefined; rotationKey?: string | undefined }) {
  const { rotationKey } = request;
  const row = await db().obsRefreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) }, include: { connection: { include: { user: { select: { status: true } } } } } });
  if (!row) throw invalidGrant();
  const c = row.connection;
  const reuse = () =>
    revokeConnections({ id: c.id }, 'refresh-reuse', { actorType: 'SYSTEM', actorId: null, actorLabel: 'obs-auth' }, 'obs.refresh_reuse');
  if (row.usedAt && !(await isRetry(db(), row, refreshToken, rotationKey))) {
    await reuse();
    throw invalidGrant();
  }
  if (c.status !== 'ACTIVE' || c.user.status !== 'ACTIVE' || row.expiresAt <= new Date()) throw invalidGrant();
  const pluginVersion = request.pluginVersion ?? c.pluginVersion;
  const obsVersion = request.obsVersion ?? c.obsVersion;
  await assertPluginAllowed(pluginVersion, { userId: c.userId, connectionId: c.id, obsVersion, os: c.os });

  const t = newTokens();
  if (rotationKey) t.refresh = nextRefreshToken(c.id, refreshToken, rotationKey);
  const rotated = await db().$transaction(async (tx) => {
    // requests for one connection take turns, so a retry sees the first request's finished result
    await tx.$queryRaw`SELECT id FROM "ObsConnection" WHERE id = ${c.id} FOR UPDATE`;
    const latest = await tx.obsRefreshToken.findUniqueOrThrow({ where: { id: row.id } });
    if (latest.usedAt && !(await isRetry(tx, latest, refreshToken, rotationKey))) return 'reused' as const;
    const updated = await tx.obsConnection.updateMany({
      where: { id: c.id, status: 'ACTIVE' },
      data: { accessTokenHash: sha256(t.access), accessExpiresAt: t.accessExpiresAt, pluginVersion, obsVersion, lastActiveAt: new Date() },
    });
    if (updated.count === 0) return 'revoked' as const;
    if (!latest.usedAt) {
      await tx.obsRefreshToken.update({ where: { id: row.id }, data: { usedAt: new Date(), rotationKeyHash: rotationKey ? sha256(rotationKey) : null } });
      await storeRefresh(tx, t, c.id);
    }
    return 'ok' as const;
  });
  if (rotated === 'reused') await reuse();
  if (rotated !== 'ok') throw invalidGrant();
  return tokenReply(t, c.id);
}

/** "Disconnect" in the plugin. Accepts either token, and always succeeds so it can be repeated. */
export async function revokeByToken(token: string): Promise<void> {
  const tokenHash = sha256(token);
  const c =
    (await db().obsConnection.findUnique({ where: { accessTokenHash: tokenHash } })) ??
    (await db().obsRefreshToken.findUnique({ where: { tokenHash }, include: { connection: true } }))?.connection;
  if (c) await revokeConnections({ id: c.id }, 'disconnected-in-obs', { actorType: 'USER', actorId: c.userId, actorLabel: `OBS: ${c.clientName}` });
}

/** The connection behind an Authorization header, or null. Checks connection, account and expiry every time. */
export async function resolveObs(authorization: string | undefined): Promise<ObsCtx | null> {
  const token = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(authorization ?? '')?.[1];
  if (!token) return null;
  const c = await db().obsConnection.findUnique({ where: { accessTokenHash: sha256(token) }, include: { user: { select: { status: true } } } });
  if (!c || c.status !== 'ACTIVE' || c.user.status !== 'ACTIVE' || c.accessExpiresAt <= new Date()) return null;
  if (Date.now() - c.lastActiveAt.getTime() > 60_000) await db().obsConnection.updateMany({ where: { id: c.id }, data: { lastActiveAt: new Date() } });
  return { connectionId: c.id, userId: c.userId, clientName: c.clientName, pluginVersion: c.pluginVersion, accessExpiresAt: c.accessExpiresAt };
}
