/** OBS dock catalogue access, expiry cleanup, and OBS records in data export and account deletion. */
import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { processorFor } from '../../src/jobs/queue.js';
import { db } from '../../src/lib/db.js';
import { storage } from '../../src/integrations/storage/index.js';
import { sha256, randomToken } from '../../src/lib/crypto.js';
import { describeDb, getApp, json, lastCode, signup } from '../helpers.js';

/** A connection made directly in the database: these tests are about what happens to it afterwards. */
async function connection(userId: string) {
  const accessToken = randomToken();
  const c = await db().obsConnection.create({
    data: { userId, clientName: 'Sound desk', os: 'windows', arch: 'x64', obsVersion: '32.2.2', pluginVersion: '1.0.0', accessTokenHash: sha256(accessToken), accessExpiresAt: new Date(Date.now() + 3600_000) },
  });
  return { ...c, accessToken };
}
const call = async (method: 'GET' | 'POST', url: string, token: string) => (await getApp()).inject({ method, url, headers: { authorization: `Bearer ${token}` } });

async function song(title: string, data: { status: 'APPROVED' | 'PENDING' | 'REMOVED'; contributorId?: string }) {
  return db().song.create({ data: { title, author: 'Test author', credits: 'Test credits', language: 'English', rights: 'PUBLIC_DOMAIN', rightsAttested: true, ...data, stanzas: { create: [{ ordinal: 0, label: 'Verse 1', text: 'A line' }] } } });
}

describeDb('OBS dock catalogue', () => {
  it('searches approved songs only, even the church’s own pending ones, without lyrics', async () => {
    const { user } = await signup();
    const { accessToken } = await connection(user.id);
    const word = `Zzq${randomToken(5).replace(/[^A-Za-z0-9]/g, 'x')}`;
    const ok = await song(`${word} approved`, { status: 'APPROVED' });
    await song(`${word} pending`, { status: 'PENDING', contributorId: user.id });
    await song(`${word} removed`, { status: 'REMOVED' });
    const res = await call('GET', `/v1/obs/songs?q=${word}`, accessToken);
    expect(json<{ items: object[] }>(res).items).toEqual([{ id: ok.id, title: ok.title, author: 'Test author', credits: 'Test credits', stanzas: 1, inSet: false }]);
    expect(res.body).not.toContain('A line');
    expect((await call('GET', `/v1/obs/songs?q=${word}`, 'x'.repeat(40))).statusCode).toBe(401);
    await db().song.deleteMany({ where: { title: { startsWith: word } } });
  });

  it('adds an approved song to the set once; pending and removed songs are refused', async () => {
    const { user } = await signup();
    const { accessToken } = await connection(user.id);
    const ok = await song('Set test', { status: 'APPROVED' });
    const own = await song('Set test pending', { status: 'PENDING', contributorId: user.id });
    for (let i = 0; i < 2; i++) expect((await call('POST', `/v1/obs/songs/${ok.id}/add-to-set`, accessToken)).statusCode).toBe(204);
    expect((await call('POST', `/v1/obs/songs/${own.id}/add-to-set`, accessToken)).statusCode).toBe(404);
    expect(await db().userSong.count({ where: { userId: user.id } })).toBe(1);
    expect((await db().song.findUniqueOrThrow({ where: { id: ok.id } })).usageCount).toBe(1);
    await db().song.deleteMany({ where: { id: { in: [ok.id, own.id] } } });
  });
});

describeDb('OBS data lifecycle', () => {
  it('cleanup removes expired codes, expired refresh tokens and old diagnostics, and keeps the rest', async () => {
    const { user } = await signup();
    const c = await connection(user.id);
    const days = (n: number) => new Date(Date.now() + n * 86_400_000);
    const auth = (expiresAt: Date) => db().obsDeviceAuthorization.create({ data: { deviceCodeHash: randomToken(), userCodeHash: randomToken(), clientName: 'x', os: 'linux', arch: 'x64', obsVersion: '32.0.0', pluginVersion: '1.0.0', intervalSeconds: 5, expiresAt } });
    const refresh = (expiresAt: Date, usedAt: Date | null) => db().obsRefreshToken.create({ data: { connectionId: c.id, tokenHash: randomToken(), expiresAt, usedAt } });
    const gone = { auth: await auth(days(-2)), refresh: await refresh(days(-1), null) };
    // a used token stays until it expires, so reuse can still be detected
    const kept = { auth: await auth(days(1)), refresh: await refresh(days(1), new Date()) };
    const oldEvent = await db().obsAuditEvent.create({ data: { kind: 'test', at: days(-91) } });
    const newEvent = await db().obsAuditEvent.create({ data: { kind: 'test' } });

    await processorFor('obs-cleanup')!({});
    expect(await db().obsDeviceAuthorization.findMany({ where: { id: { in: [gone.auth.id, kept.auth.id] } }, select: { id: true } })).toEqual([{ id: kept.auth.id }]);
    expect(await db().obsRefreshToken.findMany({ where: { connectionId: c.id }, select: { id: true } })).toEqual([{ id: kept.refresh.id }]);
    expect(await db().obsAuditEvent.findMany({ where: { id: { in: [oldEvent.id, newEvent.id] } }, select: { id: true } })).toEqual([{ id: newEvent.id }]);
  });

  it('data export lists OBS connections, without token hashes', async () => {
    const { user } = await signup();
    const c = await connection(user.id);
    const exp = await db().dataExport.create({ data: { userId: user.id } });
    await processorFor('data-export')!({ exportId: exp.id });
    const done = await db().dataExport.findUniqueOrThrow({ where: { id: exp.id } });
    const key = Object.values(done).find((v): v is string => typeof v === 'string' && v.endsWith('.zip'))!;
    const zip = await JSZip.loadAsync(await storage().get(key));
    const text = (await Promise.all(Object.values(zip.files).map((f) => f.async('string')))).join('\n');
    expect(text).toContain('Sound desk');
    expect(text).not.toContain(c.accessTokenHash);
  });

  it('confirming account deletion signs OBS out at once, and the job deletes OBS records', async () => {
    const { client, user, email } = await signup();
    const c = await connection(user.id);
    await db().obsAuditEvent.create({ data: { kind: 'test', userId: user.id, connectionId: c.id } });
    await client.req('POST', '/v1/data/delete/start');
    expect((await client.req('POST', '/v1/data/delete/confirm', { code: lastCode(email), confirm: true })).statusCode).toBe(202);
    expect((await call('GET', '/v1/obs/sessions/current', c.accessToken)).statusCode).toBe(401);
    await expect.poll(async () => (await db().deletionRequest.findFirstOrThrow({ where: { userId: user.id } })).status, { timeout: 5000 }).toBe('COMPLETED');
    expect(await db().obsConnection.count({ where: { userId: user.id } })).toBe(0);
    expect(await db().obsAuditEvent.count({ where: { userId: user.id } })).toBe(0);
  });
});
