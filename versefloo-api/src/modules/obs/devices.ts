/** What an OBS installation reports about itself, and the per-account connection limit (DECISIONS D23). */
import { z } from 'zod';
import { env } from '../../config/env.js';
import { isVersion } from '../../domain/obs-releases.js';
import { AppError } from '../../lib/errors.js';
import { db, type Tx } from '../../lib/db.js';

/** Control and bidirectional-override characters could make the approval page misleading. */
const label = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[\p{Cc}\p{Cf}]/u.test(s), 'Contains characters that are not allowed');

export const Version = z.string().max(40).refine(isVersion, 'Use a version such as 1.2.3');
export const Os = z.enum(['windows', 'macos', 'linux']);
export const Arch = z.enum(['x64', 'arm64']);

export const ClientInfo = z.object({
  clientName: label(60),
  os: Os,
  osVersion: label(40).optional(),
  arch: Arch,
  obsVersion: Version,
  pluginVersion: Version,
});

const limitError = () =>
  new AppError('obs_connection_limit', `You can connect up to ${env().OBS_MAX_CONNECTIONS} OBS installations. Disconnect one you no longer use, then try again.`);

export async function assertConnectionSlot(userId: string): Promise<void> {
  if ((await db().obsConnection.count({ where: { userId, status: 'ACTIVE' } })) >= env().OBS_MAX_CONNECTIONS) throw limitError();
}

/** Same check inside a transaction. Locking the account row stops parallel sign-ins from passing the limit. */
export async function lockConnectionSlot(tx: Tx, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
  if ((await tx.obsConnection.count({ where: { userId, status: 'ACTIVE' } })) >= env().OBS_MAX_CONNECTIONS) throw limitError();
}
