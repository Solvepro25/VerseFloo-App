/**
 * WebSocket endpoints:
 *  GET /v1/live/ws      console (session cookie, allowed Origin, active device), or an OBS
 *                       connection (Authorization: Bearer, no Origin)
 *  GET /v1/audience/ws  read-only projector screen, authorised by the unguessable audience token
 * Plus audience-link management (GET /v1/audience-link, POST /v1/audience-link/reset).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import { env } from '../config/env.js';
import { SerialQueue } from '../domain/commands.js';
import type { Support } from '../domain/obs-releases.js';
import type { UserCtx } from '../http/context.js';
import { reportError } from '../integrations/errors/index.js';
import { audit } from '../lib/audit.js';
import { decrypt, encrypt, randomToken, sha256 } from '../lib/crypto.js';
import { db } from '../lib/db.js';
import { redis } from '../lib/redis.js';
import { channels, getAudienceState, getPresentationState, publish, subscribe } from '../realtime/bus.js';
import { route } from '../http/route.js';
import { AudienceLink } from '../http/schemas.js';
import { resolveUser } from '../http/sessions.js';
import { resolveObs } from '../modules/obs/auth.js';
import { recordObsEvent } from '../modules/obs/connections.js';
import { connectionSupport } from '../modules/obs/releases.js';
import { AppError } from '../lib/errors.js';
import { dispatch, type Inbound, type Member, type Outbound, type Snapshot } from './link.js';
import { serveObs } from './obs-gateway.js';
import { ClientMessage } from './protocol.js';
import { consoleReplies, LiveSession, SessionError, sessions, toCommand } from './session.js';

function originAllowed(req: FastifyRequest): boolean {
  const origin = req.headers.origin;
  if (!origin) return env().NODE_ENV !== 'production'; // non-browser clients only outside production
  const allowed = new Set([...env().CORS_ALLOWED_ORIGINS, env().PUBLIC_CUSTOMER_APP_URL]);
  return allowed.has(origin);
}

/** Audience token: 192 bits, URL-safe; shown as a link, stored hashed + encrypted. */
async function ensureLink(userId: string, rotate = false) {
  const existing = await db().audienceLink.findUnique({ where: { userId } });
  if (existing && !rotate) return decrypt(existing.tokenEnc);
  const token = randomToken(24);
  await db().audienceLink.upsert({
    where: { userId },
    create: { userId, tokenHash: sha256(token), tokenEnc: encrypt(token) },
    update: { tokenHash: sha256(token), tokenEnc: encrypt(token), rotatedAt: new Date() },
  });
  return token;
}

function linkView(token: string) {
  const ws = env().API_URL.replace(/^http/, 'ws');
  return { code: token, url: `${env().PUBLIC_CUSTOMER_APP_URL}/present/${token}`, wsUrl: `${ws}/v1/audience/ws?token=${token}` };
}

declare module 'fastify' {
  interface FastifyRequest {
    obsSupport?: Support;
  }
}

const CommandId = z.object({ commandId: z.string().min(1).max(64) });

/** A console that joined a session started by OBS. It may be on a different API instance from the owner. */
type JoinedConsole = { sessionId: string; member: Member; sampleRate: number; off: () => Promise<void> };

function serveConsole(socket: WebSocket, user: UserCtx) {
  let session: LiveSession | null = null;
  let joined: JoinedConsole | null = null;
  let closed = false;
  let alive = true;
  let stopWatching: (() => Promise<void>) | null = null;
  const inbox = new SerialQueue();
  const send = (m: unknown) => socket.readyState === 1 && socket.send(JSON.stringify(m));

  const leave = async () => {
    const j = joined;
    joined = null;
    if (!j) return;
    await j.off();
    await dispatch(j.sessionId, j.member, null, { type: 'leave', explicit: false }, 5000);
  };

  /** Join the church's running session. False when there is none, or its owner is gone. */
  const join = async (msg: { resumeToken?: string | undefined; sampleRate?: number | undefined }): Promise<boolean> => {
    const live = await getPresentationState(user.id);
    if (!live) return false;
    const member: Member = { clientId: `console:${randomToken(9)}`, kind: 'console', label: 'the web console' };
    // subscribe first and hold messages, so nothing is lost between the snapshot and the first event
    let held: unknown[] | null = [];
    const deliver = (m: unknown) => {
      send(m);
      const { type, state } = m as { type?: string; state?: string };
      if (type === 'listening.state' && state === 'stopped') {
        const j = joined;
        joined = null;
        void j?.off();
      }
    };
    const offLive = await subscribe(channels.live(user.id), (raw) => {
      const m = raw as Outbound;
      if (m.t !== 'console') return;
      if (held) held.push(m.message);
      else if (joined) deliver(m.message);
    });
    const offControl = await subscribe(channels.control(user.id), (raw) => {
      const m = raw as { type: string; deviceId?: string | null; reason?: string };
      if (m.type === 'audience.presence') send(m);
      if (m.type === 'force_logout' && (m.deviceId === null || m.deviceId === user.deviceId)) {
        send({ type: 'force_logout', reason: m.reason ?? 'signed-out' });
        socket.close(4001, 'force_logout');
      }
    });
    const off = async () => {
      await offLive();
      await offControl();
    };
    const r = await dispatch(live.sessionId, member, null, { type: 'join', resumeToken: msg.resumeToken }, 5000).catch(async (e: unknown) => {
      await off();
      throw e;
    });
    if (!r.ok || !r.snapshot) {
      await off();
      if (!r.ok && r.code === 'session_active') throw new SessionError(r.code, r.message);
      return false;
    }
    const snap: Snapshot = r.snapshot;
    joined = { sessionId: live.sessionId, member: { ...member, clientId: snap.clientId }, sampleRate: msg.sampleRate ?? env().LIVE_SAMPLE_RATE, off };
    const { state } = snap;
    send({ type: 'session.started', sessionId: state.sessionId, resumeToken: snap.resumeToken ?? '', mode: state.mode, provider: state.provider ?? 'none', resumed: Boolean(msg.resumeToken), clientId: snap.clientId });
    send({ type: 'listening.state', state: !state.listening ? 'paused' : state.provider ? 'listening' : 'reconnecting', provider: state.provider, backup: state.backup });
    send({ type: 'presentation.state', snapshot: true, state });
    send({ type: 'suggestions', items: snap.suggestions });
    send({ type: 'song.following', follow: snap.song });
    send({ type: 'audience.presence', screens: snap.screens });
    send({ type: 'obs.presence', clients: snap.obsClients });
    const waiting = held;
    held = null;
    for (const m of waiting) {
      const update = m as { type: string; state?: { sequence?: number } };
      if (update.type === 'presentation.state' && (update.state?.sequence ?? 0) <= state.sequence) continue;
      deliver(m);
    }
    return true;
  };

  const command = async (j: JoinedConsole, msg: ClientMessage, commandId: string | null) => {
    const c = toCommand(msg, j.sampleRate);
    if (!c) return;
    for (const m of consoleReplies(await dispatch(j.sessionId, j.member, commandId, c), commandId)) send(m);
  };

  const onAudio = (pcm: Buffer) => {
    if (session) return void session.audio(session.consoleMember.clientId, pcm);
    if (!joined || pcm.length > env().LIVE_MAX_FRAME_BYTES) return;
    const local = sessions.get(joined.sessionId);
    if (local) return void local.audio(joined.member.clientId, pcm);
    const relay: Inbound = { t: 'audio', from: joined.member.clientId, data: pcm.toString('base64') };
    void publish(channels.liveIn(joined.sessionId), relay).catch(() => undefined);
  };

  const onStart = async (msg: Extract<ClientMessage, { type: 'session.start' }>) => {
    if ((session && !session.ended) || joined) throw new SessionError('session_active', 'Session already started');
    session = null;
    const resumed = msg.resumeToken ? LiveSession.resume(msg.resumeToken, user.id) : null;
    if (!resumed && (await join(msg))) {
      if (msg.listen && joined) await command(joined, { type: 'session.listen', on: true, takeover: false }, null);
      return;
    }
    session = resumed ?? (await LiveSession.start(user, msg));
    session.attach(socket, Boolean(resumed));
  };

  /** Join quietly. Nothing live, or another console in control, is normal while watching. */
  const follow = async (resumeToken?: string) => {
    if (closed || joined || (session && !session.ended)) return;
    try {
      if (await join({ resumeToken })) session = null;
    } catch (e) {
      if (!(e instanceof SessionError)) throw e;
    }
  };

  const onWatch = async (resumeToken?: string) => {
    // subscribe before looking, so a session that starts in between is not missed
    stopWatching ??= await subscribe(channels.live(user.id), (raw) => {
      const m = raw as Outbound;
      if (m.t !== 'event' || m.type !== 'session.started') return;
      // queued: if this console is the one starting the session, it is attached by then
      void inbox.run(() => follow()).catch((e: unknown) => reportError(e, { area: 'live-console-watch' }));
    });
    await follow(resumeToken);
  };

  const onText = async (data: Buffer) => {
    if (data.length > 256_000) return send({ type: 'error', code: 'frame_too_large', message: 'Message too large' });
    try {
      const raw: unknown = JSON.parse(data.toString('utf8'));
      const parsed = ClientMessage.safeParse(raw);
      if (!parsed.success) return send({ type: 'error', code: 'validation', message: 'Unknown or malformed message' });
      const msg = parsed.data;
      const commandId = CommandId.safeParse(raw).data?.commandId ?? null;
      if (msg.type === 'session.start') return await onStart(msg);
      if (msg.type === 'session.watch') return await onWatch(msg.resumeToken);
      if (msg.type === 'ping') return send({ type: 'pong', ...(msg.t !== undefined ? { t: msg.t } : {}) });
      if (msg.type === 'audio.chunk') return onAudio(Buffer.from(msg.data, 'base64'));
      if (joined) return await command(joined, msg, commandId);
      if (!session) return send({ type: 'error', code: 'no_session', message: 'Send session.start first' });
      await session.handle(msg, commandId);
    } catch (e) {
      if (e instanceof SessionError) return send({ type: 'error', code: e.code, message: e.message });
      if (!(e instanceof SyntaxError)) reportError(e, { area: 'live-console' });
      send({ type: 'error', code: 'internal', message: 'Something went wrong' });
    }
  };

  const heartbeat = setInterval(() => {
    if (!alive) return socket.terminate();
    alive = false;
    socket.ping();
    if (joined) void publish(channels.liveIn(joined.sessionId), { t: 'seen', from: joined.member.clientId } satisfies Inbound).catch(() => undefined);
  }, 20_000);
  socket.on('pong', () => (alive = true));
  socket.on('message', (data: Buffer, isBinary: boolean) => {
    alive = true;
    if (isBinary) return onAudio(data);
    // in order: a command sent straight after session.start waits for it
    void inbox.run(async () => {
      if (!closed) await onText(data);
    });
  });
  socket.on('close', () => {
    closed = true;
    clearInterval(heartbeat);
    // wait for a session.start that is still running, so its session is not left without an owner
    void inbox
      .run(async () => {
        if (session && !session.ended) session.detach(socket);
        await stopWatching?.();
        await leave();
      })
      .catch((e: unknown) => reportError(e, { area: 'live-console-close' }));
  });
}

export function liveRoutes(app: FastifyInstance) {
  route(app, { method: 'GET', url: '/v1/audience-link', auth: 'user', tags: ['audience'], summary: 'Audience screen link (create on first use)', response: AudienceLink }, async ({ user }) => linkView(await ensureLink(user.id)));

  route(app, { method: 'POST', url: '/v1/audience-link/reset', auth: 'user', tags: ['audience'], summary: 'Rotate the audience token (open screens disconnect)', response: AudienceLink }, async ({ user }) => {
    const token = await ensureLink(user.id, true);
    await publish(channels.audience(user.id), { type: 'revoked' });
    await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'audience.link_reset', targetType: 'AudienceLink', targetId: user.id });
    return linkView(token);
  });

  // Console or OBS socket
  app.get(
    '/v1/live/ws',
    {
      websocket: true,
      schema: { tags: ['live'], summary: 'Live WebSocket for the console and OBS (see docs/LIVE_PROTOCOL.md)' },
      preValidation: async (req, reply) => {
        const refuse = (status: number, code: string, message: string) => reply.code(status).send({ error: { code, message } });
        // a request with a Bearer token is only ever an OBS connection: it never falls back to cookies
        if (req.headers.authorization !== undefined) {
          if (req.headers.origin !== undefined) return refuse(403, 'forbidden', 'OBS tokens cannot be used from a web page');
          const obs = await resolveObs(req.headers.authorization);
          if (!obs) {
            recordObsEvent({ kind: 'connect_failed', code: 'unauthenticated' });
            return refuse(401, 'unauthenticated', 'This OBS connection is not signed in.');
          }
          try {
            req.obsSupport = await connectionSupport(obs);
          } catch (e) {
            if (e instanceof AppError) return refuse(e.status, e.code, e.message);
            throw e;
          }
          req.obs = obs;
          return;
        }
        if (!originAllowed(req)) return refuse(403, 'forbidden', 'Origin not allowed');
        const user = await resolveUser(req);
        if (!user) return refuse(401, 'unauthenticated', 'Please sign in.');
        if (user.pendingDevice) return refuse(409, 'device_switch_required', 'This device is not your active device.');
        req.user = user;
      },
    },
    (socket: WebSocket, req) => {
      if (req.obs) serveObs(socket, req.obs, req.obsSupport ?? 'supported');
      else serveConsole(socket, req.user!);
    },
  );

  // Audience (projector) socket: read-only
  app.get(
    '/v1/audience/ws',
    {
      websocket: true,
      schema: { tags: ['audience'], summary: 'Read-only audience WebSocket (?token=)', querystring: { type: 'object', properties: { token: { type: 'string' } } } },
      preValidation: async (req, reply) => {
        const token = (req.query as { token?: string }).token ?? '';
        const parsed = z.string().min(20).max(80).safeParse(token);
        const link = parsed.success ? await db().audienceLink.findUnique({ where: { tokenHash: sha256(token) } }) : null;
        if (!link) return reply.code(404).send({ error: { code: 'not_found', message: 'This audience link is not valid. Ask for the new link.' } });
        (req as FastifyRequest & { audienceUserId?: string }).audienceUserId = link.userId;
      },
    },
    async (socket: WebSocket, req) => {
      const userId = (req as FastifyRequest & { audienceUserId?: string }).audienceUserId!;
      const countKey = `vf:audience:count:${userId}`;
      const send = (m: unknown) => socket.readyState === 1 && socket.send(JSON.stringify(m));
      const n = await redis().incr(countKey);
      await redis().expire(countKey, 12 * 3600);
      await publish(channels.control(userId), { type: 'audience.presence', screens: n });
      const user = await db().user.findUnique({ where: { id: userId }, select: { audienceTheme: true } });
      // no account identity or contributor info is ever sent here
      send({ type: 'theme', theme: user?.audienceTheme ?? 'classic' });
      send((await getAudienceState(userId)) ?? { type: 'waiting' });
      const unsub = await subscribe(channels.audience(userId), (m) => {
        const msg = m as { type: string; item?: unknown };
        if (msg.type === 'show') send(msg.item);
        if (msg.type === 'revoked') socket.close(4004, 'link reset');
      });
      const heartbeat = setInterval(() => socket.readyState === 1 && socket.ping(), 25_000);
      socket.on('message', (data: Buffer) => {
        // read-only: only sync requests are honoured
        if (data.length > 1024) return;
        try {
          const m = JSON.parse(data.toString()) as { type?: string };
          if (m.type === 'sync-request') void getAudienceState(userId).then((s) => send(s ?? { type: 'waiting' }));
        } catch {
          /* ignore */
        }
      });
      socket.on('close', async () => {
        clearInterval(heartbeat);
        await unsub();
        const left = Math.max(0, await redis().decr(countKey));
        await publish(channels.control(userId), { type: 'audience.presence', screens: left });
      });
    },
  );
}
