/**
 * Append-only audit log with a verifiable SHA-256 hash chain.
 * Each entry's hash = SHA-256(prevHash + canonical JSON of the entry's content).
 * Appends are serialised with a Postgres advisory lock so the chain never forks.
 * UPDATE/DELETE/TRUNCATE are rejected by a database trigger (see the init migration).
 */
import type { ActorType, Prisma } from '@prisma/client';
import { sha256 } from './crypto.js';
import { db, type Tx } from './db.js';

export const GENESIS = '0'.repeat(64);
const LOCK_KEY = 7_311_001; // arbitrary constant for pg_advisory_xact_lock

export type AuditInput = {
  actorType: ActorType;
  actorId?: string | null;
  actorLabel: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  before?: unknown;
  after?: unknown;
  ipHash?: string | null;
  requestId?: string | null;
};

/** Deterministic JSON: sorted keys, no whitespace. */
export function canonical(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function entryHash(prevHash: string, entry: { at: Date } & Omit<AuditInput, 'requestId'>): string {
  const content = {
    at: entry.at.toISOString(),
    actorType: entry.actorType,
    actorId: entry.actorId ?? null,
    actorLabel: entry.actorLabel,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    ipHash: entry.ipHash ?? null,
  };
  return sha256(prevHash + canonical(content));
}

/** Strip values that must never be audited (secrets) and make JSON-safe. */
function scrub(v: unknown): Prisma.InputJsonValue | undefined {
  if (v === undefined || v === null) return undefined;
  return JSON.parse(
    JSON.stringify(v, (k, val) => (/(secret|password|token|apikey|api_key|key$|code$|authorization)/i.test(k) && typeof val === 'string' ? '[redacted]' : val)),
  ) as Prisma.InputJsonValue;
}

async function appendWith(tx: Tx, input: AuditInput) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;
  const last = await tx.auditLog.findFirst({ orderBy: { id: 'desc' }, select: { hash: true } });
  const prevHash = last?.hash ?? GENESIS;
  const at = new Date();
  const before = scrub(input.before);
  const after = scrub(input.after);
  const hash = entryHash(prevHash, { ...input, at, before: before ?? null, after: after ?? null });
  return tx.auditLog.create({
    data: {
      at,
      actorType: input.actorType,
      actorId: input.actorId ?? null,
      actorLabel: input.actorLabel,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId ?? null,
      before,
      after,
      ipHash: input.ipHash ?? null,
      requestId: input.requestId ?? null,
      prevHash,
      hash,
    },
  });
}

/** Append inside an existing transaction (preferred: the audit commits with the change). */
export function auditTx(tx: Tx, input: AuditInput) {
  return appendWith(tx, input);
}

export function audit(input: AuditInput) {
  return db().$transaction((tx) => appendWith(tx, input));
}

export type ChainCheck = { ok: boolean; checked: number; brokenAt: string | null; reason: string | null };

/** Recompute the whole chain. */
export async function verifyChain(batch = 1000): Promise<ChainCheck> {
  let prev = GENESIS;
  let cursor: bigint | undefined;
  let checked = 0;
  for (;;) {
    const rows = await db().auditLog.findMany({
      take: batch,
      ...(cursor !== undefined ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: 'asc' },
    });
    if (!rows.length) break;
    for (const r of rows) {
      if (r.prevHash !== prev) return { ok: false, checked, brokenAt: r.id.toString(), reason: 'prevHash does not match previous entry' };
      const h = entryHash(prev, {
        at: r.at,
        actorType: r.actorType,
        actorId: r.actorId,
        actorLabel: r.actorLabel,
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        before: r.before ?? null,
        after: r.after ?? null,
        ipHash: r.ipHash,
      });
      if (h !== r.hash) return { ok: false, checked, brokenAt: r.id.toString(), reason: 'hash mismatch (entry altered)' };
      prev = r.hash;
      checked++;
    }
    cursor = rows[rows.length - 1]!.id;
  }
  return { ok: true, checked, brokenAt: null, reason: null };
}
