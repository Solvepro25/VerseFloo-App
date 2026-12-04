/** Authorised OBS connections: listing, revocation and diagnostics events. */
import type { ActorType, ObsConnection, Prisma } from '@prisma/client';
import { z } from 'zod';
import { reportError } from '../../integrations/errors/index.js';
import { auditTx } from '../../lib/audit.js';
import { db } from '../../lib/db.js';
import { redis } from '../../lib/redis.js';
import { channels, publish } from '../../realtime/bus.js';

export type Actor = { actorType: ActorType; actorId: string | null; actorLabel: string };

export const ConnectionView = z.object({
  id: z.string(),
  clientName: z.string(),
  os: z.string(),
  osVersion: z.string().nullable(),
  arch: z.string(),
  obsVersion: z.string(),
  pluginVersion: z.string(),
  online: z.boolean(),
  latencyMs: z.number().nullable(),
  createdAt: z.string(),
  lastActiveAt: z.string(),
});

/** Set by the gateway while the connection's socket is open; expires if the gateway stops. */
export const onlineKey = (connectionId: string) => `vf:obs:online:${connectionId}`;

export async function connectionViews(rows: ObsConnection[]): Promise<Array<z.infer<typeof ConnectionView>>> {
  const online = rows.length ? await redis().mget(rows.map((r) => onlineKey(r.id))) : [];
  return rows.map((r, i) => ({
    id: r.id,
    clientName: r.clientName,
    os: r.os,
    osVersion: r.osVersion,
    arch: r.arch,
    obsVersion: r.obsVersion,
    pluginVersion: r.pluginVersion,
    online: Boolean(online[i]),
    latencyMs: r.latencyMs,
    createdAt: r.createdAt.toISOString(),
    lastActiveAt: r.lastActiveAt.toISOString(),
  }));
}

export async function listConnections(userId: string) {
  return connectionViews(await db().obsConnection.findMany({ where: { userId, status: 'ACTIVE' }, orderBy: { lastActiveAt: 'desc' } }));
}

/** Revoke matching active connections, audit each one and tell their open sockets to close. Returns how many. */
export async function revokeConnections(where: Pick<Prisma.ObsConnectionWhereInput, 'id' | 'userId'>, reason: string, actor: Actor, action = 'obs.revoked'): Promise<number> {
  const revoked: Array<{ id: string; userId: string }> = [];
  await db().$transaction(async (tx) => {
    const rows = await tx.obsConnection.findMany({ where: { ...where, status: 'ACTIVE' }, select: { id: true, userId: true } });
    for (const row of rows) {
      const { count } = await tx.obsConnection.updateMany({ where: { id: row.id, status: 'ACTIVE' }, data: { status: 'REVOKED', revokedAt: new Date(), revokedReason: reason } });
      if (count === 0) continue; // revoked by someone else meanwhile
      await auditTx(tx, { ...actor, action, targetType: 'ObsConnection', targetId: row.id, after: { reason } });
      revoked.push(row);
    }
  });
  for (const row of revoked) {
    await publish(channels.control(row.userId), { type: 'obs.revoked', connectionId: row.id, reason });
    recordObsEvent({ kind: 'revoked', code: reason, userId: row.userId, connectionId: row.id });
  }
  return revoked.length;
}

export type ObsEvent = Pick<Prisma.ObsAuditEventUncheckedCreateInput, 'kind' | 'code' | 'userId' | 'connectionId' | 'pluginVersion' | 'obsVersion' | 'os'>;

/** Diagnostics only; it must never fail or delay the request. Never pass tokens, codes or content. */
export function recordObsEvent(event: ObsEvent): void {
  void db()
    .obsAuditEvent.create({ data: event })
    .catch((e: unknown) => reportError(e, { area: 'obs-event' }));
}
