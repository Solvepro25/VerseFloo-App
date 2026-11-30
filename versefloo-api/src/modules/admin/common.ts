import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AdminCtx } from '../../http/context.js';
import { audit, auditTx } from '../../lib/audit.js';
import { hashIp } from '../../lib/crypto.js';
import type { Tx } from '../../lib/db.js';

/** Every admin mutation writes an audit entry. */
export function adminAudit(admin: AdminCtx, req: FastifyRequest, action: string, targetType: string, targetId: string | null, before?: unknown, after?: unknown, tx?: Tx) {
  const entry = { actorType: 'ADMIN' as const, actorId: admin.id, actorLabel: admin.email, action, targetType, targetId, before, after, ipHash: hashIp(req.ip), requestId: req.id };
  return tx ? auditTx(tx, entry) : audit(entry);
}

export const Kpi = z.object({ label: z.string(), value: z.string(), note: z.string(), tone: z.enum(['good', 'neutral', 'warn', 'bad']) });

export const ListQuery = z.object({
  q: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  sort: z.string().max(40).optional(),
  dir: z.enum(['asc', 'desc']).default('desc'),
  status: z.string().max(40).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

export const relTime = (d: Date | null | undefined) => {
  if (!d) return 'never';
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return d.toISOString().slice(0, 10);
};
