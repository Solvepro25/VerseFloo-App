/**
 * WebSocket endpoints:
 *  GET /v1/live/ws      authenticated console (session cookie, allowed Origin, active device)
 *  GET /v1/audience/ws  read-only projector screen, authorised by the unguessable audience token
 * Plus audience-link management (GET /v1/audience-link, POST /v1/audience-link/reset).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import { env } from '../config/env.js';
import { audit } from '../lib/audit.js';
import { decrypt, encrypt, randomToken, sha256 } from '../lib/crypto.js';
import { db } from '../lib/db.js';
import { redis } from '../lib/redis.js';
import { channels, getAudienceState, publish, subscribe } from '../realtime/bus.js';
import { route } from '../http/route.js';
import { AudienceLink } from '../http/schemas.js';
import { resolveUser } from '../http/sessions.js';
import { ClientMessage } from './protocol.js';
import { LiveSession, SessionError } from './session.js';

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

export function liveRoutes(app: FastifyInstance) {
  route(app, { method: 'GET', url: '/v1/audience-link', auth: 'user', tags: ['audience'], summary: 'Audience screen link (create on first use)', response: AudienceLink }, async ({ user }) => linkView(await ensureLink(user.id)));

  route(app, { method: 'POST', url: '/v1/audience-link/reset', auth: 'user', tags: ['audience'], summary: 'Rotate the audience token (open screens disconnect)', response: AudienceLink }, async ({ user }) => {
    const token = await ensureLink(user.id, true);
    await publish(channels.audience(user.id), { type: 'revoked' });
    await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'audience.link_reset', targetType: 'AudienceLink', targetId: user.id });
    return linkView(token);
  });

  // Console socket
  app.get(
    '/v1/live/ws',
    {
      websocket: true,
      schema: { tags: ['live'], summary: 'Live console WebSocket (see docs/LIVE_PROTOCOL.md)' },
      preValidation: async (req, reply) => {
        if (!originAllowed(req)) return reply.code(403).send({ error: { code: 'forbidden', message: 'Origin not allowed' } });
        const user = await resolveUser(req);
        if (!user) return reply.code(401).send({ error: { code: 'unauthenticated', message: 'Please sign in.' } });
        if (user.pendingDevice) return reply.code(409).send({ error: { code: 'device_switch_required', message: 'This device is not your active device.' } });
        req.user = user;
      },
    },
    (socket: WebSocket, req) => {
      const user = req.user!;
      let session: LiveSession | null = null;
      let alive = true;
      const send = (m: unknown) => socket.readyState === 1 && socket.send(JSON.stringify(m));
      const heartbeat = setInterval(() => {
        if (!alive) return socket.terminate();
        alive = false;
        socket.ping();
      }, 20_000);
      socket.on('pong', () => (alive = true));

      socket.on('message', async (data: Buffer, isBinary: boolean) => {
        alive = true;
        try {
          if (isBinary) {
            session?.audio(data);
            return;
          }
          if (data.length > 256_000) return send({ type: 'error', code: 'frame_too_large', message: 'Message too large' });
          const parsed = ClientMessage.safeParse(JSON.parse(data.toString('utf8')));
          if (!parsed.success) return send({ type: 'error', code: 'validation', message: 'Unknown or malformed message' });
          const msg = parsed.data;
          if (msg.type === 'session.start') {
            if (session && !session.ended) return send({ type: 'error', code: 'session_active', message: 'Session already started' });
            const resumed = msg.resumeToken ? LiveSession.resume(msg.resumeToken, user.id) : null;
            session = resumed ?? (await LiveSession.start(user, msg));
            session.attach(socket, Boolean(resumed));
            return;
          }
          if (msg.type === 'ping') return send({ type: 'pong', ...(msg.t !== undefined ? { t: msg.t } : {}) });
          if (!session) return send({ type: 'error', code: 'no_session', message: 'Send session.start first' });
          await session.handle(msg);
        } catch (e) {
          if (e instanceof SessionError) return send({ type: 'error', code: e.code, message: e.message });
          send({ type: 'error', code: 'internal', message: 'Something went wrong' });
        }
      });

      socket.on('close', () => {
        clearInterval(heartbeat);
        if (session && !session.ended) session.detach();
      });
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
