/** Data export (BullMQ → ZIP in storage → emailed link) and deletion (email code + explicit confirmation). */
import { channels, publish } from '../realtime/bus.js';
import { revokeConnections } from './obs/connections.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { db } from '../lib/db.js';
import { errors } from '../lib/errors.js';
import { enqueue } from '../jobs/queue.js';
import { route } from '../http/route.js';
import { DataExport, OtpCode, SendCodeResponse } from '../http/schemas.js';
import { clearUserCookies } from '../http/cookies.js';
import { issueOtp, verifyOtp } from '../services/otp.js';
import { storage } from '../integrations/storage/index.js';

export const EXPORT_DAYS = 7;

async function latestExport(userId: string) {
  const e = await db().dataExport.findFirst({ where: { userId }, orderBy: { requestedAt: 'desc' } });
  if (!e) return { status: 'none' as const, downloadUrl: null, expiresInDays: null };
  if (e.status === 'READY' && e.storageKey && e.expiresAt && e.expiresAt > new Date()) {
    return { status: 'ready' as const, downloadUrl: await storage().signedUrl(e.storageKey, 900, 'versefloo-export.zip'), expiresInDays: Math.max(1, Math.ceil((e.expiresAt.getTime() - Date.now()) / 86_400_000)) };
  }
  if (e.status === 'PENDING') return { status: 'pending' as const, downloadUrl: null, expiresInDays: null };
  if (e.status === 'FAILED') return { status: 'failed' as const, downloadUrl: null, expiresInDays: null };
  return { status: 'none' as const, downloadUrl: null, expiresInDays: null };
}

export function dataRightsRoutes(app: FastifyInstance) {
  route(app, { method: 'POST', url: '/v1/data/export', auth: 'user', tags: ['data'], summary: 'Request a data export (includes songs and credits)', response: DataExport, status: 202 }, async ({ user }) => {
    const pending = await db().dataExport.findFirst({ where: { userId: user.id, status: 'PENDING' } });
    if (!pending) {
      const e = await db().dataExport.create({ data: { userId: user.id } });
      await enqueue('data-export', { exportId: e.id }, { jobId: `export-${e.id}` });
      await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'data.export_requested', targetType: 'DataExport', targetId: e.id });
    }
    return latestExport(user.id);
  });

  route(app, { method: 'GET', url: '/v1/data/export/latest', auth: 'user', tags: ['data'], summary: 'Latest export status and short-lived download link', response: DataExport }, async ({ user }) => latestExport(user.id));

  route(app, { method: 'POST', url: '/v1/data/delete/start', auth: 'user', tags: ['data'], summary: 'Email a code to confirm deleting all data', response: SendCodeResponse }, async ({ user, req }) =>
    issueOtp({ email: user.email, purpose: 'ACCOUNT_DELETION', ip: req.ip, userId: user.id }),
  );

  route(
    app,
    { method: 'POST', url: '/v1/data/delete/confirm', auth: 'user', tags: ['data'], summary: 'Delete the account (code + explicit confirmation). Irreversible.', body: z.object({ code: OtpCode, confirm: z.literal(true, { error: 'Tick the box to confirm' }) }), status: 202 },
    async ({ user, body, reply }) => {
      await verifyOtp(user.email, 'ACCOUNT_DELETION', body.code);
      if (await db().deletionRequest.findFirst({ where: { userId: user.id, status: 'PENDING' } })) throw errors.conflict('Deletion is already in progress.');
      const r = await db().deletionRequest.create({ data: { userId: user.id } });
      await db().session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'account-deletion' } });
      await revokeConnections({ userId: user.id }, 'account-deletion', { actorType: 'USER', actorId: user.id, actorLabel: user.email });
      await publish(channels.control(user.id), { type: 'force_logout', deviceId: null, reason: 'account-deletion' });
      await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'data.deletion_confirmed', targetType: 'User', targetId: user.id });
      await enqueue('data-deletion', { requestId: r.id }, { jobId: `deletion-${r.id}` });
      clearUserCookies(reply);
      reply.code(202);
      return undefined;
    },
  );
}
