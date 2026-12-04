/**
 * Shared presentation session between the web console, audience screens and OBS, over real sockets.
 * Speech is the scripted mock (replay harness). Covers the seven required sync scenarios.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { MockSpeech, setSpeechFactory } from '../../src/integrations/speech/index.js';
import { db } from '../../src/lib/db.js';
import { activateKjvFixture, adminClient, Client, describeDb, getApp, json, signup } from '../helpers.js';

type State = { sessionId: string; version: number; sequence: number; item: Record<string, unknown> & { type: string }; bibleCode: string; mode: string; listening: boolean; audioPublisher: null | { clientId: string; kind: string; label: string }; appearance: Record<string, unknown> | null };
type Msg = Record<string, unknown> & { type: string; state?: State };

let app: FastifyInstance;
let base = '';
const open: WebSocket[] = [];
let webWas: { status: 'DRAFT' | 'ACTIVE'; verseCount: number } | null = null;

function socket(path: string, headers: Record<string, string>) {
  const ws = new WebSocket(`${base.replace('http', 'ws')}${path}`, { headers });
  open.push(ws);
  const messages: Msg[] = [];
  const waiters = new Set<() => void>();
  ws.on('message', (d) => {
    messages.push(JSON.parse(d.toString()) as Msg);
    for (const w of [...waiters]) w();
  });
  ws.on('error', () => undefined);
  const opened = new Promise<void>((res, rej) => {
    ws.once('open', () => res());
    ws.once('unexpected-response', (_q, r) => rej(new Error(`HTTP ${r.statusCode}`)));
  });
  const closed = new Promise<number>((res) => ws.once('close', (code) => res(code)));
  /** First message at or after index `from` that matches. */
  const waitFor = (pred: (m: Msg) => boolean, from = 0, ms = 6000) =>
    new Promise<Msg>((resolve, reject) => {
      const check = () => {
        const found = messages.slice(from).find(pred);
        if (!found) return;
        clearTimeout(timer);
        waiters.delete(check);
        resolve(found);
      };
      const timer = setTimeout(() => {
        waiters.delete(check);
        reject(new Error(`timeout; got ${messages.slice(from).map((m) => (m.type === 'error' || m.type === 'command.ack' ? JSON.stringify(m) : m.type)).join(', ')}`));
      }, ms);
      waiters.add(check);
      check();
    });
  const send = (m: unknown) => ws.send(JSON.stringify(m));
  let n = 0;
  /** Send a command and return its acknowledgement. */
  const command = async (m: Record<string, unknown> & { type: string }, id = `cmd-${++n}`) => {
    const from = messages.length;
    send({ ...m, id });
    return waitFor((x) => x.type === 'command.ack' && x.id === id, from);
  };
  const audio = async (frames: number) => {
    const frame = Buffer.alloc(3200);
    for (let i = 0; i < 1600; i++) frame.writeInt16LE(i % 2 ? 4000 : -4000, i * 2);
    for (let i = 0; i < frames; i++) {
      ws.send(frame);
      await sleep(5);
    }
  };
  return { ws, messages, opened, closed, waitFor, send, command, audio };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function authorise(client: Client, name = 'Sound desk') {
  const s = json<{ deviceCode: string; userCode: string }>(await app.inject({ method: 'POST', url: '/v1/obs/device-authorization', payload: { clientName: name, os: 'windows', arch: 'x64', obsVersion: '32.2.2', pluginVersion: '1.0.0' } }));
  await client.req('POST', '/v1/obs/device-authorization/approve', { userCode: s.userCode });
  return json<{ accessToken: string; refreshToken: string; connectionId: string }>(await app.inject({ method: 'POST', url: '/v1/obs/device-token', payload: { grantType: 'urn:ietf:params:oauth:grant-type:device_code', deviceCode: s.deviceCode } }));
}

/** Open an OBS socket and say hello. */
async function obs(token: string) {
  const s = socket('/v1/live/ws', { authorization: `Bearer ${token}` });
  await s.opened;
  s.send({ type: 'obs.connect' });
  return { ...s, hello: await s.waitFor((m) => m.type === 'obs.connected') };
}
/** …and join the current session. */
async function obsJoined(token: string) {
  const s = await obs(token);
  s.send({ type: 'obs.session.join' });
  const joined = await s.waitFor((m) => m.type === 'obs.session.state' && Boolean(m.state));
  return { ...s, joined, resumeToken: joined.resumeToken as string };
}
async function consoleSocket(client: Client, start: Record<string, unknown> | null = {}) {
  const s = socket('/v1/live/ws', { origin: 'http://localhost:3001', cookie: client.cookieHeader });
  await s.opened;
  if (start) {
    s.send({ type: 'session.start', mode: 'auto', language: 'English', bibleCode: 'KJV', ...start });
    const started = await s.waitFor((m) => m.type === 'session.started');
    return { ...s, sessionId: started.sessionId as string };
  }
  return { ...s, sessionId: '' };
}
async function audience(client: Client) {
  const link = json<{ code: string }>(await client.req('GET', '/v1/audience-link'));
  const s = socket(`/v1/audience/ws?token=${link.code}`, {});
  await s.opened;
  return s;
}
const isScripture = (reference: string, version?: string) => (m: Msg) => m.type === 'presentation.scripture' && m.state?.item.reference === reference && (!version || m.state.item.version === version);
const states = (messages: Msg[]) => messages.filter((m) => m.state && m.type.startsWith('presentation.')).map((m) => m.state!);
const silent = () => setSpeechFactory(async () => new MockSpeech('MOCK', []));

async function growth(userId: string) {
  const plan = await db().plan.findUniqueOrThrow({ where: { code: 'GROWTH' } });
  await db().subscription.update({ where: { userId }, data: { state: 'ACTIVE', planId: plan.id, currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000) } });
}

async function hymn(userId: string | null, status: 'APPROVED' | 'PENDING' = 'APPROVED') {
  const song = await db().song.create({
    data: {
      title: 'Amazing Grace', author: 'John Newton', credits: 'Words: John Newton, 1779', language: 'English', rights: 'PUBLIC_DOMAIN', status, rightsAttested: true, displayCredits: true,
      stanzas: { create: [
        { ordinal: 0, label: 'Verse 1', text: 'Amazing grace how sweet the sound\nThat saved a wretch like me' },
        { ordinal: 1, label: 'Verse 2', text: 'Twas grace that taught my heart to fear\nAnd grace my fears relieved' },
      ] },
    },
  });
  if (userId) await db().userSong.create({ data: { userId, songId: song.id } });
  return song;
}

beforeAll(async () => {
  if (!process.env.TEST_DATABASE_URL) return;
  app = await getApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  await db().obsReleasePolicy.deleteMany();
  await db().obsReleaseMetadata.deleteMany();
  await activateKjvFixture();
  // WEB (public domain), live only for this file so other suites still see the seeded status
  const web = await db().bibleVersion.findUniqueOrThrow({ where: { code: 'WEB' } });
  webWas = { status: web.status as 'DRAFT', verseCount: web.verseCount };
  await db().bibleBook.deleteMany({ where: { versionId: web.id } });
  const john = await db().bibleBook.create({ data: { versionId: web.id, code: 'JHN', name: 'John', ordinal: 42, chapterCount: 21 } });
  const verses = { 16: 'For God so loved the world, that he gave his only born Son, that whoever believes in him should not perish, but have eternal life.', 17: "For God didn't send his Son into the world to judge the world, but that the world should be saved through him." };
  for (const [verse, text] of Object.entries(verses)) await db().bibleVerse.create({ data: { versionId: web.id, bookId: john.id, chapter: 3, verse: Number(verse), text } });
  await db().bibleVersion.update({ where: { id: web.id }, data: { status: 'ACTIVE', verseCount: 2 } });
});
afterEach(async () => {
  for (const ws of open.splice(0)) ws.terminate();
  await sleep(50);
});
afterAll(async () => {
  setSpeechFactory(null);
  if (!app) return;
  if (webWas) {
    const web = await db().bibleVersion.update({ where: { code: 'WEB' }, data: webWas });
    await db().bibleVerse.deleteMany({ where: { versionId: web.id } });
    await db().bibleBook.deleteMany({ where: { versionId: web.id } });
  }
  await db().song.deleteMany({ where: { title: 'Amazing Grace', contributorId: null } });
  await app.close();
});

describeDb('the seven required sync scenarios', () => {
  it('1. the console detects scripture and OBS updates, with verified text', async () => {
    setSpeechFactory(async () => new MockSpeech('MOCK', ['please turn with me to John 3:16'], { chunksPerLine: 3 }));
    const { client } = await signup();
    const web = await consoleSocket(client);
    const o = await obsJoined((await authorise(client)).accessToken);
    await web.audio(4);
    const shown = await o.waitFor(isScripture('John 3:16', 'KJV'));
    expect(shown.state!.item.text).toMatch(/^For God so loved the world/);
    expect(shown).toMatchObject({ sessionId: web.sessionId, sequence: shown.state!.sequence, version: shown.state!.version });
  });

  it('2. Next Verse in OBS updates the console and the audience screen', async () => {
    silent();
    const { client } = await signup();
    const screen = await audience(client);
    const web = await consoleSocket(client, { listen: false });
    const o = await obsJoined((await authorise(client)).accessToken);
    web.send({ type: 'show.scripture', reference: 'John 3:16' });
    await o.waitFor(isScripture('John 3:16'));
    expect(await o.command({ type: 'presentation.next' })).toMatchObject({ ok: true });
    await web.waitFor((m) => m.type === 'now.showing' && (m.item as { reference?: string }).reference === 'John 3:17');
    await screen.waitFor((m) => m.type === 'scripture' && m.reference === 'John 3:17');
  });

  it('3. a translation change in either client updates both, and changes text and version together', async () => {
    silent();
    const { client, user } = await signup();
    await growth(user.id);
    const web = await consoleSocket(client, { listen: false });
    const o = await obsJoined((await authorise(client)).accessToken);
    web.send({ type: 'show.scripture', reference: 'John 3:16' });
    await o.waitFor(isScripture('John 3:16', 'KJV'));

    expect(await o.command({ type: 'presentation.version.change', bibleCode: 'web' })).toMatchObject({ ok: true });
    await web.waitFor((m) => m.type === 'now.showing' && (m.item as { version?: string }).version === 'WEB');
    await web.waitFor((m) => m.type === 'presentation.state' && m.state?.bibleCode === 'WEB');

    const from = o.messages.length;
    web.send({ type: 'version.change', bibleCode: 'KJV' });
    await o.waitFor(isScripture('John 3:16', 'KJV'), from);
    for (const s of states(o.messages)) if (s.item.type === 'scripture') expect(s.item.version).toBe(s.bibleCode);
  });

  it('4. AI song detection reaches the OBS lyrics source', async () => {
    setSpeechFactory(async () => new MockSpeech('MOCK', ['amazing grace how sweet the sound that saved a wretch like me'], { chunksPerLine: 3 }));
    const { client, user } = await signup();
    await hymn(user.id);
    const web = await consoleSocket(client);
    const o = await obsJoined((await authorise(client)).accessToken);
    await web.audio(4);
    const shown = await o.waitFor((m) => m.type === 'presentation.song');
    expect(shown.state!.item).toMatchObject({ type: 'lyrics', song: 'Amazing Grace', stanzaLabel: 'Verse 1', credits: 'Words: John Newton, 1779' });
    await o.waitFor((m) => m.type === 'presentation.suggestion' && (m.song as { title?: string } | null)?.title === 'Amazing Grace');
  });

  it('5. picking a song in OBS updates the console and audience screen; unapproved songs are refused', async () => {
    silent();
    const { client } = await signup();
    const song = await hymn(null);
    const pending = await hymn(null, 'PENDING');
    const screen = await audience(client);
    const web = await consoleSocket(client, { listen: false });
    const o = await obsJoined((await authorise(client)).accessToken);
    expect(await o.command({ type: 'presentation.show_song', songId: song.id, stanza: 1 })).toMatchObject({ ok: true });
    await web.waitFor((m) => m.type === 'now.showing' && (m.item as { stanzaLabel?: string }).stanzaLabel === 'Verse 2');
    await screen.waitFor((m) => m.type === 'lyrics' && m.stanzaLabel === 'Verse 2');
    expect(await o.command({ type: 'presentation.show_song', songId: pending.id, stanza: 0 })).toMatchObject({ ok: false, code: 'song' });
  });

  it('6. OBS reconnects after a network drop and gets the latest state', async () => {
    silent();
    const { client } = await signup();
    const { accessToken } = await authorise(client);
    const web = await consoleSocket(client, { listen: false });
    const first = await obsJoined(accessToken);
    first.ws.terminate();
    web.send({ type: 'show.scripture', reference: 'Genesis 1:1' });
    await web.waitFor((m) => m.type === 'now.showing');
    const again = await obs(accessToken);
    again.send({ type: 'obs.session.resume', resumeToken: first.resumeToken });
    const snap = await again.waitFor((m) => m.type === 'obs.session.state');
    expect(snap).toMatchObject({ snapshot: true, sessionId: web.sessionId, state: { item: { reference: 'Genesis 1:1' } } });
    expect(snap.resumeToken).not.toBe(first.resumeToken);
    expect(await db().obsSession.count({ where: { serviceSessionId: web.sessionId } })).toBe(1);
  });

  it('7. two OBS installations see identical, gap-free updates in one session', async () => {
    silent();
    const { client, user } = await signup();
    const web = await consoleSocket(client, { listen: false });
    const a = await obsJoined((await authorise(client, 'Stage PC')).accessToken);
    const b = await obsJoined((await authorise(client, 'Stream PC')).accessToken);
    const start = [a.messages.length, b.messages.length];
    // commands from three clients at once: the server picks one order for everyone
    await Promise.all([
      a.command({ type: 'presentation.show_scripture', reference: 'John 3:16' }),
      b.command({ type: 'presentation.show_scripture', reference: 'Genesis 1:1' }),
      a.command({ type: 'presentation.mode', mode: 'manual' }),
      b.command({ type: 'presentation.clear' }),
    ]);
    await sleep(100);
    const seenA = states(a.messages.slice(start[0]));
    const seenB = states(b.messages.slice(start[1]));
    expect(seenA).toEqual(seenB);
    expect(seenA.length).toBe(4);
    seenA.slice(1).forEach((s, i) => expect(s.sequence).toBe(seenA[i]!.sequence + 1));
    expect(new Set(seenA.map((s) => s.version)).size).toBe(1);
    expect(await db().serviceSession.count({ where: { userId: user.id } })).toBe(1);
    expect(web.sessionId).toBe(seenA[0]!.sessionId);
  });
});

describeDb('protocol rules', () => {
  it('refuses bad tokens, and Bearer tokens sent by a web page', async () => {
    const { client } = await signup();
    const { accessToken } = await authorise(client);
    await expect(socket('/v1/live/ws', { authorization: 'Bearer wrong-token-wrong-token-wrong' }).opened).rejects.toThrow(/401/);
    await expect(socket('/v1/live/ws', { authorization: `Bearer ${accessToken}`, origin: 'https://evil.example' }).opened).rejects.toThrow(/403/);
    await expect(socket('/v1/live/ws', { authorization: 'Bearer wrong-token-wrong-token-wrong', cookie: client.cookieHeader, origin: 'http://localhost:3001' }).opened).rejects.toThrow();
  });

  it('says hello with only what the dock needs, and labels every event with session, sequence and version', async () => {
    silent();
    const { client, email } = await signup();
    const { accessToken } = await authorise(client);
    const idle = await obs(accessToken);
    expect(idle.hello).toMatchObject({ church: 'Grace Chapel', subscription: { state: 'TRIAL', canGoLive: true }, support: 'supported', sessionId: null, sequence: 0, version: 0 });
    expect(JSON.stringify(idle.hello)).not.toContain(email);
    idle.send({ type: 'obs.session.join' });
    expect(await idle.waitFor((m) => m.type === 'obs.session.state')).toMatchObject({ state: null });

    // a session that starts later is announced; OBS joins without reconnecting
    const web = await consoleSocket(client, { listen: false });
    expect(await idle.waitFor((m) => m.type === 'session.started')).toMatchObject({ sessionId: web.sessionId });
    idle.send({ type: 'obs.session.join' });
    await idle.waitFor((m) => m.type === 'obs.session.state' && Boolean(m.state));
    await idle.command({ type: 'presentation.show_scripture', reference: 'John 3:16' });
    idle.send({ type: 'obs.heartbeat', t: 5 });
    await idle.waitFor((m) => m.type === 'obs.heartbeat' && m.t === 5);
    for (const m of idle.messages) for (const k of ['sessionId', 'sequence', 'version']) expect(m, `${m.type} needs ${k}`).toHaveProperty(k);
  });

  it('runs a repeated command once, even after reconnecting', async () => {
    silent();
    const { client } = await signup();
    const { accessToken } = await authorise(client);
    const web = await consoleSocket(client, { listen: false });
    const o = await obsJoined(accessToken);
    await o.command({ type: 'presentation.show_scripture', reference: 'John 3:16' });
    const first = await o.command({ type: 'presentation.next' }, 'same-id');
    const repeat = await o.command({ type: 'presentation.next' }, 'same-id');
    expect(repeat).toMatchObject({ ok: true, sequence: first.sequence });
    o.ws.terminate();
    const again = await obsJoined(accessToken);
    expect(await again.command({ type: 'presentation.next' }, 'same-id')).toMatchObject({ ok: true, sequence: first.sequence });
    expect(again.joined.state!.item.reference).toBe('John 3:17');
    expect(web.messages.filter((m) => m.type === 'now.showing')).toHaveLength(2);
  });

  it('rejects invalid commands without changing state: not joined, unknown translation, bad reference, malformed, oversized', async () => {
    silent();
    const { client } = await signup();
    const { accessToken } = await authorise(client);
    await consoleSocket(client, { listen: false });
    const early = await obs(accessToken);
    expect(await early.command({ type: 'presentation.clear' })).toMatchObject({ ok: false, code: 'not_joined' });
    early.ws.terminate();
    const o = await obsJoined(accessToken);
    const before = o.joined.state!;
    expect(await o.command({ type: 'presentation.version.change', bibleCode: 'WEB' })).toMatchObject({ ok: false }); // trial: KJV only
    expect(await o.command({ type: 'presentation.show_scripture', reference: 'Hezekiah 99:99' })).toMatchObject({ ok: false, code: 'validation' });
    o.send({ type: 'presentation.mode', mode: 'sideways', id: 'x' });
    expect(await o.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'validation' });
    const n = o.messages.length;
    o.send({ type: 'obs.session.resume' });
    expect((await o.waitFor((m) => m.type === 'obs.session.state', n)).state).toEqual(before);
    o.ws.send('x'.repeat(70_000)); // over the 64 KB limit for OBS messages
    expect(await o.closed).toBe(1009);
    // over the gateway's transport limit: the server drops the connection without reading the message
    const huge = await obs(accessToken);
    huge.ws.send('x'.repeat(300_000));
    expect(await huge.closed).toBe(1006);
  });

  it('limits how fast one client can send commands', async () => {
    silent();
    const { client } = await signup();
    const o = await obs((await authorise(client)).accessToken);
    for (let i = 0; i < 80; i++) o.send({ type: 'obs.heartbeat', t: i });
    expect(await o.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'rate_limited' });
  });

  it('saves appearance settings and shares them with every client', async () => {
    silent();
    const { client } = await signup();
    await consoleSocket(client, { listen: false });
    const a = await obsJoined((await authorise(client, 'A')).accessToken);
    const b = await obsJoined((await authorise(client, 'B')).accessToken);
    const appearance = { theme: 'high-contrast', fontSize: 64, textColor: '#FFFFFF', backgroundOpacity: 0.5, align: 'center' };
    expect(await a.command({ type: 'presentation.settings.update', appearance })).toMatchObject({ ok: true });
    expect((await b.waitFor((m) => m.type === 'presentation.settings')).state!.appearance).toMatchObject(appearance);
    expect(json(await client.req('GET', '/v1/settings/presentation'))).toMatchObject({ appearance, theme: 'classic' });
    a.send({ type: 'presentation.settings.update', id: 'bad', appearance: { textColor: 'url(javascript:alert(1))' } });
    expect(await a.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'validation' });
  });

  it('OBS can act on suggestions in manual mode', async () => {
    setSpeechFactory(async () => new MockSpeech('MOCK', ['please turn with me to John 3:16'], { chunksPerLine: 3 }));
    const { client } = await signup();
    const web = await consoleSocket(client, { mode: 'manual' });
    const o = await obsJoined((await authorise(client)).accessToken);
    await web.audio(4);
    const s = await o.waitFor((m) => m.type === 'presentation.suggestion' && (m.scripture as unknown[]).length > 0);
    const [first] = s.scripture as Array<{ id: string; reference: string; confidence: number }>;
    expect(first).toMatchObject({ reference: 'John 3:16' });
    expect(await o.command({ type: 'suggestion.accept', suggestionId: first!.id })).toMatchObject({ ok: true });
    await o.waitFor(isScripture('John 3:16'));
  });
});

describeDb('sessions, entitlement, audio and usage', () => {
  it('moving from presenting to listening keeps the session and its OBS clients, and counts only listening time', async () => {
    silent();
    const { client } = await signup();
    const web = await consoleSocket(client, { listen: false });
    const o = await obsJoined((await authorise(client)).accessToken);
    await sleep(2100);
    web.send({ type: 'session.listen', on: true });
    const on = await o.waitFor((m) => m.state?.listening === true);
    expect(on.state).toMatchObject({ sessionId: web.sessionId, audioPublisher: { kind: 'console' } });
    await web.audio(2);
    web.send({ type: 'session.listen', on: false });
    await o.waitFor((m) => m.state?.listening === false && m.state.sequence > on.state!.sequence);
    web.send({ type: 'session.stop' });
    await o.waitFor((m) => m.type === 'session.stopped');
    const ledger = await db().usageLedger.findMany({ where: { serviceSessionId: web.sessionId } });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]!.seconds).toBeLessThanOrEqual(1);
  });

  it('OBS starts a session; the console joins it, and no second session or usage record is created', async () => {
    silent();
    const { client, user } = await signup();
    const o = await obs((await authorise(client)).accessToken);
    expect(await o.command({ type: 'obs.session.start', listen: true })).toMatchObject({ ok: true });
    const joined = await o.waitFor((m) => m.type === 'obs.session.state' && Boolean(m.state));
    expect(joined.state!.audioPublisher).toMatchObject({ kind: 'obs', label: 'Sound desk' });
    await o.audio(2);

    const web = await consoleSocket(client, { listen: false });
    expect(web.sessionId).toBe(joined.sessionId);
    web.send({ type: 'show.scripture', reference: 'John 3:16' });
    await o.waitFor(isScripture('John 3:16'));
    await web.waitFor((m) => m.type === 'now.showing');
    // a second console is still refused: one entitlement
    const second = await consoleSocket(client, null);
    second.send({ type: 'session.start', mode: 'auto', language: 'English' });
    expect(await second.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'session_active' });
    // …and so is a second, different session
    expect(await o.command({ type: 'obs.session.start', listen: false })).toMatchObject({ ok: false, code: 'session_active' });

    expect(await o.command({ type: 'obs.session.stop' })).toMatchObject({ ok: true });
    await web.waitFor((m) => m.type === 'listening.state' && m.state === ('stopped' as unknown));
    expect(await db().serviceSession.count({ where: { userId: user.id } })).toBe(1);
    expect(await db().usageLedger.count({ where: { userId: user.id } })).toBe(1);
  });

  it('only one client sends audio: a second is refused, takeover is explicit, and usage is counted once', async () => {
    const heard: number[] = [];
    setSpeechFactory(async () => ({ name: 'COUNT', connect: async () => ({ send: (b: Buffer) => void heard.push(b.length), close: () => undefined }) }));
    const { client, user } = await signup();
    const web = await consoleSocket(client);
    const o = await obsJoined((await authorise(client)).accessToken);
    await web.audio(2);
    await o.audio(5); // not the publisher: dropped
    expect(await o.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'not_publisher' });
    await sleep(50);
    expect(heard).toHaveLength(2);

    const refused = await o.command({ type: 'obs.audio.start' });
    expect(refused).toMatchObject({ ok: false, code: 'publisher_active' });
    expect(String(refused.message)).toMatch(/console/i);
    expect(await o.command({ type: 'obs.audio.start', takeover: true })).toMatchObject({ ok: true });
    await web.waitFor((m) => m.type === 'presentation.state' && m.state?.audioPublisher?.kind === 'obs');
    await web.audio(3); // the old publisher is now dropped
    await o.audio(3);
    await sleep(50);
    expect(heard).toHaveLength(5);

    web.send({ type: 'session.stop' });
    await o.waitFor((m) => m.type === 'session.stopped');
    const rows = await db().usageLedger.findMany({ where: { userId: user.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.seconds).toBeLessThanOrEqual(3);
  });

  it('closing the console keeps the session while OBS is attached, and the last client leaving ends it', async () => {
    silent();
    const { client } = await signup();
    const web = await consoleSocket(client, { listen: false });
    const { accessToken } = await authorise(client);
    const o = await obsJoined(accessToken);
    await o.command({ type: 'presentation.show_scripture', reference: 'John 3:16' });
    web.ws.terminate();
    await sleep(5600); // past the 5 s resume grace used in tests
    expect(json<{ state: State | null }>(await app.inject({ url: '/v1/obs/sessions/current', headers: { authorization: `Bearer ${accessToken}` } })).state?.sessionId).toBe(web.sessionId);
    o.send({ type: 'obs.session.leave' });
    await expect.poll(async () => (await db().serviceSession.findUniqueOrThrow({ where: { id: web.sessionId } })).endedAt, { timeout: 8000 }).not.toBeNull();
    expect(json(await app.inject({ url: '/v1/obs/sessions/current', headers: { authorization: `Bearer ${accessToken}` } }))).toEqual({ state: null });
  }, 25_000);

  it('a stopped session clears OBS, and a later session has a higher version', async () => {
    silent();
    const { client } = await signup();
    const o = await obs((await authorise(client)).accessToken);
    const one = await consoleSocket(client, { listen: false });
    o.send({ type: 'obs.session.join' });
    const first = await o.waitFor((m) => m.type === 'obs.session.state' && Boolean(m.state));
    await o.command({ type: 'presentation.show_scripture', reference: 'John 3:16' });
    one.send({ type: 'session.stop' });
    const stopped = await o.waitFor((m) => m.type === 'session.stopped');
    expect(stopped.state).toMatchObject({ item: { type: 'waiting' }, audioPublisher: null });
    one.ws.close();
    const from = o.messages.length;
    await consoleSocket(client, { listen: false });
    const next = await o.waitFor((m) => m.type === 'session.started', from);
    expect(next.version as number).toBeGreaterThan(first.version as number);
  });

  it('REST join, current, resume and leave work, and a resume token cannot be used by another church', async () => {
    silent();
    const a = await signup();
    const b = await signup();
    const ta = (await authorise(a.client)).accessToken;
    const tb = (await authorise(b.client)).accessToken;
    const call = (url: string, token: string, payload?: object) => app.inject({ method: payload ? 'POST' : 'GET', url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
    expect((await call('/v1/obs/sessions/join', ta, {})).statusCode).toBe(404);
    const web = await consoleSocket(a.client, { listen: false });
    const joined = json<{ state: State; resumeToken: string }>(await call('/v1/obs/sessions/join', ta, {}));
    expect(joined.state.sessionId).toBe(web.sessionId);
    expect((await call('/v1/obs/sessions/resume', tb, { resumeToken: joined.resumeToken })).statusCode).toBe(404);
    const resumed = json<{ state: State; resumeToken: string }>(await call('/v1/obs/sessions/resume', ta, { resumeToken: joined.resumeToken }));
    expect(resumed.state.sessionId).toBe(web.sessionId);
    expect((await call('/v1/obs/sessions/resume', ta, { resumeToken: joined.resumeToken })).statusCode).toBe(404); // rotated
    expect(json(await call('/v1/obs/sessions/current', tb))).toEqual({ state: null });
    expect((await call('/v1/obs/sessions/leave', ta, {})).statusCode).toBe(204);
    expect((await db().obsSession.findFirstOrThrow({ where: { serviceSessionId: web.sessionId } })).leftAt).not.toBeNull();
  });
});

describeDb('a console that is open but idle', () => {
  it('follows a session that OBS starts later, and never starts one itself', async () => {
    silent();
    const { client, user } = await signup();
    const web = await consoleSocket(client, null);
    web.send({ type: 'session.watch' });
    web.send({ type: 'ping', t: 1 });
    await web.waitFor((m) => m.type === 'pong');
    expect(web.messages.map((m) => m.type)).toEqual(['pong']); // nothing live: no session and no error
    expect(await db().serviceSession.count({ where: { userId: user.id } })).toBe(0);

    const o = await obs((await authorise(client)).accessToken);
    await o.command({ type: 'obs.session.start', listen: false });
    const started = await web.waitFor((m) => m.type === 'session.started');
    expect(started).toMatchObject({ sessionId: o.messages.find((m) => m.state)!.sessionId });
    await web.waitFor((m) => m.type === 'presentation.state' && m.snapshot === true);
    await o.command({ type: 'presentation.show_scripture', reference: 'John 3:16' });
    await web.waitFor((m) => m.type === 'now.showing');
    web.send({ type: 'control.next' });
    await o.waitFor(isScripture('John 3:17'));

    // it keeps watching after that session ends
    await o.command({ type: 'obs.session.stop' });
    await web.waitFor((m) => m.type === 'listening.state' && m.state === ('stopped' as unknown));
    const from = web.messages.length;
    await o.command({ type: 'obs.session.start', listen: false });
    await web.waitFor((m) => m.type === 'session.started', from);
    expect(await db().serviceSession.count({ where: { userId: user.id } })).toBe(2);
  });

  it('rejoins with its resume token, and stays quiet when another console is in control', async () => {
    silent();
    const { client } = await signup();
    const o = await obs((await authorise(client)).accessToken);
    await o.command({ type: 'obs.session.start', listen: false });
    const first = await consoleSocket(client, null);
    first.send({ type: 'session.watch' });
    const joined = await first.waitFor((m) => m.type === 'session.started');

    const other = await consoleSocket(client, null);
    other.send({ type: 'session.watch' });
    other.send({ type: 'ping', t: 1 });
    await other.waitFor((m) => m.type === 'pong');
    expect(other.messages.map((m) => m.type)).toEqual(['pong']);

    // the server may not have noticed that the first socket is gone
    const again = await consoleSocket(client, null);
    again.send({ type: 'session.watch', resumeToken: joined.resumeToken });
    expect(await again.waitFor((m) => m.type === 'session.started')).toMatchObject({ clientId: joined.clientId });
  });

  it('can still start its own session while watching', async () => {
    silent();
    const { client, user } = await signup();
    const web = await consoleSocket(client, null);
    web.send({ type: 'session.watch' });
    web.send({ type: 'session.start', mode: 'manual', language: 'English', listen: false });
    await web.waitFor((m) => m.type === 'session.started');
    web.send({ type: 'show.scripture', reference: 'John 3:16' });
    await web.waitFor((m) => m.type === 'now.showing');
    await sleep(100);
    expect(web.messages.filter((m) => m.type === 'session.started')).toHaveLength(1);
    expect(web.messages.filter((m) => m.type === 'now.showing')).toHaveLength(1);
    expect(await db().serviceSession.count({ where: { userId: user.id } })).toBe(1);
  });

  it('is told how many OBS clients are attached', async () => {
    silent();
    const { client } = await signup();
    const web = await consoleSocket(client, { listen: false });
    await web.waitFor((m) => m.type === 'obs.presence' && m.clients === 0);
    const o = await obsJoined((await authorise(client)).accessToken);
    await web.waitFor((m) => m.type === 'obs.presence' && m.clients === 1);
    const from = web.messages.length;
    o.send({ type: 'obs.session.leave' });
    await web.waitFor((m) => m.type === 'obs.presence' && m.clients === 0, from);
  });
});

describeDb('subscription, revocation and failover', () => {
  it('an inactive subscription cannot join or start, but a running service can still be resumed', async () => {
    silent();
    const { client, user } = await signup();
    const { accessToken } = await authorise(client);
    await consoleSocket(client, { listen: false });
    const o = await obsJoined(accessToken);
    await db().subscription.update({ where: { userId: user.id }, data: { state: 'EXPIRED' } });
    o.ws.terminate();

    const back = await obs(accessToken);
    expect(back.hello).toMatchObject({ subscription: { state: 'EXPIRED', canGoLive: false } });
    back.send({ type: 'obs.session.join' });
    expect(await back.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'subscription_inactive' });
    expect(await back.command({ type: 'obs.session.start', listen: false })).toMatchObject({ ok: false, code: 'subscription_inactive' });
    back.send({ type: 'obs.session.resume', resumeToken: o.resumeToken });
    await back.waitFor((m) => m.type === 'obs.session.state' && Boolean(m.state));
    expect(await back.command({ type: 'obs.audio.start' })).toMatchObject({ ok: false, code: 'usage_exhausted' });
  });

  it.each(['PAUSED', 'EXPIRED'] as const)('%s: no new session from OBS', async (state) => {
    silent();
    const { client, user } = await signup();
    await db().subscription.update({ where: { userId: user.id }, data: { state } });
    const o = await obs((await authorise(client)).accessToken);
    expect(await o.command({ type: 'obs.session.start', listen: true })).toMatchObject({ ok: false, code: 'subscription_inactive' });
    expect(await db().serviceSession.count({ where: { userId: user.id } })).toBe(0);
  });

  it('used-up talk time blocks listening from OBS, including in a present-only session', async () => {
    silent();
    const { client, user } = await signup();
    await db().usageLedger.create({ data: { userId: user.id, seconds: 3600, occurredAt: new Date() } });
    const o = await obs((await authorise(client)).accessToken);
    expect(await o.command({ type: 'obs.session.start', listen: true })).toMatchObject({ ok: false, code: 'usage_exhausted' });
    expect(await o.command({ type: 'obs.session.start', listen: false })).toMatchObject({ ok: true });
    expect(await o.command({ type: 'obs.audio.start' })).toMatchObject({ ok: false, code: 'usage_exhausted' });
  });

  it('revoking a connection closes its socket promptly, and only that one', async () => {
    silent();
    const { client } = await signup();
    const [t1, t2] = [await authorise(client, 'One'), await authorise(client, 'Two')];
    const o1 = await obs(t1.accessToken);
    const o2 = await obs(t2.accessToken);
    expect(json<{ items: Array<{ id: string; online: boolean }> }>(await client.req('GET', '/v1/obs/connections')).items.every((c) => c.online)).toBe(true);
    await client.req('DELETE', `/v1/obs/connections/${t1.connectionId}`);
    expect(await o1.waitFor((m) => m.type === 'force_logout', 0, 2000)).toMatchObject({ reason: 'revoked-by-owner' });
    expect(await o1.closed).toBe(4001);
    expect(o2.ws.readyState).toBe(WebSocket.OPEN);
    await expect.poll(async () => json<{ items: Array<{ online: boolean }> }>(await client.req('GET', '/v1/obs/connections')).items.map((c) => c.online)).toEqual([true]);
  });

  it('suspending the account signs out the live console as well as OBS', async () => {
    silent();
    const { client: admin } = await adminClient('SUPER');
    const { client, user } = await signup();
    const web = await consoleSocket(client, { listen: false });
    const o = await obsJoined((await authorise(client)).accessToken);
    await admin.req('POST', `/v1/admin/customers/${user.id}/actions`, { type: 'suspend', reason: 'Chargeback review' });
    expect(await web.waitFor((m) => m.type === 'force_logout')).toBeTruthy();
    expect(await web.closed).toBe(4001);
    expect(await o.closed).toBe(4001);
  });

  it('a second socket from the same connection replaces the first, instead of adding a client', async () => {
    silent();
    const { client } = await signup();
    const { accessToken } = await authorise(client);
    const a = await obs(accessToken);
    const b = await obs(accessToken);
    expect(await a.closed).toBe(4009);
    expect(b.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('speech failover reaches OBS, never silently', async () => {
    setSpeechFactory(async (slot) => (slot === 'SPEECH_PRIMARY' ? new MockSpeech('MOCK_PRIMARY', [], { failAfterChunks: 2 }) : new MockSpeech('MOCK_BACKUP', [])));
    const { client } = await signup();
    const web = await consoleSocket(client);
    const o = await obsJoined((await authorise(client)).accessToken);
    await web.audio(6);
    await o.waitFor((m) => m.type === 'BACKUP_SPEECH');
    expect(await o.waitFor((m) => m.type === 'provider.status' && m.backup === true)).toMatchObject({ provider: 'MOCK_BACKUP' });
  });

  it('never stores or logs audio or transcripts for OBS sessions', async () => {
    setSpeechFactory(async () => new MockSpeech('MOCK', ['a very distinctive private prayer sentence', 'turn to John 3:16'], { chunksPerLine: 2 }));
    const { client, user } = await signup();
    const o = await obs((await authorise(client)).accessToken);
    await o.command({ type: 'obs.session.start', listen: true });
    await o.audio(6);
    await o.waitFor(isScripture('John 3:16'));
    await o.command({ type: 'obs.session.stop' });
    const stored = JSON.stringify([
      await db().serviceSession.findMany({ where: { userId: user.id }, include: { events: true, obsSessions: true } }),
      await db().obsAuditEvent.findMany({ where: { userId: user.id } }),
    ]);
    expect(stored).not.toMatch(/distinctive private prayer/);
    expect(JSON.stringify(o.messages)).not.toMatch(/distinctive private prayer/);
  });
});

describe('test isolation', () => {
  it('needs TEST_DATABASE_URL for the live suites above', () => {
    expect(process.env.DATABASE_URL).toMatch(/test|invalid/);
  });
});
