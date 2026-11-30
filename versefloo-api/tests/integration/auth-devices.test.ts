import { describe, expect, it } from 'vitest';
import { db } from '../../src/lib/db.js';
import { Client, describeDb, json, lastCode, signup, uniqueEmail } from '../helpers.js';

describeDb('church auth (email OTP)', () => {
  it('signup creates account, device, session and a 7-day trial only after the code', async () => {
    const email = uniqueEmail();
    const c = new Client();
    const start = await c.req('POST', '/v1/auth/signup/start', { name: 'Grace Chapel', email, city: 'Lagos', country: 'Nigeria', language: 'English', defaultVersion: 'KJV', acceptTerms: true });
    expect(start.statusCode).toBe(200);
    expect(json(start)).toMatchObject({ resendInSeconds: 60 });
    expect(await db().user.findUnique({ where: { email } })).toBeNull(); // nothing created yet
    const otp = await db().emailOtp.findFirstOrThrow({ where: { email } });
    expect(otp.codeHash).not.toContain(lastCode(email)); // never stored raw

    const verify = await c.req('POST', '/v1/auth/signup/verify', { email, code: lastCode(email), deviceId: c.deviceId });
    expect(verify.statusCode).toBe(200);
    expect(json(verify)).toEqual({ next: 'trial-started' });
    expect(c.cookies.has('vf_session')).toBe(true);

    const me = json<{ subscription: { status: string; trialDaysLeft: number } }>(await c.req('GET', '/v1/auth/me'));
    expect(me.subscription.status).toBe('trialing');
    expect(me.subscription.trialDaysLeft).toBe(7);
    const user = await db().user.findUniqueOrThrow({ where: { email }, include: { devices: true, subscription: true } });
    expect(user.devices.filter((d) => d.active)).toHaveLength(1);
    expect(user.subscription!.state).toBe('TRIAL');
  });

  it('consent is required', async () => {
    const r = await new Client().req('POST', '/v1/auth/signup/start', { name: 'X', email: uniqueEmail(), city: 'Y', country: 'Z', acceptTerms: false });
    expect(r.statusCode).toBe(422);
    expect(json<{ error: { code: string } }>(r).error.code).toBe('validation');
  });

  it('wrong codes count attempts and lock after 5; resend has a 60 s cooldown', async () => {
    const email = uniqueEmail();
    const c = new Client();
    await c.req('POST', '/v1/auth/signup/start', { name: 'A', email, city: 'B', country: 'C', acceptTerms: true });
    const again = await c.req('POST', '/v1/auth/otp/resend', { email, purpose: 'signup' });
    expect(again.statusCode).toBe(429);
    for (let i = 0; i < 5; i++) {
      const r = await c.req('POST', '/v1/auth/signup/verify', { email, code: '000000' });
      expect([422, 429]).toContain(r.statusCode);
    }
    const real = await c.req('POST', '/v1/auth/signup/verify', { email, code: lastCode(email) });
    expect(real.statusCode).toBe(422); // code was invalidated by the attempt limit
  });

  it('existing email cannot sign up again', async () => {
    const { email } = await signup();
    const r = await new Client().req('POST', '/v1/auth/signup/start', { name: 'A', email, city: 'B', country: 'C', acceptTerms: true });
    expect(r.statusCode).toBe(409);
  });

  it('login on the same device goes to the console; refresh rotates; logout ends the session', async () => {
    const { email, client } = await signup();
    await client.req('POST', '/v1/auth/logout');
    expect((await client.req('GET', '/v1/auth/me')).statusCode).toBe(401);
    await client.req('POST', '/v1/auth/login/start', { email });
    const v = await client.req('POST', '/v1/auth/login/verify', { email, code: lastCode(email), deviceId: client.deviceId });
    expect(json(v)).toEqual({ next: 'console' });
    const before = client.cookies.get('vf_session');
    const r = await client.req('POST', '/v1/auth/refresh', undefined, { cookie: `${client.cookieHeader}` });
    expect(r.statusCode).toBe(200);
    expect(client.cookies.get('vf_session')).not.toBe(before);
    expect((await client.req('GET', '/v1/auth/me')).statusCode).toBe(200);
  });

  it('login for an unknown email gives the same response (no enumeration)', async () => {
    const r = await new Client().req('POST', '/v1/auth/login/start', { email: uniqueEmail('nobody') });
    expect(r.statusCode).toBe(200);
  });

  it('mutations without the CSRF token are refused', async () => {
    const { client } = await signup();
    const r = await client.req('PUT', '/v1/settings/presentation', { theme: 'light', autoShow: true, language: 'English' }, { 'x-csrf-token': 'wrong' });
    expect(r.statusCode).toBe(403);
    expect(json<{ error: { code: string } }>(r).error.code).toBe('csrf');
  });
});

describeDb('devices: one active device, switch via OTP, emergency switch', () => {
  it('a second device must switch; the old device is signed out', async () => {
    const { email, client: first } = await signup();
    const second = new Client(undefined, 'Mozilla/5.0 (Macintosh; Mac OS X) Safari/605.1.15');
    await second.req('POST', '/v1/auth/login/start', { email });
    const v = await second.req('POST', '/v1/auth/login/verify', { email, code: lastCode(email), deviceId: second.deviceId });
    expect(json(v)).toEqual({ next: 'switch-device' });
    // pending device can only use device routes
    expect((await second.req('GET', '/v1/account')).statusCode).toBe(409);
    const state = json<{ canSwitchNow: boolean; isThisDeviceActive: boolean }>(await second.req('GET', '/v1/devices/current'));
    expect(state).toMatchObject({ canSwitchNow: true, isThisDeviceActive: false });

    expect((await second.req('POST', '/v1/devices/switch/start')).statusCode).toBe(200);
    const confirm = await second.req('POST', '/v1/devices/switch/confirm', { code: lastCode(email) });
    expect(confirm.statusCode).toBe(200);
    expect(json(confirm)).toMatchObject({ isThisDeviceActive: true, switchesLeft: 5 });
    expect((await second.req('GET', '/v1/account')).statusCode).toBe(200);
    expect((await first.req('GET', '/v1/account')).statusCode).toBe(401); // old device signed out

    // cooldown: an immediate second switch back is refused
    const third = new Client();
    await third.req('POST', '/v1/auth/login/start', { email });
    await third.req('POST', '/v1/auth/login/verify', { email, code: lastCode(email), deviceId: third.deviceId });
    const blocked = await third.req('POST', '/v1/devices/switch/start');
    expect(blocked.statusCode).toBe(409);
    expect(json<{ error: { details: { reason: string } } }>(blocked).error.details.reason).toBe('cooldown');

    // emergency switch: requested, emailed, cancellable
    const em = await third.req('POST', '/v1/devices/emergency-switch');
    expect(em.statusCode).toBe(200);
    expect(json<{ emergency: { readyInMinutes: number } }>(em).emergency.readyInMinutes).toBeGreaterThan(60 * 23);
    expect((await third.req('POST', '/v1/devices/emergency-switch/cancel')).statusCode).toBe(200);
    expect(json(await third.req('GET', '/v1/devices/emergency-switch'))).toMatchObject({ status: 'CANCELLED' });
  });

  it('emergency switch completes from the email confirmation link', async () => {
    const { email } = await signup();
    const other = new Client();
    await other.req('POST', '/v1/auth/login/start', { email });
    await other.req('POST', '/v1/auth/login/verify', { email, code: lastCode(email), deviceId: other.deviceId });
    await other.req('POST', '/v1/devices/emergency-switch');
    const { outbox } = await import('../helpers.js');
    const mail = outbox().latest(email)!;
    const token = mail.text.match(/confirm\/([\w-]+)/)![1]!;
    const r = await other.req('GET', `/v1/devices/emergency-switch/confirm/${token}`);
    expect(r.statusCode).toBe(303);
    const devices = await db().device.findMany({ where: { user: { email } } });
    expect(devices.find((d) => d.active)!.fingerprintHash).toBeTruthy();
    // the request is single-use
    expect((await other.req('GET', `/v1/devices/emergency-switch/confirm/${token}`)).statusCode).toBe(409);
  });
});

describe('placeholder', () => {
  it('suite file loads without a database', () => expect(true).toBe(true));
});
