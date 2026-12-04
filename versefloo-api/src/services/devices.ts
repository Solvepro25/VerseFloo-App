/** Device registration, fingerprinting, switching and forced logout. One active device per subscription. */
import type { FastifyRequest } from 'fastify';
import { switchAvailability, deviceLabel } from '../domain/devices.js';
import { audit } from '../lib/audit.js';
import { sha256 } from '../lib/crypto.js';
import { db } from '../lib/db.js';
import { channels, publish } from '../realtime/bus.js';
import { revokeUserSessions } from '../http/sessions.js';
import { revokeConnections } from '../modules/obs/connections.js';
import { pricingSettings } from './pricing.js';

/** Fingerprint = SHA-256(client device id + browser family + OS). The raw id never leaves the hash. */
export function fingerprint(req: FastifyRequest, deviceId?: string): string {
  const ua = req.headers['user-agent'] ?? '';
  const family = deviceLabel(ua);
  return sha256(`${deviceId ?? 'no-device-id'}|${family}`);
}

export async function findOrCreateDevice(userId: string, req: FastifyRequest, hint: { deviceId?: string; deviceLabel?: string }) {
  const fp = fingerprint(req, hint.deviceId);
  const existing = await db().device.findUnique({ where: { userId_fingerprintHash: { userId, fingerprintHash: fp } } });
  if (existing) {
    return db().device.update({ where: { id: existing.id }, data: { lastSeenAt: new Date(), revokedAt: null, userAgent: req.headers['user-agent']?.slice(0, 200) ?? null } });
  }
  return db().device.create({
    data: { userId, fingerprintHash: fp, label: deviceLabel(req.headers['user-agent'], hint.deviceLabel), userAgent: req.headers['user-agent']?.slice(0, 200) ?? null },
  });
}

export async function activeDevice(userId: string) {
  return db().device.findFirst({ where: { userId, active: true } });
}

export async function availability(userId: string, now = new Date()) {
  const settings = await pricingSettings();
  const logs = await db().deviceSwitchLog.findMany({ where: { userId, kind: 'SELF_SERVICE', createdAt: { gt: new Date(now.getTime() - 365 * 86_400_000) } } });
  return {
    ...switchAvailability(
      logs.map((l) => l.createdAt),
      { switchesPerYear: settings.switchesPerYear, cooldownDays: settings.switchCooldownDays },
      now,
    ),
    switchesPerYear: settings.switchesPerYear,
  };
}

/**
 * Make `deviceId` the active device: deactivate the others, revoke their sessions and tell any open
 * console on the old device to sign out immediately (WebSocket force_logout).
 */
export async function activateDevice(userId: string, deviceId: string, kind: 'SELF_SERVICE' | 'EMERGENCY' | 'ADMIN_RESET' | 'FIRST_REGISTRATION', actor: { type: 'USER' | 'ADMIN' | 'SYSTEM'; id: string | null; label: string }) {
  const old = await activeDevice(userId);
  await db().$transaction([
    db().device.updateMany({ where: { userId, active: true }, data: { active: false } }),
    db().device.update({ where: { id: deviceId }, data: { active: true, revokedAt: null } }),
    db().deviceSwitchLog.create({ data: { userId, fromDeviceId: old?.id ?? null, toDeviceId: deviceId, kind } }),
    db().session.updateMany({ where: { userId, deviceId, revokedAt: null }, data: { pendingDevice: false } }),
  ]);
  if (old && old.id !== deviceId) {
    await db().session.updateMany({ where: { userId, deviceId: old.id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'device-switched' } });
    await publish(channels.control(userId), { type: 'force_logout', deviceId: old.id, reason: 'device-switched' });
  }
  await audit({ actorType: actor.type, actorId: actor.id, actorLabel: actor.label, action: `device.${kind.toLowerCase()}`, targetType: 'User', targetId: userId, before: { device: old?.id ?? null }, after: { device: deviceId } });
}

/** Admin "reset device": no device is active; the next sign-in registers a new one. */
export async function resetDevices(userId: string) {
  await db().device.updateMany({ where: { userId, active: true }, data: { active: false, revokedAt: new Date() } });
  await revokeUserSessions(userId, 'admin-reset-device');
  await revokeConnections({ userId }, 'admin-reset-device', { actorType: 'SYSTEM', actorId: null, actorLabel: 'device reset' });
  await publish(channels.control(userId), { type: 'force_logout', deviceId: null, reason: 'admin-reset' });
}
