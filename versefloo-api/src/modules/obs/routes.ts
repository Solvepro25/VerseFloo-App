/** /v1/obs/*: sign-in, connections, releases and live-session access for the OBS plugin. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { IdParams, route } from '../../http/route.js';
import { db } from '../../lib/db.js';
import { AppError, errors } from '../../lib/errors.js';
import { dispatch, SessionError } from '../../live/link.js';
import { getPresentationState } from '../../realtime/bus.js';
import { addSongToSet, searchApprovedSongs } from '../../services/songs.js';
import { authorizationStatus, decideAuthorization, exchangeDeviceCode, refreshTokens, revokeByToken, startAuthorization } from './auth.js';
import { ConnectionView, listConnections, revokeConnections } from './connections.js';
import { ClientInfo, Version } from './devices.js';
import { compatibility, Compatibility, CompatibilityQuery, latestRelease, LatestQuery, PublicRelease } from './releases.js';
import { joinCurrent, leaveSession, resumeSession, type Joined } from './sessions.js';

const tags = ['obs'];
const Secret = z.string().min(20).max(100);
const UserCode = z.string().min(8).max(20);
const perMinute = (max: number) => ({ max, timeWindow: '1 minute' });

const TokenRequest = z.discriminatedUnion('grantType', [
  z.object({ grantType: z.literal('urn:ietf:params:oauth:grant-type:device_code'), deviceCode: Secret }),
  z.object({ grantType: z.literal('refresh_token'), refreshToken: Secret, rotationKey: z.string().regex(/^[A-Za-z0-9_-]{43,100}$/, 'Use at least 32 random bytes, in base64url').optional(), pluginVersion: Version.optional(), obsVersion: Version.optional() }),
]);
const TokenReply = z.object({ tokenType: z.literal('Bearer'), accessToken: z.string(), refreshToken: z.string(), expiresIn: z.number(), connectionId: z.string() });
const Decision = z.object({ status: z.enum(['approved', 'denied']) });

const State = z.object({
  sessionId: z.string(),
  version: z.number(),
  sequence: z.number(),
  item: z.looseObject({ type: z.enum(['scripture', 'lyrics', 'waiting']) }),
  bibleCode: z.string(),
  mode: z.enum(['auto', 'manual']),
  appearance: z.record(z.string(), z.unknown()).nullable(),
  listening: z.boolean(),
  provider: z.string().nullable(),
  backup: z.boolean(),
  audioPublisher: z.object({ clientId: z.string(), kind: z.enum(['console', 'obs']), label: z.string() }).nullable(),
});
const JoinReply = z.object({ state: State, resumeToken: z.string() });

async function sessionReply(get: () => Promise<Joined | null>): Promise<Joined> {
  const joined = await get().catch((e: unknown) => {
    throw e instanceof SessionError ? new AppError('payment_required', e.message) : e;
  });
  if (!joined) throw errors.notFound('Live session');
  return joined;
}

const SongRow = z.object({ id: z.string(), title: z.string(), author: z.string(), credits: z.string().nullable(), stanzas: z.number(), inSet: z.boolean() });

export function obsRoutes(app: FastifyInstance) {
  /* sign-in, called by the plugin */
  route(
    app,
    {
      method: 'POST',
      url: '/v1/obs/device-authorization',
      auth: 'public',
      tags,
      summary: 'Start OBS sign-in: returns a device code, a user code and the approval page',
      body: ClientInfo,
      response: z.object({ deviceCode: z.string(), userCode: z.string(), verificationUri: z.string(), verificationUriComplete: z.string(), expiresIn: z.number(), interval: z.number() }),
      rateLimit: perMinute(10),
    },
    ({ body }) => startAuthorization(body),
  );

  route(
    app,
    { method: 'POST', url: '/v1/obs/device-token', auth: 'public', tags, summary: 'Poll for tokens after approval, or rotate tokens with a refresh token', body: TokenRequest, response: TokenReply, rateLimit: perMinute(60) },
    ({ body }) => (body.grantType === 'refresh_token' ? refreshTokens(body.refreshToken, body) : exchangeDeviceCode(body.deviceCode)),
  );

  route(app, { method: 'POST', url: '/v1/obs/revoke', auth: 'public', tags, summary: 'Disconnect: revoke the connection that owns this token', body: z.object({ token: Secret }), rateLimit: perMinute(30) }, ({ body }) =>
    revokeByToken(body.token),
  );

  /* approval page, used by the signed-in church */
  route(
    app,
    {
      method: 'GET',
      url: '/v1/obs/device-authorization/status',
      auth: 'user',
      tags,
      summary: 'Details of an OBS sign-in request, for the approval page',
      query: z.object({ userCode: UserCode }),
      response: z.object({
        status: z.enum(['pending', 'approved', 'denied', 'expired']),
        clientName: z.string(),
        os: z.string(),
        osVersion: z.string().nullable(),
        arch: z.string(),
        obsVersion: z.string(),
        pluginVersion: z.string(),
        requestedAt: z.string(),
        expiresAt: z.string(),
      }),
      rateLimit: perMinute(30),
    },
    ({ user, query }) => authorizationStatus(user, query.userCode),
  );

  for (const [action, decision] of [
    ['approve', 'APPROVED'],
    ['deny', 'DENIED'],
  ] as const) {
    route(
      app,
      { method: 'POST', url: `/v1/obs/device-authorization/${action}`, auth: 'user', tags, summary: `${action === 'approve' ? 'Approve' : 'Deny'} an OBS sign-in request`, body: z.object({ userCode: UserCode }), response: Decision, rateLimit: perMinute(20) },
      ({ user, body }) => decideAuthorization(user, body.userCode, decision),
    );
  }

  /* connections, managed by the church */
  route(app, { method: 'GET', url: '/v1/obs/connections', auth: 'user', tags, summary: 'Connected OBS installations', response: z.object({ items: z.array(ConnectionView), limit: z.number() }) }, async ({ user }) => ({
    items: await listConnections(user.id),
    limit: env().OBS_MAX_CONNECTIONS,
  }));

  route(app, { method: 'DELETE', url: '/v1/obs/connections/:id', auth: 'user', tags, summary: 'Disconnect one OBS installation', params: IdParams }, async ({ user, params }) => {
    const n = await revokeConnections({ id: params.id, userId: user.id }, 'revoked-by-owner', { actorType: 'USER', actorId: user.id, actorLabel: user.email });
    if (n === 0) throw errors.notFound('OBS connection');
  });

  route(app, { method: 'DELETE', url: '/v1/obs/connections', auth: 'user', tags, summary: 'Disconnect every OBS installation' }, async ({ user }) => {
    await revokeConnections({ userId: user.id }, 'revoked-by-owner', { actorType: 'USER', actorId: user.id, actorLabel: user.email });
  });

  /* releases (public: they list only published metadata) */
  route(app, { method: 'GET', url: '/v1/obs/releases/latest', auth: 'public', tags, summary: 'Latest compatible plugin release, or null', query: LatestQuery, response: z.object({ release: PublicRelease.nullable() }) }, async ({ query }) => ({
    release: await latestRelease(query),
  }));

  route(app, { method: 'GET', url: '/v1/obs/releases/compatibility', auth: 'public', tags, summary: 'Whether a plugin and OBS version are supported', query: CompatibilityQuery, response: Compatibility }, ({ query }) =>
    compatibility(query, `${env().PUBLIC_APP_URL}/obs`),
  );

  /* catalogue for the dock: approved songs only, and no lyrics (they reach OBS only when shown or followed) */
  route(
    app,
    { method: 'GET', url: '/v1/obs/songs', auth: 'obs', tags, summary: 'Search approved songs for the dock', query: z.object({ q: z.string().trim().max(100).default('') }), response: z.object({ items: z.array(SongRow) }), rateLimit: perMinute(60) },
    async ({ obs, query }) => ({ items: await searchApprovedSongs(obs.userId, query.q) }),
  );

  route(app, { method: 'POST', url: '/v1/obs/songs/:id/add-to-set', auth: 'obs', tags, summary: "Add an approved song to the church's set", params: IdParams }, async ({ obs, params }) => {
    if (!(await db().song.findFirst({ where: { id: params.id, status: 'APPROVED' }, select: { id: true } }))) throw errors.notFound('Song');
    await addSongToSet(obs.userId, params.id);
  });

  /* live session access for the plugin (the socket in docs/LIVE_PROTOCOL.md carries live updates) */
  route(app, { method: 'GET', url: '/v1/obs/sessions/current', auth: 'obs', tags, summary: "The church's current live session, or null", response: z.object({ state: State.nullable() }) }, async ({ obs }) => ({
    state: await getPresentationState(obs.userId),
  }));

  route(app, { method: 'POST', url: '/v1/obs/sessions/join', auth: 'obs', tags, summary: 'Join the current live session and get a resume token', response: JoinReply }, ({ obs }) => sessionReply(() => joinCurrent(obs)));

  route(
    app,
    { method: 'POST', url: '/v1/obs/sessions/resume', auth: 'obs', tags, summary: 'Rejoin the same live session after a reconnect (single-use token)', body: z.object({ resumeToken: Secret }), response: JoinReply },
    ({ obs, body }) => sessionReply(() => resumeSession(obs, body.resumeToken)),
  );

  route(app, { method: 'POST', url: '/v1/obs/sessions/leave', auth: 'obs', tags, summary: 'Leave the live session' }, async ({ obs }) => {
    const live = await getPresentationState(obs.userId);
    if (live) await dispatch(live.sessionId, { clientId: `obs:${obs.connectionId}`, kind: 'obs', label: obs.clientName }, null, { type: 'leave', explicit: true }, 5000);
    await leaveSession(obs);
  });
}
