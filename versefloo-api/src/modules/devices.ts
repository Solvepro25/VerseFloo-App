/** Devices: current device, switch via email code, emergency switch (24 h delay), confirmation link. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env } from '../config/env.js';
import { emails } from '../integrations/email/templates.js';
import { audit } from '../lib/audit.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { db } from '../lib/db.js';
import { AppError, errors } from '../lib/errors.js';
import { cancelJob, enqueue } from '../jobs/queue.js';
import { route } from '../http/route.js';
import { DeviceState, OtpCode, SendCodeResponse } from '../http/schemas.js';
import { activateDevice, activeDevice, availability } from '../services/devices.js';
import { sendEmail } from '../services/notify.js';
import { issueOtp, verifyOtp } from '../services/otp.js';
import { pricingSettings } from '../services/pricing.js';

async function deviceState(userId: string, thisDeviceId: string | null) {
  const [active, mine, avail, emergency] = await Promise.all([
    activeDevice(userId),
    thisDeviceId ? db().device.findUnique({ where: { id: thisDeviceId } }) : null,
    availability(userId),
    db().emergencySwitchRequest.findFirst({ where: { userId, status: 'PENDING' }, orderBy: { requestedAt: 'desc' } }),
  ]);
  const view = (d: { label: string; active: boolean; lastSeenAt: Date } | null) => (d ? { label: d.label, registered: d.active, lastActive: d.lastSeenAt.toISOString() } : null);
  return {
    current: view(active) ?? { label: 'No active device', registered: false, lastActive: new Date(0).toISOString() },
    thisDevice: view(mine),
    isThisDeviceActive: Boolean(active && mine && active.id === mine.id),
    switchesLeft: avail.switchesLeft,
    switchesPerYear: avail.switchesPerYear,
    nextSwitchAt: avail.nextSwitchAt?.toISOString() ?? null,
    canSwitchNow: avail.canSwitchNow,
    reason: avail.reason,
    emergency: emergency ? { requestedAt: emergency.requestedAt.toISOString(), readyInMinutes: Math.max(0, Math.ceil((emergency.executeAfter.getTime() - Date.now()) / 60_000)) } : null,
  };
}

export async function completeEmergencySwitch(requestId: string, via: 'job' | 'link') {
  const r = await db().emergencySwitchRequest.findUnique({ where: { id: requestId }, include: { user: true } });
  if (!r || r.status !== 'PENDING') return false;
  if (via === 'job' && r.executeAfter > new Date()) return false;
  await db().emergencySwitchRequest.update({ where: { id: r.id }, data: { status: 'COMPLETED', completedAt: new Date(), ...(via === 'link' ? { confirmedAt: new Date() } : {}) } });
  await activateDevice(r.userId, r.deviceId, 'EMERGENCY', { type: via === 'job' ? 'SYSTEM' : 'USER', id: via === 'job' ? null : r.userId, label: via === 'job' ? 'emergency-switch job' : r.user.email });
  const device = await db().device.findUnique({ where: { id: r.deviceId } });
  await sendEmail(r.user.email, emails.deviceSwitched(device?.label ?? 'A new device'), 'device-switched');
  return true;
}

export function deviceRoutes(app: FastifyInstance) {
  route(app, { method: 'GET', url: '/v1/devices/current', auth: 'user-any-device', tags: ['devices'], summary: 'Active device, this device, switch allowance and emergency status', response: DeviceState }, async ({ user }) =>
    deviceState(user.id, user.deviceId),
  );

  route(
    app,
    {
      method: 'GET',
      url: '/v1/devices/switch/availability',
      auth: 'user-any-device',
      tags: ['devices'],
      summary: 'Whether a self-service switch is allowed now',
      response: z.object({ canSwitchNow: z.boolean(), switchesLeft: z.number().int(), switchesPerYear: z.number().int(), nextSwitchAt: z.string().nullable(), reason: z.enum(['ok', 'yearly-limit', 'cooldown']) }),
    },
    async ({ user }) => {
      const a = await availability(user.id);
      return { canSwitchNow: a.canSwitchNow, switchesLeft: a.switchesLeft, switchesPerYear: a.switchesPerYear, nextSwitchAt: a.nextSwitchAt?.toISOString() ?? null, reason: a.reason };
    },
  );

  route(app, { method: 'POST', url: '/v1/devices/switch/start', auth: 'user-any-device', tags: ['devices'], summary: 'Email a code to make this device the active device', response: SendCodeResponse }, async ({ user, req }) => {
    const a = await availability(user.id);
    if (!a.canSwitchNow) throw errors.conflict('A device switch is not available yet.', { reason: a.reason, nextSwitchAt: a.nextSwitchAt?.toISOString() ?? null });
    const active = await activeDevice(user.id);
    if (active && active.id === user.deviceId) throw errors.conflict('This device is already your active device.');
    return issueOtp({ email: user.email, purpose: 'DEVICE_SWITCH', ip: req.ip, userId: user.id });
  });

  route(app, { method: 'POST', url: '/v1/devices/switch/confirm', auth: 'user-any-device', tags: ['devices'], summary: 'Confirm the switch with the emailed code', body: z.object({ code: OtpCode }), response: DeviceState }, async ({ user, body }) => {
    const a = await availability(user.id);
    if (!a.canSwitchNow) throw errors.conflict('A device switch is not available yet.', { reason: a.reason });
    await verifyOtp(user.email, 'DEVICE_SWITCH', body.code);
    if (!user.deviceId) throw errors.validation('This session has no device. Sign in again.');
    await activateDevice(user.id, user.deviceId, 'SELF_SERVICE', { type: 'USER', id: user.id, label: user.email });
    const device = await db().device.findUnique({ where: { id: user.deviceId } });
    await sendEmail(user.email, emails.deviceSwitched(device?.label ?? 'This device'), 'device-switched');
    return deviceState(user.id, user.deviceId);
  });

  route(app, { method: 'POST', url: '/v1/devices/emergency-switch', auth: 'user-any-device', tags: ['devices'], summary: 'Request an emergency switch (completes after the configured delay)', response: DeviceState }, async ({ user }) => {
    if (!user.deviceId) throw errors.validation('This session has no device. Sign in again.');
    const active = await activeDevice(user.id);
    if (active?.id === user.deviceId) throw errors.conflict('This device is already your active device.');
    if (await db().emergencySwitchRequest.findFirst({ where: { userId: user.id, status: 'PENDING' } })) throw errors.conflict('An emergency switch is already pending.');
    const settings = await pricingSettings();
    const token = randomToken();
    const executeAfter = new Date(Date.now() + settings.emergencyDelayHours * 3600_000);
    const r = await db().emergencySwitchRequest.create({ data: { userId: user.id, deviceId: user.deviceId, tokenHash: sha256(token), executeAfter } });
    await enqueue('emergency-switch', { requestId: r.id }, { delayMs: executeAfter.getTime() - Date.now(), jobId: `emergency-${r.id}` });
    await sendEmail(user.email, emails.emergencySwitch(`${env().API_URL}/v1/devices/emergency-switch/confirm/${token}`, executeAfter.toISOString().replace('T', ' ').slice(0, 16)), 'emergency-switch');
    await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'device.emergency_requested', targetType: 'User', targetId: user.id, after: { executeAfter } });
    return deviceState(user.id, user.deviceId);
  });

  route(app, { method: 'POST', url: '/v1/devices/emergency-switch/cancel', auth: 'user-any-device', tags: ['devices'], summary: 'Cancel a pending emergency switch', response: DeviceState }, async ({ user }) => {
    const r = await db().emergencySwitchRequest.findFirst({ where: { userId: user.id, status: 'PENDING' } });
    if (!r) throw errors.notFound('Pending emergency switch');
    await db().emergencySwitchRequest.update({ where: { id: r.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    await cancelJob(`emergency-${r.id}`);
    await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'device.emergency_cancelled', targetType: 'User', targetId: user.id });
    return deviceState(user.id, user.deviceId);
  });

  route(
    app,
    {
      method: 'GET',
      url: '/v1/devices/emergency-switch',
      auth: 'user-any-device',
      tags: ['devices'],
      summary: 'Emergency switch status',
      response: z.object({ status: z.enum(['none', 'PENDING', 'COMPLETED', 'CANCELLED']), requestedAt: z.string().nullable(), executeAfter: z.string().nullable() }),
    },
    async ({ user }) => {
      const r = await db().emergencySwitchRequest.findFirst({ where: { userId: user.id }, orderBy: { requestedAt: 'desc' } });
      return r ? { status: r.status, requestedAt: r.requestedAt.toISOString(), executeAfter: r.executeAfter.toISOString() } : { status: 'none' as const, requestedAt: null, executeAfter: null };
    },
  );

  // Link from the owner's email. Single-use token; confirms immediately, then redirects to the app.
  route(app, { method: 'GET', url: '/v1/devices/emergency-switch/confirm/:token', auth: 'public', tags: ['devices'], summary: 'Confirm an emergency switch from the email link', params: z.object({ token: z.string().min(20).max(100) }) }, async ({ params, reply }) => {
    const r = await db().emergencySwitchRequest.findUnique({ where: { tokenHash: sha256(params.token) } });
    if (!r) throw errors.notFound('Request');
    if (r.status !== 'PENDING') throw new AppError('conflict', 'This request was already completed or cancelled.');
    await cancelJob(`emergency-${r.id}`);
    await completeEmergencySwitch(r.id, 'link');
    return reply.redirect(`${env().PUBLIC_CUSTOMER_APP_URL}/sign-in?switched=1`, 303);
  });
}
