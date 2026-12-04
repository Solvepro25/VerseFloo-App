/**
 * OBS side of /v1/live/ws. The socket is already authenticated as one OBS connection; this attaches
 * it to the church's live session through live/link.ts. Every message to OBS carries sessionId,
 * version and sequence. Audio is passed on in memory, never stored or logged.
 */
import type { WebSocket } from 'ws';
import { env } from '../config/env.js';
import { SerialQueue } from '../domain/commands.js';
import type { PresentationState } from '../domain/presentation.js';
import type { ObsCtx } from '../http/context.js';
import { reportError } from '../integrations/errors/index.js';
import { db } from '../lib/db.js';
import { redis } from '../lib/redis.js';
import { onlineKey, recordObsEvent } from '../modules/obs/connections.js';
import { ObsMessage, obsCommand, OBS_SAMPLE_RATE } from '../modules/obs/presentation.js';
import type { Support } from '../domain/obs-releases.js';
import { assertCanGoLive, joinCurrent, leaveSession, resumeSession, subscriptionSummary, type Joined } from '../modules/obs/sessions.js';
import { channels, getPresentationState, publish, subscribe } from '../realtime/bus.js';
import { usageFor } from '../services/accounts.js';
import { versionsFor } from '../modules/bibles.js';
import { dispatch, SessionError, type CommandResult, type Inbound, type Member, type Outbound, type Snapshot } from './link.js';
import { LiveSession, sessions } from './session.js';

const CHECK_MS = 20_000;
const ONLINE_SECONDS = 60;
const MAX_TEXT_BYTES = 64_000;
const DROP_INFO_BYTES = 1_000_000;
const DISCONNECT_BYTES = 4_000_000;
const AUTH_GRACE_MS = 60_000;

/** Token bucket: `burst` at once, refilled at `perSecond`. */
class Bucket {
  private tokens: number;
  private at = Date.now();
  constructor(
    private burst: number,
    private perSecond: number,
  ) {
    this.tokens = burst;
  }
  take(): boolean {
    const now = Date.now();
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.at) / 1000) * this.perSecond);
    this.at = now;
    if (this.tokens < 1) return false;
    this.tokens--;
    return true;
  }
}

export function serveObs(socket: WebSocket, obs: ObsCtx, support: Support): void {
  const me: Member = { clientId: `obs:${obs.connectionId}`, kind: 'obs', label: obs.clientName };
  const inbox = new SerialQueue();
  const text = new Bucket(40, 20);
  const frames = new Bucket(60, 25); // normal audio is 10 frames a second
  let joined: string | null = null;
  let order = { sessionId: null as string | null, version: 0, sequence: 0 };
  let publisherId: string | null = null;
  /** While a snapshot is on its way, events are held so none is lost or sent before it. */
  let held: Array<Extract<Outbound, { t: 'event' }>> | null = null;
  let epoch = 0;
  let closed = false;
  let alive = true;
  let subscription = '';
  let authExpiredAt: number | null = null;
  let lastRefusal = 0;
  let lastLatencyAt = 0;
  const cleanup: Array<() => Promise<unknown> | void> = [];

  const write = (m: Record<string, unknown>) => {
    if (socket.readyState !== 1) return;
    // a client this far behind cannot catch up: it reconnects and gets a snapshot
    if (socket.bufferedAmount > DISCONNECT_BYTES) return socket.terminate();
    socket.send(JSON.stringify(m));
  };
  const send = (m: Record<string, unknown>) => write({ ...m, ...order });
  const fail = (code: string, message: string, extra: Record<string, unknown> = {}) => send({ type: 'error', code, message, ...extra });
  /** For errors a misbehaving client could trigger many times a second. */
  const failSometimes = (code: string, message: string) => {
    if (Date.now() - lastRefusal < 1000) return;
    lastRefusal = Date.now();
    fail(code, message);
  };

  const note = (s: PresentationState) => {
    order = { sessionId: s.sessionId, version: s.version, sequence: s.sequence };
    publisherId = s.audioPublisher?.clientId ?? null;
  };
  const forget = () => {
    joined = null;
    publisherId = null;
    order = { sessionId: null, version: 0, sequence: 0 };
  };

  const forwardEvent = (m: Extract<Outbound, { t: 'event' }>) => {
    const { sessionId, version, sequence } = m.state;
    if (m.type === 'session.started') return write({ type: m.type, sessionId, version, sequence });
    if (sessionId !== joined) return;
    if (held) return void held.push(m);
    note(m.state);
    write({ type: m.type, state: m.state, sessionId, version, sequence });
    if (m.type === 'session.stopped') forget();
  };
  const onLive = (raw: unknown) => {
    const m = raw as Outbound;
    if (m.t === 'event') forwardEvent(m);
    else if (m.t === 'info' && m.sessionId === joined && !held && socket.bufferedAmount < DROP_INFO_BYTES) {
      write({ type: m.type, ...m.data, sessionId: m.sessionId, version: m.version, sequence: m.sequence });
    }
  };

  const signOut = (reason: string) => {
    send({ type: 'force_logout', reason });
    socket.close(4001, 'force_logout');
  };
  const onControl = (raw: unknown) => {
    const m = raw as { type: string; connectionId?: string; reason?: string; epoch?: number };
    if (m.connectionId !== obs.connectionId) return;
    if (m.type === 'obs.revoked') signOut(m.reason ?? 'revoked');
    if (m.type === 'obs.replaced' && (m.epoch ?? 0) > epoch) socket.close(4009, 'replaced');
  };

  /** Ask the owner for a snapshot, send it, then send any newer events that arrived meanwhile. */
  const sync = async (sessionId: string, command: 'join' | 'snapshot', resumeToken?: string) => {
    const before = joined;
    joined = sessionId;
    held = [];
    let snapshot: Snapshot | undefined;
    let result: CommandResult | null = null;
    try {
      result = await dispatch(sessionId, me, null, { type: command }, 5000);
      if (result.ok) snapshot = result.snapshot;
    } finally {
      const waiting = held;
      held = null;
      if (snapshot) {
        const { state, ...rest } = snapshot;
        note(state);
        send({ type: 'obs.session.state', snapshot: true, state, ...rest, ...(resumeToken ? { resumeToken } : {}) });
        for (const e of waiting) if (e.state.sequence > state.sequence) forwardEvent(e);
      } else if (command === 'join') {
        if (before !== sessionId) forget();
      } else {
        for (const e of waiting) forwardEvent(e);
      }
    }
    if (!snapshot) {
      // the owner is gone or unreachable: show nothing rather than something old
      if (command === 'snapshot') forget();
      send({ type: 'obs.session.state', snapshot: true, state: null, reason: result && !result.ok ? result.code : 'unavailable' });
    }
  };
  const enter = async (j: Joined | null) => {
    if (j) return sync(j.state.sessionId, 'join', j.resumeToken);
    forget();
    send({ type: 'obs.session.state', snapshot: true, state: null });
  };

  const hello = async () => {
    const [user, sub, usage, versions, live] = await Promise.all([
      db().user.findUniqueOrThrow({ where: { id: obs.userId }, select: { churchName: true, defaultBibleCode: true } }),
      subscriptionSummary(obs.userId),
      usageFor(obs.userId),
      versionsFor(obs.userId),
      getPresentationState(obs.userId),
    ]);
    subscription = JSON.stringify(sub);
    send({
      type: 'obs.connected',
      connectionId: obs.connectionId,
      clientId: me.clientId,
      church: user.churchName,
      subscription: sub,
      usage: { usedSeconds: usage.usedSeconds, allowanceSeconds: usage.allowanceSeconds, remainingSeconds: usage.remainingSeconds },
      defaultBibleCode: user.defaultBibleCode,
      translations: versions.filter((v) => v.state !== 'locked').map((v) => ({ code: v.code, name: v.name })),
      live: live !== null,
      support,
      audio: { sampleRate: OBS_SAMPLE_RATE, channels: 1, format: 'pcm_s16le', frameMs: 100 },
      heartbeatSeconds: 15,
      dashboardUrl: env().PUBLIC_CUSTOMER_APP_URL,
    });
  };

  const start = async (m: Extract<ObsMessage, { type: 'obs.session.start' }>): Promise<CommandResult> => {
    await assertCanGoLive(obs.userId);
    if (await getPresentationState(obs.userId)) throw new SessionError('session_active', 'A live session is already running for this church. Join it instead.');
    const user = await db().user.findUniqueOrThrow({ where: { id: obs.userId }, select: { presentationLanguage: true } });
    await LiveSession.start({ id: obs.userId, deviceId: null }, { type: 'session.start', mode: m.mode, language: user.presentationLanguage, listen: m.listen, sampleRate: OBS_SAMPLE_RATE }, me);
    await enter(await joinCurrent(obs));
    return { ok: true, version: order.version, sequence: order.sequence };
  };

  const ack = (id: string, r: CommandResult) =>
    write({
      type: 'command.ack',
      id,
      ok: r.ok,
      ...(r.ok ? {} : { code: r.code, message: r.message }),
      sessionId: order.sessionId ?? joined,
      version: r.version || order.version,
      sequence: r.sequence || order.sequence,
    });

  const handle = async (m: ObsMessage) => {
    switch (m.type) {
      case 'obs.connect':
        return hello();
      case 'obs.disconnect':
        return socket.close(1000, 'bye');
      case 'obs.heartbeat':
        if (m.latencyMs !== undefined && Date.now() - lastLatencyAt > 60_000) {
          lastLatencyAt = Date.now();
          await db().obsConnection.updateMany({ where: { id: obs.connectionId }, data: { latencyMs: m.latencyMs } });
        }
        return send({ type: 'obs.heartbeat', ...(m.t !== undefined ? { t: m.t } : {}) });
      case 'obs.session.join':
        return enter(await joinCurrent(obs));
      case 'obs.session.resume':
        if (m.resumeToken) return enter(await resumeSession(obs, m.resumeToken));
        return joined ? sync(joined, 'snapshot') : fail('not_joined', 'Join a live session first.');
      case 'obs.session.leave': {
        const sessionId = joined;
        forget();
        if (sessionId) await dispatch(sessionId, me, null, { type: 'leave', explicit: true }, 5000);
        await leaveSession(obs);
        return send({ type: 'obs.session.state', snapshot: true, state: null });
      }
      case 'obs.session.start':
        return ack(m.id, await start(m));
      default: {
        const command = obsCommand(m);
        if (!command) return;
        if (!joined) throw new SessionError('not_joined', 'Join a live session first.');
        return ack(m.id, await dispatch(joined, me, m.id, command));
      }
    }
  };

  const onText = async (data: Buffer) => {
    let parsed: ReturnType<typeof ObsMessage.safeParse>;
    try {
      parsed = ObsMessage.safeParse(JSON.parse(data.toString('utf8')));
    } catch {
      return fail('validation', 'Malformed message');
    }
    if (!parsed.success) return fail('validation', 'Unknown or malformed message');
    const m = parsed.data;
    try {
      await handle(m);
    } catch (e) {
      const known = e instanceof SessionError;
      if (!known) reportError(e, { area: 'obs-gateway', type: m.type });
      const code = known ? e.code : 'internal';
      const message = known ? e.message : 'Something went wrong';
      if ('id' in m) ack(m.id, { ok: false, code, message, version: order.version, sequence: order.sequence });
      else fail(code, message);
    }
  };

  const onAudio = (pcm: Buffer) => {
    if (!frames.take()) return failSometimes('rate_limited', 'Audio is arriving too fast.');
    if (pcm.length === 0 || pcm.length % 2 !== 0 || pcm.length > env().LIVE_MAX_FRAME_BYTES) return failSometimes('audio_format', 'Audio must be mono 16 kHz PCM16 frames.');
    if (!joined) return failSometimes('not_joined', 'Join a live session first.');
    const local = sessions.get(joined);
    if (local ? !local.audio(me.clientId, pcm) : publisherId !== me.clientId) return failSometimes('not_publisher', 'Another source is sending audio, or listening is off.');
    if (!local) {
      const relay: Inbound = { t: 'audio', from: me.clientId, data: pcm.toString('base64') };
      void publish(channels.liveIn(joined), relay).catch(() => undefined);
    }
  };

  /** Repeats what a lost pub/sub message would have told us, and keeps presence fresh. */
  const check = async () => {
    const c = await db().obsConnection.findUnique({ where: { id: obs.connectionId }, select: { status: true, accessExpiresAt: true, revokedReason: true, user: { select: { status: true } } } });
    if (closed) return;
    if (!c || c.status !== 'ACTIVE' || c.user.status !== 'ACTIVE') return signOut(c?.revokedReason ?? 'revoked');
    if (c.accessExpiresAt > new Date()) authExpiredAt = null;
    else if (authExpiredAt === null) {
      // refreshing over HTTPS renews this socket too, so a service is not interrupted
      authExpiredAt = Date.now();
      send({ type: 'auth.expired' });
    } else if (Date.now() - authExpiredAt > AUTH_GRACE_MS) return socket.close(4401, 'auth.expired');
    await redis().set(onlineKey(obs.connectionId), String(epoch), 'EX', ONLINE_SECONDS);
    if (joined) await publish(channels.liveIn(joined), { t: 'seen', from: me.clientId } satisfies Inbound);
    const sub = await subscriptionSummary(obs.userId);
    if (subscription && JSON.stringify(sub) !== subscription) {
      subscription = JSON.stringify(sub);
      send({ type: 'subscription.changed', subscription: sub });
    }
  };

  const setUp = async () => {
    epoch = await redis().incr(`vf:obs:epoch:${obs.connectionId}`);
    await redis().expire(`vf:obs:epoch:${obs.connectionId}`, 30 * 86_400);
    for (const [channel, handler] of [
      [channels.control(obs.userId), onControl],
      [channels.live(obs.userId), onLive],
    ] as const) {
      const off = await subscribe(channel, handler);
      if (closed) await off();
      else cleanup.push(off);
    }
    if (closed) return;
    // one socket per connection: a newer one replaces this one
    await publish(channels.control(obs.userId), { type: 'obs.replaced', connectionId: obs.connectionId, epoch });
    await check(); // also catches a revocation that happened while connecting
    const timer = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      socket.ping();
      void check().catch((e: unknown) => reportError(e, { area: 'obs-check' }));
    }, CHECK_MS);
    if (closed) clearInterval(timer);
    else cleanup.push(() => clearInterval(timer));
    recordObsEvent({ kind: 'connected', userId: obs.userId, connectionId: obs.connectionId, pluginVersion: obs.pluginVersion });
  };

  // listeners are added before any await, so no early message is lost; setup runs first in the queue
  void inbox.run(setUp).catch((e: unknown) => {
    reportError(e, { area: 'obs-setup' });
    socket.close(1011, 'setup failed');
  });
  socket.on('pong', () => (alive = true));
  socket.on('error', () => undefined); // a close event always follows
  socket.on('message', (data: Buffer, isBinary: boolean) => {
    alive = true;
    if (isBinary) return onAudio(data);
    if (data.length > MAX_TEXT_BYTES) return socket.close(1009, 'message too large');
    if (!text.take()) return failSometimes('rate_limited', 'Too many messages. Please slow down.');
    void inbox.run(() => (closed ? Promise.resolve() : onText(data)));
  });
  socket.on('close', () => {
    closed = true;
    void inbox
      .run(async () => {
        const sessionId = joined;
        joined = null;
        await Promise.allSettled(cleanup.map((off) => off()));
        // if a newer socket has replaced this one, the connection is still attached
        if ((await redis().get(`vf:obs:epoch:${obs.connectionId}`)) !== String(epoch)) return;
        await redis().del(onlineKey(obs.connectionId));
        if (sessionId) await dispatch(sessionId, me, null, { type: 'leave', explicit: false }, 5000);
        recordObsEvent({ kind: 'disconnected', userId: obs.userId, connectionId: obs.connectionId });
      })
      .catch((e: unknown) => reportError(e, { area: 'obs-close' }));
  });
}
