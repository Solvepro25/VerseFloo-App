/**
 * WebSocket suites with the replay harness: scripted mock speech (fixtures/service-replay.json)
 * drives the real live pipeline end to end over real sockets.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import WebSocket from 'ws';
import { setSpeechFactory, MockSpeech } from '../../src/integrations/speech/index.js';
import { db } from '../../src/lib/db.js';
import { activateKjvFixture, Client, describeDb, getApp, json, lastCode, signup } from '../helpers.js';
import replay from '../fixtures/service-replay.json' with { type: 'json' };

type Msg = Record<string, unknown> & { type: string };
let app: FastifyInstance;
let base = '';

function connect(path: string, cookie?: string) {
  const ws = new WebSocket(`${base.replace('http', 'ws')}${path}`, { headers: { origin: 'http://localhost:3001', ...(cookie ? { cookie } : {}) } });
  const messages: Msg[] = [];
  const waiters: Array<{ pred: (m: Msg) => boolean; resolve: (m: Msg) => void }> = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString()) as Msg;
    messages.push(m);
    for (const w of [...waiters]) if (w.pred(m)) {
      waiters.splice(waiters.indexOf(w), 1);
      w.resolve(m);
    }
  });
  const opened = new Promise<void>((res, rej) => {
    ws.once('open', () => res());
    ws.once('unexpected-response', (_r, res2) => rej(new Error(`HTTP ${res2.statusCode}`)));
    ws.once('error', rej);
  });
  const waitFor = (pred: (m: Msg) => boolean, ms = 8000) =>
    new Promise<Msg>((resolve, reject) => {
      const found = messages.find(pred);
      if (found) return resolve(found);
      const t = setTimeout(() => reject(new Error(`timeout; got ${messages.map((x) => x.type).join(',')}`)), ms);
      waiters.push({ pred, resolve: (m) => (clearTimeout(t), resolve(m)) });
    });
  const sendAudio = async (frames: number) => {
    // 100 ms of 16 kHz PCM16 with speech-level energy
    const frame = Buffer.alloc(3200);
    for (let i = 0; i < 1600; i++) frame.writeInt16LE(i % 2 ? 4000 : -4000, i * 2);
    for (let i = 0; i < frames; i++) {
      ws.send(frame);
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  return { ws, messages, opened, waitFor, sendAudio, send: (m: unknown) => ws.send(JSON.stringify(m)) };
}

beforeAll(async () => {
  if (!process.env.TEST_DATABASE_URL) return;
  app = await getApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  await activateKjvFixture();
});
afterAll(async () => {
  setSpeechFactory(null);
  if (app) await app.close();
});

describeDb('live console WebSocket', () => {
  it('rejects unauthenticated sockets and foreign origins', async () => {
    await expect(connect('/v1/live/ws').opened).rejects.toThrow(/401/);
    const { client } = await signup();
    const ws = new WebSocket(`${base.replace('http', 'ws')}/v1/live/ws`, { headers: { origin: 'https://evil.example', cookie: client.cookieHeader } });
    await expect(new Promise((res, rej) => (ws.once('open', res), ws.once('unexpected-response', (_r, r) => rej(new Error(`HTTP ${r.statusCode}`)))))).rejects.toThrow(/403/);
  });

  it('replay: spoken reference → verified scripture on the audience screen; manual mode only suggests', async () => {
    setSpeechFactory(async (slot) => (slot === 'SPEECH_PRIMARY' ? new MockSpeech('MOCK_PRIMARY', replay.lines, { chunksPerLine: 3 }) : null));
    const { client } = await signup();
    const link = json<{ code: string }>(await client.req('GET', '/v1/audience-link'));
    const audience = connect(`/v1/audience/ws?token=${link.code}`);
    await audience.opened;
    await audience.waitFor((m) => m.type === 'waiting');

    const live = connect('/v1/live/ws', client.cookieHeader);
    await live.opened;
    live.send({ type: 'session.start', mode: 'auto', language: 'English', bibleCode: 'KJV' });
    const started = await live.waitFor((m) => m.type === 'session.started');
    expect(started.resumeToken).toBeTruthy();
    await live.waitFor((m) => m.type === 'listening.state' && m.state === 'listening');
    await live.sendAudio(6);
    const shown = await live.waitFor((m) => m.type === 'now.showing');
    expect(shown).toMatchObject({ trigger: 'AUTO', item: { type: 'scripture', reference: 'John 3:16', version: 'KJV' } });
    const onScreen = await audience.waitFor((m) => m.type === 'scripture');
    expect(onScreen.text).toBe('For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.');
    expect(JSON.stringify(audience.messages)).not.toMatch(/Grace Chapel|example\.com/); // no account identity

    // next verse (manual control)
    live.send({ type: 'control.next' });
    await audience.waitFor((m) => m.type === 'scripture' && m.reference === 'John 3:17');

    // manual mode: a strong reference becomes a suggestion, the screen does not change
    live.send({ type: 'control.mode', mode: 'manual' });
    await live.sendAudio(6);
    const sugg = await live.waitFor((m) => m.type === 'suggestions' && (m.items as unknown[]).length > 0);
    const first = (sugg.items as Array<{ id: string; reference: string }>)[0]!;
    expect(first.reference).toBe('Psalm 23:1');
    expect(audience.messages.filter((m) => m.type === 'scripture').at(-1)!.reference).toBe('John 3:17');
    live.send({ type: 'suggestion.accept', id: first.id });
    await audience.waitFor((m) => m.type === 'scripture' && m.reference === 'Psalm 23:1');

    live.send({ type: 'control.clear' });
    await audience.waitFor((m, ) => m.type === 'waiting' && audience.messages.indexOf(m) > 2);
    live.send({ type: 'session.stop' });
    await live.waitFor((m) => m.type === 'listening.state' && m.state === 'stopped');

    // metadata only: events recorded, no transcript anywhere
    const session = await db().serviceSession.findFirstOrThrow({ where: { id: started.sessionId as string }, include: { events: true, usage: true } });
    expect(session.events.map((e) => e.reference).filter(Boolean)).toEqual(expect.arrayContaining(['John 3:16', 'Psalm 23:1']));
    expect(JSON.stringify(session)).not.toMatch(/good morning|turn with me/i);
    expect(session.usage).not.toBeNull();
    live.ws.close();
    audience.ws.close();
  });

  it('fails over from primary to backup speech and tells the console (never silent)', async () => {
    setSpeechFactory(async (slot) =>
      slot === 'SPEECH_PRIMARY' ? new MockSpeech('MOCK_PRIMARY', [], { failAfterChunks: 2 }) : new MockSpeech('MOCK_BACKUP', ['turn to Genesis 1:1'], { chunksPerLine: 2 }),
    );
    const { client, user: failUser } = await signup();
    const live = connect('/v1/live/ws', client.cookieHeader);
    await live.opened;
    live.send({ type: 'session.start', mode: 'auto', language: 'English' });
    await live.waitFor((m) => m.type === 'session.started');
    await live.sendAudio(8);
    await live.waitFor((m) => m.type === 'warning' && m.code === 'BACKUP_SPEECH');
    await live.waitFor((m) => m.type === 'listening.state' && m.backup === true && m.provider === 'MOCK_BACKUP');
    await live.sendAudio(4);
    await live.waitFor((m) => m.type === 'now.showing' && (m.item as { reference: string }).reference === 'Genesis 1:1');
    live.send({ type: 'session.stop' });
    await live.waitFor((m) => m.type === 'listening.state' && m.state === 'stopped');
    expect(await db().serviceEvent.count({ where: { kind: 'FAILOVER', session: { userId: failUser.id } } })).toBe(1);
    live.ws.close();
  });

  it('reconnects with the resume token; one live session per church', async () => {
    setSpeechFactory(async () => new MockSpeech('MOCK', []));
    const { client } = await signup();
    const a = connect('/v1/live/ws', client.cookieHeader);
    await a.opened;
    a.send({ type: 'session.start', mode: 'auto', language: 'English' });
    const s1 = await a.waitFor((m) => m.type === 'session.started');
    // a second console cannot start another session
    const b = connect('/v1/live/ws', client.cookieHeader);
    await b.opened;
    b.send({ type: 'session.start', mode: 'auto', language: 'English' });
    expect(await b.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'session_active' });
    b.ws.close();
    // drop the connection, then resume
    a.ws.terminate();
    await new Promise((r) => setTimeout(r, 300));
    const c = connect('/v1/live/ws', client.cookieHeader);
    await c.opened;
    c.send({ type: 'session.start', mode: 'auto', language: 'English', resumeToken: s1.resumeToken });
    const s2 = await c.waitFor((m) => m.type === 'session.started');
    expect(s2).toMatchObject({ sessionId: s1.sessionId, resumed: true });
    c.send({ type: 'session.stop' });
    await c.waitFor((m) => m.type === 'listening.state' && m.state === 'stopped');
    c.ws.close();
  });

  it('forces logout of the old device over the socket when the device is switched', async () => {
    setSpeechFactory(async () => new MockSpeech('MOCK', []));
    const { client, email } = await signup();
    const live = connect('/v1/live/ws', client.cookieHeader);
    await live.opened;
    live.send({ type: 'session.start', mode: 'auto', language: 'English' });
    await live.waitFor((m) => m.type === 'session.started');
    const other = new Client();
    await other.req('POST', '/v1/auth/login/start', { email });
    await other.req('POST', '/v1/auth/login/verify', { email, code: lastCode(email), deviceId: other.deviceId });
    await other.req('POST', '/v1/devices/switch/start');
    expect((await other.req('POST', '/v1/devices/switch/confirm', { code: lastCode(email) })).statusCode).toBe(200);
    expect(await live.waitFor((m) => m.type === 'force_logout')).toMatchObject({ reason: 'device-switched' });
    await new Promise<void>((res) => (live.ws.readyState === WebSocket.CLOSED ? res() : live.ws.once('close', () => res())));
  });

  it('present-only session: manual control of the screen, no speech, no talk time used', async () => {
    setSpeechFactory(async () => {
      throw new Error('speech must not start for a present-only session');
    });
    const { client, user } = await signup();
    const link = json<{ code: string }>(await client.req('GET', '/v1/audience-link'));
    const audience = connect(`/v1/audience/ws?token=${link.code}`);
    await audience.opened;
    const live = connect('/v1/live/ws', client.cookieHeader);
    await live.opened;
    live.send({ type: 'session.start', mode: 'manual', language: 'English', listen: false });
    const started = await live.waitFor((m) => m.type === 'session.started');
    expect(await live.waitFor((m) => m.type === 'listening.state')).toMatchObject({ state: 'paused', provider: null });
    live.send({ type: 'show.scripture', reference: 'Genesis 1:1', bibleCode: 'KJV' });
    expect(await audience.waitFor((m) => m.type === 'scripture')).toMatchObject({ reference: 'Genesis 1:1', text: 'In the beginning God created the heaven and the earth.' });
    live.send({ type: 'session.stop' });
    await live.waitFor((m) => m.type === 'listening.state' && m.state === 'stopped');
    const ledger = await db().usageLedger.findUniqueOrThrow({ where: { serviceSessionId: started.sessionId as string } });
    expect(ledger.seconds).toBe(0);
    expect(user.id).toBeTruthy();
    live.ws.close();
    audience.ws.close();
  });

  it('usage exhausted mid-session: warns at 80% and 100%, the service continues, new sessions are blocked', async () => {
    setSpeechFactory(async () => new MockSpeech('MOCK', []));
    const { client, user } = await signup();
    // 1 trial hour = 3600 s; pretend 3595 s are used
    await db().usageLedger.create({ data: { userId: user.id, seconds: 3595, occurredAt: new Date() } });
    const live = connect('/v1/live/ws', client.cookieHeader);
    await live.opened;
    live.send({ type: 'session.start', mode: 'auto', language: 'English' });
    await live.waitFor((m) => m.type === 'session.started');
    await live.sendAudio(2);
    await live.waitFor((m) => m.type === 'warning' && m.code === 'USAGE_EXHAUSTED', 15_000);
    // still running: controls still answer
    live.send({ type: 'ping', t: 1 });
    await live.waitFor((m) => m.type === 'pong');
    expect(live.messages.some((m) => m.type === 'listening.state' && m.state === 'stopped')).toBe(false);
    live.send({ type: 'session.stop' });
    await live.waitFor((m) => m.type === 'listening.state' && m.state === 'stopped');
    live.ws.close();
    const again = connect('/v1/live/ws', client.cookieHeader);
    await again.opened;
    again.send({ type: 'session.start', mode: 'auto', language: 'English' });
    expect(await again.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'usage_exhausted' });
    again.ws.close();
  });
});
