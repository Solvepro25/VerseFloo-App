/** OBS device authorization, tokens, revocation, releases and admin, through the real HTTP API and PostgreSQL. */
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../src/lib/db.js';
import { loggerOptions } from '../../src/lib/logger.js';
import { adminClient, Client, describeDb, getApp, json, lastCode, signup } from '../helpers.js';

const CLIENT = { clientName: 'Sound desk PC', os: 'windows', osVersion: '11', arch: 'x64', obsVersion: '32.2.2', pluginVersion: '1.0.0' };
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

type Started = { deviceCode: string; userCode: string; verificationUri: string; verificationUriComplete: string; expiresIn: number; interval: number };
type Tokens = { accessToken: string; refreshToken: string; expiresIn: number; connectionId: string };

async function call(method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown, token?: string) {
  const app = await getApp();
  return app.inject({ method, url, ...(body !== undefined ? { payload: body as object } : {}), headers: token ? { authorization: `Bearer ${token}` } : {} });
}
const start = async (over: Partial<typeof CLIENT> = {}) => json<Started>(await call('POST', '/v1/obs/device-authorization', { ...CLIENT, ...over }));
const poll = (deviceCode: string) => call('POST', '/v1/obs/device-token', { grantType: DEVICE_GRANT, deviceCode });
const refresh = (refreshToken: string) => call('POST', '/v1/obs/device-token', { grantType: 'refresh_token', refreshToken });
const codeOf = (r: { json: () => unknown }) => (r.json() as { error: { code: string } }).error.code;
/** Let the polling interval pass without waiting for it. */
const skipInterval = () => db().obsDeviceAuthorization.updateMany({ data: { lastPolledAt: null } });

async function connectObs(client: Client): Promise<Tokens> {
  const s = await start();
  const ok = await client.req('POST', '/v1/obs/device-authorization/approve', { userCode: s.userCode });
  if (ok.statusCode !== 200) throw new Error(`approve ${ok.statusCode} ${ok.body}`);
  const r = await poll(s.deviceCode);
  if (r.statusCode !== 200) throw new Error(`token ${r.statusCode} ${r.body}`);
  return json<Tokens>(r);
}
const current = (token: string) => call('GET', '/v1/obs/sessions/current', undefined, token);

beforeEach(async () => {
  if (!process.env.TEST_DATABASE_URL) return;
  await db().obsReleaseMetadata.deleteMany();
  await db().obsReleasePolicy.deleteMany();
});

describeDb('OBS device authorization', () => {
  it('pending → approved → tokens; only hashes are stored; a used code cannot be replayed', async () => {
    const { client, user } = await signup();
    const s = await start();
    expect(s.userCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(s.verificationUri).toBe('http://localhost:3001/integrations/obs/authorize');
    expect(s.verificationUriComplete).toBe(`${s.verificationUri}?code=${s.userCode}`);
    expect(s).toMatchObject({ expiresIn: 600, interval: 5 });

    expect(codeOf(await poll(s.deviceCode))).toBe('authorization_pending');
    const seen = await client.req('GET', `/v1/obs/device-authorization/status?userCode=${s.userCode}`);
    expect(json(seen)).toMatchObject({ status: 'pending', clientName: 'Sound desk PC', os: 'windows', obsVersion: '32.2.2', pluginVersion: '1.0.0' });
    expect((await client.req('POST', '/v1/obs/device-authorization/approve', { userCode: s.userCode.toLowerCase() })).statusCode).toBe(200);

    await skipInterval();
    const res = await poll(s.deviceCode);
    expect(res.statusCode).toBe(200);
    const t = json<Tokens>(res);
    const rows = JSON.stringify([await db().obsConnection.findMany({ where: { userId: user.id }, include: { refreshTokens: true } }), await db().obsDeviceAuthorization.findMany({ where: { userId: user.id } })]);
    for (const secret of [s.deviceCode, s.userCode, s.userCode.replace('-', ''), t.accessToken, t.refreshToken]) expect(rows).not.toContain(secret);
    expect((await current(t.accessToken)).statusCode).toBe(200);

    await skipInterval();
    expect(codeOf(await poll(s.deviceCode))).toBe('invalid_grant');
    const actions = (await db().auditLog.findMany({ where: { targetType: 'ObsConnection', targetId: t.connectionId } })).map((a) => a.action);
    expect(actions).toContain('obs.connected');
  });

  it('two polls at the same moment issue tokens only once', async () => {
    const { client, user } = await signup();
    const s = await start();
    await client.req('POST', '/v1/obs/device-authorization/approve', { userCode: s.userCode });
    const codes = (await Promise.all([poll(s.deviceCode), poll(s.deviceCode)])).map((r) => r.statusCode);
    expect(codes.filter((c) => c === 200)).toHaveLength(1);
    expect(await db().obsConnection.count({ where: { userId: user.id } })).toBe(1);
  });

  it('polling too fast returns slow_down and lengthens the interval', async () => {
    const s = await start();
    expect(codeOf(await poll(s.deviceCode))).toBe('authorization_pending');
    const fast = await poll(s.deviceCode);
    expect(fast.statusCode).toBe(400);
    expect(fast.json()).toMatchObject({ error: { code: 'slow_down', details: { interval: 10 } } });
  });

  it('denied and expired requests never issue tokens; a decision cannot be changed', async () => {
    const { client } = await signup();
    const denied = await start();
    expect((await client.req('POST', '/v1/obs/device-authorization/deny', { userCode: denied.userCode })).statusCode).toBe(200);
    expect(codeOf(await poll(denied.deviceCode))).toBe('access_denied');
    expect((await client.req('POST', '/v1/obs/device-authorization/approve', { userCode: denied.userCode })).statusCode).toBe(409);

    const old = await start();
    await client.req('POST', '/v1/obs/device-authorization/approve', { userCode: old.userCode });
    await db().obsDeviceAuthorization.updateMany({ where: { status: 'APPROVED' }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(codeOf(await poll(old.deviceCode))).toBe('expired_token');
    expect(codeOf(await poll('not-a-real-device-code-not-a-real-device-code'))).toBe('invalid_grant');
  });

  it('approval needs a signed-in user on the active device and a CSRF token', async () => {
    const { client, email } = await signup();
    const s = await start();
    expect((await new Client().req('POST', '/v1/obs/device-authorization/approve', { userCode: s.userCode })).statusCode).toBe(401);
    expect((await client.req('POST', '/v1/obs/device-authorization/approve', { userCode: s.userCode }, { 'x-csrf-token': 'wrong' })).statusCode).toBe(403);
    const other = new Client();
    await other.req('POST', '/v1/auth/login/start', { email });
    await other.req('POST', '/v1/auth/login/verify', { email, code: lastCode(email), deviceId: other.deviceId });
    expect((await other.req('POST', '/v1/obs/device-authorization/approve', { userCode: s.userCode })).statusCode).toBe(409);
    expect(codeOf(await poll(s.deviceCode))).toBe('authorization_pending');
  });

  it('limits authorised connections per account', async () => {
    const { client } = await signup();
    for (let i = 0; i < 5; i++) await connectObs(client);
    const s = await start();
    const res = await client.req('POST', '/v1/obs/device-authorization/approve', { userCode: s.userCode });
    expect(res.statusCode).toBe(409);
    expect(codeOf(res)).toBe('obs_connection_limit');
  });
});

describeDb('OBS tokens and revocation', () => {
  it('refresh rotates both tokens; reusing an old refresh token revokes the connection', async () => {
    const { client } = await signup();
    const t1 = await connectObs(client);
    const t2 = json<Tokens>(await refresh(t1.refreshToken));
    expect(t2.refreshToken).not.toBe(t1.refreshToken);
    expect((await current(t1.accessToken)).statusCode).toBe(401);
    expect((await current(t2.accessToken)).statusCode).toBe(200);

    expect(codeOf(await refresh(t1.refreshToken))).toBe('invalid_grant');
    expect((await current(t2.accessToken)).statusCode).toBe(401);
    expect((await refresh(t2.refreshToken)).statusCode).toBe(400);
    const row = await db().obsConnection.findUniqueOrThrow({ where: { id: t1.connectionId } });
    expect(row).toMatchObject({ status: 'REVOKED', revokedReason: 'refresh-reuse' });
    expect(await db().auditLog.count({ where: { targetId: t1.connectionId, action: 'obs.refresh_reuse' } })).toBe(1);
  });

  describe('when the reply to a refresh is lost', () => {
    const KEY = 'k'.repeat(43);
    const refreshWith = (refreshToken: string, rotationKey?: string) => call('POST', '/v1/obs/device-token', { grantType: 'refresh_token', refreshToken, ...(rotationKey ? { rotationKey } : {}) });
    const status = async (id: string) => (await db().obsConnection.findUniqueOrThrow({ where: { id } })).status;

    it('the same token and key get the same new refresh token, and the plugin stays signed in', async () => {
      const { client } = await signup();
      const t1 = await connectObs(client);
      const lost = json<Tokens>(await refreshWith(t1.refreshToken, KEY)); // the plugin never sees this reply
      const retry = await refreshWith(t1.refreshToken, KEY);
      expect(retry.statusCode).toBe(200);
      const t2 = json<Tokens>(retry);
      expect(t2.refreshToken).toBe(lost.refreshToken);
      expect(t2.accessToken).not.toBe(lost.accessToken);
      expect((await current(lost.accessToken)).statusCode).toBe(401);
      expect((await current(t2.accessToken)).statusCode).toBe(200);
      expect(await db().obsRefreshToken.count({ where: { connectionId: t1.connectionId } })).toBe(2);
      // the new token works normally, and neither the key nor the tokens are stored
      expect((await refreshWith(t2.refreshToken, 'n'.repeat(43))).statusCode).toBe(200);
      const rows = JSON.stringify(await db().obsConnection.findUnique({ where: { id: t1.connectionId }, include: { refreshTokens: true } }));
      for (const secret of [KEY, t1.refreshToken, t2.refreshToken]) expect(rows).not.toContain(secret);
    });

    it.each([
      ['no key', undefined],
      ['a different key', 'x'.repeat(43)],
    ])('a used token with %s is still treated as theft', async (_name, key) => {
      const { client } = await signup();
      const t1 = await connectObs(client);
      await refreshWith(t1.refreshToken, KEY);
      expect(codeOf(await refreshWith(t1.refreshToken, key))).toBe('invalid_grant');
      expect(await status(t1.connectionId)).toBe('REVOKED');
    });

    it('a key cannot rescue a token that was first used without one', async () => {
      const { client } = await signup();
      const t1 = await connectObs(client);
      await refreshWith(t1.refreshToken);
      expect(codeOf(await refreshWith(t1.refreshToken, KEY))).toBe('invalid_grant');
      expect(await status(t1.connectionId)).toBe('REVOKED');
    });

    it('once the new token has been used, retrying with the old one is theft, even with the right key', async () => {
      const { client } = await signup();
      const t1 = await connectObs(client);
      const t2 = json<Tokens>(await refreshWith(t1.refreshToken, KEY));
      expect((await refreshWith(t2.refreshToken, 'n'.repeat(43))).statusCode).toBe(200);
      expect(codeOf(await refreshWith(t1.refreshToken, KEY))).toBe('invalid_grant');
      expect(await status(t1.connectionId)).toBe('REVOKED');
    });

    it('the same request sent twice at once works both times, and creates one new refresh token', async () => {
      const { client } = await signup();
      const t1 = await connectObs(client);
      const replies = await Promise.all([refreshWith(t1.refreshToken, KEY), refreshWith(t1.refreshToken, KEY)]);
      expect(replies.map((r) => r.statusCode)).toEqual([200, 200]);
      expect(new Set(replies.map((r) => json<Tokens>(r).refreshToken)).size).toBe(1);
      expect(await status(t1.connectionId)).toBe('ACTIVE');
      expect(await db().obsRefreshToken.count({ where: { connectionId: t1.connectionId } })).toBe(2);
    });

    it('a revoked connection cannot be brought back, and weak keys are refused', async () => {
      const { client } = await signup();
      const t1 = await connectObs(client);
      expect((await refreshWith(t1.refreshToken, 'short')).statusCode).toBe(422);
      await refreshWith(t1.refreshToken, KEY);
      await client.req('DELETE', `/v1/obs/connections/${t1.connectionId}`);
      expect(codeOf(await refreshWith(t1.refreshToken, KEY))).toBe('invalid_grant');
      expect(await status(t1.connectionId)).toBe('REVOKED');
    });
  });

  it('expired access tokens are refused, and can be refreshed', async () => {
    const { client } = await signup();
    const t = await connectObs(client);
    await db().obsConnection.update({ where: { id: t.connectionId }, data: { accessExpiresAt: new Date(Date.now() - 1000) } });
    expect((await current(t.accessToken)).statusCode).toBe(401);
    expect((await refresh(t.refreshToken)).statusCode).toBe(200);
  });

  it('OBS tokens work only on OBS routes, and cookies do not work as OBS tokens', async () => {
    const { client } = await signup();
    const t = await connectObs(client);
    expect((await call('GET', '/v1/account', undefined, t.accessToken)).statusCode).toBe(401);
    expect((await call('GET', '/v1/obs/connections', undefined, t.accessToken)).statusCode).toBe(401);
    expect((await client.req('GET', '/v1/obs/sessions/current')).statusCode).toBe(401);
  });

  it('the owner lists and revokes connections; another church cannot', async () => {
    const a = await signup();
    const b = await signup();
    const t = await connectObs(a.client);
    const list = json<{ items: Array<Record<string, unknown>> }>(await a.client.req('GET', '/v1/obs/connections')).items;
    expect(list).toEqual([expect.objectContaining({ id: t.connectionId, clientName: 'Sound desk PC', os: 'windows', online: false })]);
    expect(JSON.stringify(list)).not.toMatch(/token|hash/i);

    expect((await b.client.req('DELETE', `/v1/obs/connections/${t.connectionId}`)).statusCode).toBe(404);
    expect((await current(t.accessToken)).statusCode).toBe(200);
    expect((await a.client.req('DELETE', `/v1/obs/connections/${t.connectionId}`)).statusCode).toBe(204);
    expect((await current(t.accessToken)).statusCode).toBe(401);
    expect((await refresh(t.refreshToken)).statusCode).toBe(400);
    expect(await db().auditLog.count({ where: { targetId: t.connectionId, action: 'obs.revoked', actorType: 'USER' } })).toBe(1);
  });

  it('disconnect all revokes every connection; the plugin can revoke itself, even twice', async () => {
    const { client } = await signup();
    const [t1, t2, t3] = [await connectObs(client), await connectObs(client), await connectObs(client)];
    expect((await call('POST', '/v1/obs/revoke', { token: t1.refreshToken })).statusCode).toBe(204);
    expect((await call('POST', '/v1/obs/revoke', { token: t1.refreshToken })).statusCode).toBe(204);
    expect((await current(t1.accessToken)).statusCode).toBe(401);
    expect((await current(t2.accessToken)).statusCode).toBe(200);
    expect((await client.req('DELETE', '/v1/obs/connections')).statusCode).toBe(204);
    for (const t of [t2, t3]) expect((await current(t.accessToken)).statusCode).toBe(401);
  });

  it('suspending the account or resetting its device revokes its OBS connections', async () => {
    const { client: admin } = await adminClient('SUPER');
    for (const body of [{ type: 'suspend', reason: 'Chargeback review' }, { type: 'reset-device' }]) {
      const { client, user } = await signup();
      const t = await connectObs(client);
      expect((await admin.req('POST', `/v1/admin/customers/${user.id}/actions`, body)).statusCode).toBe(200);
      expect((await current(t.accessToken)).statusCode).toBe(401);
      expect((await refresh(t.refreshToken)).statusCode).toBe(400);
    }
  });

  it('log redaction covers the new token fields', () => {
    const paths = (loggerOptions().redact as { paths: string[] }).paths;
    expect(paths).toEqual(expect.arrayContaining(['*.deviceCode', '*.userCode', '*.accessToken', '*.refreshToken', '*.resumeToken', '*.rotationKey']));
  });
});

describeDb('plugin versions and admin management', () => {
  const release = { version: '1.1.0', support: 'SUPPORTED', published: true, minObsVersion: '32.0.0', maxObsVersion: null, notes: 'Fixes', knownIssues: '', artifacts: [{ os: 'windows', arch: 'x64', url: 'https://versefloo.com/downloads/VerseFloo-OBS-Plugin-v1.1.0-Windows-x64.exe', sha256: 'a'.repeat(64), sizeBytes: 1000, signed: false }] };

  it('with no releases, says so and invents nothing', async () => {
    expect(json(await call('GET', '/v1/obs/releases/latest?os=windows&arch=x64'))).toEqual({ release: null });
    expect(json(await call('GET', '/v1/obs/releases/compatibility?pluginVersion=1.0.0&obsVersion=32.2.2'))).toMatchObject({ support: 'supported', obsSupported: null, latestVersion: null });
  });

  it('SUPER manages releases and policy; disabled versions cannot connect or refresh', async () => {
    const { client: admin } = await adminClient('SUPER');
    const { client } = await signup();
    const t = await connectObs(client);
    expect((await admin.req('POST', '/v1/admin/obs/releases', release)).statusCode).toBe(201);
    expect((await admin.req('POST', '/v1/admin/obs/releases', release)).statusCode).toBe(409);
    expect(json<{ release: { version: string } }>(await call('GET', '/v1/obs/releases/latest?os=windows&arch=x64&obsVersion=32.2.2')).release.version).toBe('1.1.0');
    expect(json(await call('GET', '/v1/obs/releases/latest?os=linux&arch=x64'))).toEqual({ release: null });
    expect(json(await call('GET', '/v1/obs/releases/latest?os=windows&arch=x64&obsVersion=31.1.2'))).toEqual({ release: null });

    expect((await admin.req('PUT', '/v1/admin/obs/policy', { minimumPluginVersion: '1.1.0', notice: 'Please update.' })).statusCode).toBe(200);
    expect(json(await call('GET', '/v1/obs/releases/compatibility?pluginVersion=1.0.0&obsVersion=32.2.2'))).toMatchObject({ support: 'disabled', minimumPluginVersion: '1.1.0', notice: 'Please update.', latestVersion: '1.1.0' });
    expect(codeOf(await call('POST', '/v1/obs/device-authorization', CLIENT))).toBe('plugin_version_unsupported');
    expect(codeOf(await refresh(t.refreshToken))).toBe('plugin_version_unsupported');
    const actions = (await db().auditLog.findMany({ where: { actorType: 'ADMIN', action: { startsWith: 'obs.' } } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['obs.release_created', 'obs.policy_updated']));
  });

  it('an updated plugin reports its new version when it refreshes, so a policy change does not strand it', async () => {
    const { client } = await signup();
    const t = await connectObs(client);
    await db().obsReleasePolicy.create({ data: { id: 1, minimumPluginVersion: '1.1.0' } });
    const r = await call('POST', '/v1/obs/device-token', { grantType: 'refresh_token', refreshToken: t.refreshToken, pluginVersion: '1.2.0', obsVersion: '33.0.3' });
    expect(r.statusCode).toBe(200);
    expect(await db().obsConnection.findUniqueOrThrow({ where: { id: t.connectionId } })).toMatchObject({ pluginVersion: '1.2.0', obsVersion: '33.0.3' });
  });

  it('release downloads must be HTTPS links on versefloo.com with a SHA-256 checksum', async () => {
    const { client: admin } = await adminClient('SUPER');
    const bad = (over: object) => admin.req('POST', '/v1/admin/obs/releases', { ...release, artifacts: [{ ...release.artifacts[0], ...over }] });
    for (const over of [{ url: 'http://versefloo.com/x.exe' }, { url: 'https://evil.example/x.exe' }, { url: 'https://versefloo.com.evil.example/x.exe' }, { sha256: 'abc' }]) expect((await bad(over)).statusCode).toBe(422);
  });

  it('SUPPORT can view and revoke connections, but not manage versions', async () => {
    const { client: support } = await adminClient('SUPPORT');
    const { client, user } = await signup();
    const t = await connectObs(client);
    const overview = json(await support.req('GET', '/v1/admin/obs/overview'));
    expect(overview).toMatchObject({ connections: expect.any(Number), online: expect.any(Number), pluginVersions: expect.any(Array), errors24h: expect.any(Array) });
    const found = json<{ items: Array<{ id: string; church: string }> }>(await support.req('GET', `/v1/admin/obs/connections?userId=${user.id}`));
    expect(found.items).toEqual([expect.objectContaining({ id: t.connectionId, church: 'Grace Chapel' })]);
    expect(JSON.stringify(found)).not.toMatch(/token|hash/i);
    expect((await support.req('GET', '/v1/admin/obs/events')).statusCode).toBe(200);
    expect((await support.req('GET', '/v1/admin/obs/releases')).statusCode).toBe(200);

    for (const [m, url, body] of [['POST', '/v1/admin/obs/releases', release], ['PUT', '/v1/admin/obs/policy', { minimumPluginVersion: null, notice: null }], ['PATCH', '/v1/admin/obs/releases/x', { support: 'DISABLED' }]] as const) {
      expect((await support.req(m, url, body)).statusCode).toBe(403);
    }
    expect((await support.req('POST', `/v1/admin/obs/connections/${t.connectionId}/revoke`, { reason: 'Lost laptop' })).statusCode).toBe(204);
    expect((await current(t.accessToken)).statusCode).toBe(401);
    expect(await db().auditLog.count({ where: { targetId: t.connectionId, action: 'obs.revoked', actorType: 'ADMIN' } })).toBe(1);
    expect((await client.req('GET', '/v1/admin/obs/overview')).statusCode).toBe(401);
  });

  it('SUPER can deprecate or disable one version', async () => {
    const { client: admin } = await adminClient('SUPER');
    const created = json<{ id: string }>(await admin.req('POST', '/v1/admin/obs/releases', release));
    const support = async () => json<{ support: string }>(await call('GET', '/v1/obs/releases/compatibility?pluginVersion=1.1.0&obsVersion=32.0.0')).support;
    expect((await admin.req('PATCH', `/v1/admin/obs/releases/${created.id}`, { support: 'DEPRECATED' })).statusCode).toBe(200);
    expect(await support()).toBe('deprecated');
    await admin.req('PATCH', `/v1/admin/obs/releases/${created.id}`, { support: 'DISABLED' });
    expect(await support()).toBe('disabled');
    expect(json(await call('GET', '/v1/obs/releases/latest?os=windows&arch=x64'))).toEqual({ release: null });
  });
});
