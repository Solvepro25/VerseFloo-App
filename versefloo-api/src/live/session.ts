/**
 * One live service session: speech provider with failover, detection, decisions, shared
 * presentation state, audience output and usage metering. Audio and transcripts exist only in
 * memory here; nothing is persisted or logged except metadata (what was shown, when, how it was
 * triggered).
 *
 * The process that holds the church's lock owns the session and is the only writer of its state.
 * The console that started the session talks to it directly. OBS and consoles that join later
 * ("members") use live/link.ts. Every change runs through one queue, so the server decides the
 * order (docs/OBS_ARCHITECTURE.md).
 */
import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import { env } from '../config/env.js';
import { formatRef, parseOne, passageId, type ScriptureRef } from '../domain/bible/reference-parser.js';
import { CommandLog, SerialQueue } from '../domain/commands.js';
import { decide, shouldFollowSong, type Candidate, type Thresholds } from '../domain/decision.js';
import { initialState, nextState, type Appearance, type PresentationPatch, type PresentationState } from '../domain/presentation.js';
import { crossedWarnings, TalkClock } from '../domain/usage.js';
import { AppearanceSettings } from '../http/schemas.js';
import { bibleApi } from '../integrations/bible/index.js';
import { reportError } from '../integrations/errors/index.js';
import { reasoningProvider } from '../integrations/reasoning/index.js';
import { speechProvider, type SpeechStream, type Transcript } from '../integrations/speech/index.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { db } from '../lib/db.js';
import { acquireLock, redis, refreshLock, releaseLock } from '../lib/redis.js';
import { channels, clearPresentationState, nextSessionVersion, publish, savePresentationState, setAudienceState, subscribe } from '../realtime/bus.js';
import { usageFor } from '../services/accounts.js';
import { getPassage, searchQuote, usableVersion } from '../services/bible.js';
import { thresholds as loadThresholds } from '../integrations/provider-config.js';
import { Detector, type SetSong } from './detector.js';
import { reply, SessionError, type CommandResult, type Inbound, type Member, type Outbound, type SessionCommand, type Snapshot, type SongFollow, type Usage } from './link.js';
import type { AudienceMessage, ClientMessage, ServerMessage, Suggestion } from './protocol.js';

export { SessionError };

const TICK_MS = 10_000;
const LOCK_TTL_MS = 45_000;
const RENEW_MS = 15_000;
/** Gateways report their members every 20 s. A member not seen for this long has gone. */
const MEMBER_TIMEOUT_MS = 60_000;
const MAX_PENDING_AUDIO = 50;
const BACKPRESSURE_BYTES = 1_000_000;
const REMEMBERED_COMMANDS = 500;
const UNAVAILABLE = 'bible_source_unavailable';

type Trigger = 'AUTO' | 'MANUAL' | 'SUGGESTION_ACCEPTED';
type Current = { kind: 'scripture'; ref: ScriptureRef; code: string } | { kind: 'song'; songId: string; stanza: number } | null;
type Attached = Member & { resumeHash: string | null; lastSeen: number; /** when its connection dropped; it may come back within the grace period */ goneAt: number | null };

export const sessions = new Map<string, LiveSession>();
const byResume = new Map<string, string>();

const graceMs = () => env().LIVE_RESUME_GRACE_SECONDS * 1000;

export class LiveSession {
  readonly resumeToken = randomToken(24);
  readonly consoleMember: Member;
  socket: WebSocket | null = null;
  stt: { name: string; stream: SpeechStream | null; backup: boolean } = { name: 'none', stream: null, backup: false };
  ended = false;

  private state: PresentationState;
  private readonly queue = new SerialQueue();
  private readonly outbox = new SerialQueue();
  private readonly commands = new CommandLog<CommandResult>(REMEMBERED_COMMANDS);
  private readonly clock = new TalkClock(env().LIVE_IDLE_TIMEOUT_SECONDS);
  private readonly members = new Map<string, Attached>();

  private startedAt = new Date();
  private listenStartedAt = new Date();
  private lastAudioAt: Date | null = null;
  private lastTranscriptAt = Date.now();
  private lastVoiceAt: number | null = null;
  private latencyMs: number | null = null;
  private speechSince: number | null = null;
  /** Changes whenever listening stops, so a speech connection that finishes late is closed, not used. */
  private speechRun = 0;
  private baseUsed = 0;
  private allowance = 0;
  private lastTickUsed = 0;
  private warned = new Set<string>();
  private pendingAudio: Buffer[] = [];
  private current: Current = null;
  private suggestions = new Map<string, Candidate & { ref: ScriptureRef }>();
  private follow: { songId: string; stanza: number; confidence: number } | null = null;
  private set: SetSong[] = [];
  private thresholds: Thresholds = { autoShow: 0.85, suggest: 0.6, songLock: 0.75 };
  private failoverLatencyMs = 4000;
  private detector!: Detector;
  private timers: NodeJS.Timeout[] = [];
  private unsubscribe: Array<() => Promise<void>> = [];
  /** The console that started the session is attached, or within its resume grace period. */
  private consoleHeld: boolean;
  private emptySince: number | null = null;
  private failovers = 0;
  private lastActivityAt = Date.now();

  private constructor(
    readonly id: string,
    readonly userId: string,
    readonly deviceId: string | null,
    readonly language: string,
    readonly sampleRate: number,
    init: { version: number; mode: 'auto' | 'manual'; bibleCode: string; appearance: Appearance | null; hosted: boolean },
  ) {
    this.consoleMember = { clientId: `console:${id}`, kind: 'console', label: 'the web console' };
    this.consoleHeld = !init.hosted;
    this.state = initialState({ sessionId: id, version: init.version, bibleCode: init.bibleCode, mode: init.mode, appearance: init.appearance });
  }

  get listening() {
    return this.state.listening;
  }

  /* ───────────── lifecycle ───────────── */

  /**
   * Start a session. `host` is the OBS client that asked for it; without one, the console that
   * called this is attached next. The lock is taken first, so a refused start leaves no record.
   */
  static async start(user: { id: string; deviceId: string | null }, msg: Extract<ClientMessage, { type: 'session.start' }>, host: Member | null = null): Promise<LiveSession> {
    const usage = await usageFor(user.id);
    if (msg.listen && !usage.canStartSession) throw noTalkTime(usage.remainingSeconds);
    await assertLanguage(msg.language);
    const u = await db().user.findUniqueOrThrow({ where: { id: user.id } });
    const code = await firstUsable(user.id, [msg.bibleCode, u.defaultBibleCode]);
    const appearance = AppearanceSettings.safeParse(u.presentationAppearance);

    const id = randomUUID();
    const lockKey = `vf:live:lock:${user.id}`;
    if (!(await acquireLock(lockKey, id, LOCK_TTL_MS))) throw new SessionError('session_active', 'A live session is already running for this church. Stop it first.');
    let s: LiveSession | null = null;
    try {
      const version = await nextSessionVersion(user.id);
      await db().serviceSession.create({ data: { id, userId: user.id, deviceId: user.deviceId, language: msg.language, mode: msg.mode, sttProvider: 'pending' } });
      s = new LiveSession(id, user.id, user.deviceId, msg.language, msg.sampleRate ?? env().LIVE_SAMPLE_RATE, { version, mode: msg.mode, bibleCode: code, appearance: appearance.success ? appearance.data : null, hosted: host !== null });
      s.baseUsed = s.lastTickUsed = usage.usedSeconds;
      s.allowance = usage.allowanceSeconds;
      await s.prepare();
      if (host) s.markEmpty(); // ends by itself if the host never joins
      if (msg.listen) s.beginListening(host ?? s.consoleMember);
      s.emit('session.started');
      if (msg.listen) await s.connectSpeech(false);
      return s;
    } catch (e) {
      if (s) await s.end('start-failed');
      else await releaseLock(lockKey, id);
      throw e;
    }
  }

  /** Load what the pipeline needs, then start the timers and subscriptions. */
  private async prepare() {
    const lockKey = `vf:live:lock:${this.userId}`;
    sessions.set(this.id, this);
    byResume.set(sha256(this.resumeToken), this.id);
    this.timers.push(
      setInterval(() => {
        refreshLock(lockKey, this.id, LOCK_TTL_MS)
          .then(async (held) => {
            // another process took over: stop writing at once
            if (!held) return this.end('lock-lost');
            if (!this.ended) await this.outbox.run(() => savePresentationState(this.userId, this.state));
          })
          .catch((e: unknown) => reportError(e, { area: 'live-renew' }));
        this.dropSilentMembers();
      }, RENEW_MS),
    );
    const t = await loadThresholds();
    this.thresholds = { autoShow: t.autoShow, suggest: t.suggest, songLock: t.songLock };
    this.failoverLatencyMs = t.failoverLatencyMs;
    const reasoning = await reasoningProvider().catch(() => null);
    this.detector = new Detector(
      {
        passage: async (c, ref) => getPassage(c, formatRef(ref), { userId: this.userId }).catch(() => null),
        quoteSearch: async (c, words) => {
          const v = await db().bibleVersion.findUnique({ where: { code: c } });
          return v && v.source === 'LOCAL' ? searchQuote(v.id, words) : [];
        },
        reasoning: reasoning
          ? async (text, recent, songTitles) => {
              try {
                return (await reasoning.extract({ text, language: this.language, recentReferences: recent, songTitles })).candidates;
              } catch (e) {
                reportError(e, { area: 'reasoning' });
                this.warn('REASONING_PAUSED', 'Paraphrase detection is paused. Spoken references still work.');
                return [];
              }
            }
          : null,
      },
      { reasoningPerHour: t.reasoningBudgetPerHour },
    );
    await this.loadSet();
    this.unsubscribe.push(await subscribe(channels.control(this.userId), (m) => this.onControl(m as { type: string; deviceId?: string | null; reason?: string })));
    this.unsubscribe.push(await subscribe(channels.liveIn(this.id), (m) => this.onInbound(m as Inbound)));
    this.timers.push(setInterval(() => void this.tick(), TICK_MS));
  }

  static resume(token: string, userId: string): LiveSession | null {
    const id = byResume.get(sha256(token));
    const s = id ? sessions.get(id) : undefined;
    if (!s || s.userId !== userId || s.ended || s.joinedConsole()) return null;
    return s;
  }

  attach(socket: WebSocket, resumed: boolean) {
    this.socket = socket;
    this.consoleHeld = true;
    this.emptySince = null;
    this.send({ type: 'session.started', sessionId: this.id, resumeToken: this.resumeToken, mode: this.state.mode, provider: this.stt.name, resumed, clientId: this.consoleMember.clientId });
    this.send(this.listeningState());
    this.send({ type: 'presentation.state', snapshot: true, state: this.state });
    this.send({ type: 'obs.presence', clients: this.obsClients() });
    void this.tick();
    if (this.follow) void this.emitFollow();
  }

  /** Socket closed without session.stop: keep the session for the resume grace period. */
  detach(socket: WebSocket) {
    if (this.socket !== socket) return; // already replaced by a resumed socket
    this.socket = null;
    const goneAt = Date.now();
    if (!this.hasClients()) this.markEmpty();
    this.after(graceMs(), () => {
      if (this.socket) return;
      this.consoleHeld = false;
      this.releasePublisher(this.consoleMember.clientId, goneAt);
    });
  }

  private after(ms: number, fn: () => void) {
    const t = setTimeout(() => {
      if (!this.ended) fn();
    }, ms);
    t.unref();
    this.timers.push(t);
  }

  private hasClients() {
    return this.socket !== null || [...this.members.values()].some((m) => m.goneAt === null);
  }

  /** End the session if nobody is attached for the whole grace period. */
  private markEmpty() {
    const since = Date.now();
    this.emptySince = since;
    this.after(graceMs(), () => {
      if (this.emptySince === since) void this.end('disconnect');
    });
  }

  async end(reason: string) {
    if (this.ended) return;
    this.ended = true;
    this.speechRun++;
    for (const t of this.timers) clearInterval(t);
    this.stt.stream?.close();
    this.stt.stream = null;
    this.pendingAudio = [];
    await Promise.allSettled(this.unsubscribe.map((off) => off()));
    sessions.delete(this.id);
    byResume.delete(sha256(this.resumeToken));
    const endedAt = this.emptySince ? new Date(this.emptySince) : new Date();
    // present-only time never uses talk time
    this.clock.stop(endedAt);
    const seconds = this.clock.seconds(endedAt);
    try {
      await db().$transaction([
        db().serviceSession.update({ where: { id: this.id }, data: { endedAt, durationSeconds: seconds, endReason: reason, failovers: this.failovers, sttProvider: this.stt.name, metrics: { failovers: this.failovers } } }),
        db().usageLedger.upsert({ where: { serviceSessionId: this.id }, create: { userId: this.userId, serviceSessionId: this.id, seconds, occurredAt: this.startedAt }, update: { seconds } }),
        db().obsSession.updateMany({ where: { serviceSessionId: this.id, leftAt: null }, data: { leftAt: endedAt } }),
      ]);
    } catch (e) {
      reportError(e, { area: 'live-metering' });
    }
    // tell every client before another session can start
    this.state = nextState(this.state, { item: { type: 'waiting' }, listening: false, provider: null, backup: false, audioPublisher: null });
    await this.outbox
      .run(async () => {
        await clearPresentationState(this.userId, this.id);
        await this.out({ t: 'event', type: 'session.stopped', state: this.state });
      })
      .catch((e: unknown) => reportError(e, { area: 'live-state' }));
    this.send({ type: 'listening.state', state: 'stopped', provider: null, backup: false });
    await releaseLock(`vf:live:lock:${this.userId}`, this.id).catch((e: unknown) => reportError(e, { area: 'live-lock' }));
  }

  /* ───────────── messages out ───────────── */

  private out(m: Outbound) {
    return publish(channels.live(this.userId), m);
  }

  private obsClients() {
    return [...this.members.values()].filter((m) => m.kind === 'obs' && m.goneAt === null).length;
  }

  private joinedConsole() {
    return [...this.members.values()].find((m) => m.kind === 'console' && m.goneAt === null);
  }

  /** To the console: the one that started the session, or one that joined it. */
  send(m: ServerMessage, droppable = false) {
    if (this.joinedConsole()) void this.out({ t: 'console', message: m }).catch(() => undefined);
    const s = this.socket;
    if (!s || s.readyState !== 1) return;
    if (droppable && s.bufferedAmount > BACKPRESSURE_BYTES) return; // backpressure: drop non-critical updates
    s.send(JSON.stringify(m));
  }

  /** Short-lived information for OBS clients. It carries the current order but does not change it. */
  private info(type: string, data: Record<string, unknown>) {
    const { sessionId, version, sequence } = this.state;
    void this.out({ t: 'info', type, sessionId, version, sequence, data }).catch(() => undefined);
  }

  /** Save the current state, then publish it. Both happen in order, so clients never see states out of order. */
  private emit(type: string) {
    const state = this.state;
    void this.outbox
      .run(async () => {
        if (this.ended) return;
        await savePresentationState(this.userId, state);
        await this.out({ t: 'event', type, state });
      })
      .catch((e: unknown) => reportError(e, { area: 'live-state' }));
  }

  /** The only place where the state of a running session changes. */
  private commit(type: string, patch: PresentationPatch) {
    if (this.ended) return;
    this.state = nextState(this.state, patch);
    this.emit(type);
    this.send({ type: 'presentation.state', snapshot: false, state: this.state });
  }

  warn(code: Extract<ServerMessage, { type: 'warning' }>['code'], message: string) {
    this.send({ type: 'warning', code, message });
    this.info(code === 'BACKUP_SPEECH' ? 'BACKUP_SPEECH' : 'warning', { code, message });
  }

  private listeningState(): Extract<ServerMessage, { type: 'listening.state' }> {
    return { type: 'listening.state', state: !this.listening ? 'paused' : this.stt.stream ? 'listening' : 'reconnecting', provider: this.listening ? this.stt.name : null, backup: this.stt.backup };
  }

  private providerChanged(state: 'listening' | 'reconnecting' | 'paused') {
    const provider = this.listening && this.stt.stream ? this.stt.name : null;
    if (provider !== this.state.provider || this.stt.backup !== this.state.backup) this.commit('presentation.state', { provider, backup: this.stt.backup });
    this.info('provider.status', { state, provider, backup: this.stt.backup, latencyMs: this.latencyMs });
  }

  /* ───────────── commands in ───────────── */

  private result(): { sequence: number; version: number } {
    return { sequence: this.state.sequence, version: this.state.version };
  }

  /** Run a command in order, and only once for each client and command ID. */
  run(from: Member, commandId: string | null, command: SessionCommand): Promise<CommandResult> {
    const work = () =>
      this.queue.run(async (): Promise<CommandResult> => {
        if (this.ended && command.type !== 'stop') return { ok: false, code: 'no_session', message: 'The live session has ended.', ...this.result() };
        try {
          const snapshot = await this.execute(from, command);
          return { ok: true, ...this.result(), ...(snapshot ? { snapshot } : {}) };
        } catch (e) {
          if (e instanceof SessionError) return { ok: false, code: e.code, message: e.message, ...this.result() };
          reportError(e, { area: 'live-command', command: command.type });
          return { ok: false, code: 'internal', message: 'Something went wrong', ...this.result() };
        }
      });
    return commandId ? this.commands.once(from.clientId, commandId, work) : work();
  }

  private onInbound(m: Inbound) {
    const member = this.members.get(typeof m.from === 'string' ? m.from : m.from.clientId);
    if (member) member.lastSeen = Date.now();
    if (m.t === 'audio') this.audio(m.from, Buffer.from(m.data, 'base64'));
    if (m.t === 'command') void this.run(m.from, m.commandId, m.command).then((r) => reply(m, r)).catch((e: unknown) => reportError(e, { area: 'live-reply' }));
  }

  /** Messages from the console that started the session. */
  async handle(msg: ClientMessage, commandId: string | null = null) {
    if (msg.type === 'audio.chunk') return void this.audio(this.consoleMember.clientId, Buffer.from(msg.data, 'base64'));
    const command = toCommand(msg, this.sampleRate);
    if (!command) return;
    const r = await this.run(this.consoleMember, commandId, command);
    for (const m of consoleReplies(r, commandId)) this.send(m);
  }

  private async execute(from: Member, c: SessionCommand): Promise<Snapshot | undefined> {
    if (c.type !== 'snapshot' && c.type !== 'leave') this.lastActivityAt = Date.now();
    switch (c.type) {
      case 'join':
        return this.join(from, c.resumeToken);
      case 'leave':
        this.leave(from.clientId, c.explicit);
        return undefined;
      case 'snapshot':
        return this.snapshot(from.clientId);
      case 'stop':
        await this.end('stopped');
        return undefined;
      case 'mode':
        this.commit('presentation.state', { mode: c.mode });
        return undefined;
      case 'clear':
        this.current = null;
        await this.show({ type: 'waiting' }, 'MANUAL', { kind: 'CLEAR' });
        return undefined;
      case 'step':
        await this.step(c.delta);
        return undefined;
      case 'show_scripture': {
        const ref = parseOne(c.reference);
        if (!ref) throw new SessionError('validation', 'That reference was not recognised.');
        await this.showScripture(ref, c.bibleCode?.toUpperCase() ?? this.state.bibleCode, 'MANUAL', null);
        return undefined;
      }
      case 'show_song':
        await this.loadSet();
        await this.showSong(c.songId, c.stanza, 'MANUAL', null);
        return undefined;
      case 'suggestion': {
        const s = this.suggestions.get(c.suggestionId);
        if (!s) throw new SessionError('suggestion', 'That suggestion is no longer available.');
        this.suggestions.delete(c.suggestionId);
        if (c.action === 'accept') await this.showScripture(s.ref, this.state.bibleCode, 'SUGGESTION_ACCEPTED', s.confidence);
        await this.emitSuggestions();
        return undefined;
      }
      case 'version': {
        // check permission first: a translation the church may not use never enters the shared state
        const version = await usableVersion(c.bibleCode, this.userId).catch((e: unknown) => {
          throw new SessionError('passage', e instanceof Error ? e.message : 'That translation is not available.');
        });
        if (this.current?.kind === 'scripture') await this.showScripture(this.current.ref, version.code, 'MANUAL', null, { bibleCode: version.code });
        else this.commit('presentation.state', { bibleCode: version.code });
        return undefined;
      }
      case 'settings':
        await db().user.update({ where: { id: this.userId }, data: { presentationAppearance: c.appearance as object } });
        this.commit('presentation.settings', { appearance: c.appearance });
        return undefined;
      case 'reload_settings': {
        const u = await db().user.findUniqueOrThrow({ where: { id: this.userId }, select: { presentationAppearance: true } });
        const appearance = AppearanceSettings.safeParse(u.presentationAppearance);
        this.commit('presentation.settings', { appearance: appearance.success ? appearance.data : null });
        return undefined;
      }
      case 'listen':
        if (c.on) await this.startListening(from, c.takeover, c.sampleRate);
        else this.stopListening(new Date());
        return undefined;
    }
  }

  /* ───────────── members (OBS and joined consoles) ───────────── */

  private async join(from: Member, resumeToken?: string): Promise<Snapshot> {
    let member = this.members.get(from.clientId);
    let issued: string | undefined;
    if (from.kind === 'console') {
      const previous = resumeToken ? [...this.members.values()].find((m) => m.resumeHash === sha256(resumeToken)) : undefined;
      // one console at a time, as before
      if (!previous && (this.consoleHeld || this.joinedConsole())) throw new SessionError('session_active', 'A live session is already running for this church. Stop it first.');
      issued = randomToken(24);
      member = { ...from, clientId: previous?.clientId ?? from.clientId, resumeHash: sha256(issued), lastSeen: 0, goneAt: null };
    }
    member ??= { ...from, resumeHash: null, lastSeen: 0, goneAt: null };
    member.lastSeen = Date.now();
    member.goneAt = null;
    this.members.set(member.clientId, member);
    this.emptySince = null;
    if (from.kind === 'obs') this.send({ type: 'obs.presence', clients: this.obsClients() });
    return { ...(await this.snapshot(member.clientId)), ...(issued ? { resumeToken: issued } : {}) };
  }

  private leave(clientId: string, explicit: boolean) {
    const member = this.members.get(clientId);
    if (!member || member.goneAt !== null) return;
    const goneAt = Date.now();
    member.goneAt = goneAt;
    if (member.kind === 'obs') this.send({ type: 'obs.presence', clients: this.obsClients() });
    const forget = () => {
      if (member.goneAt !== goneAt || this.members.get(clientId) !== member) return; // it came back
      this.members.delete(clientId);
      this.releasePublisher(clientId, goneAt);
    };
    if (explicit) forget();
    else this.after(graceMs(), forget);
    if (!this.hasClients()) this.markEmpty();
  }

  private dropSilentMembers() {
    const cutoff = Date.now() - MEMBER_TIMEOUT_MS;
    for (const m of this.members.values()) if (m.goneAt === null && m.lastSeen < cutoff) this.leave(m.clientId, false);
  }

  private releasePublisher(clientId: string, at: number) {
    if (this.state.audioPublisher?.clientId === clientId) this.stopListening(new Date(at));
  }

  private async snapshot(clientId: string): Promise<Snapshot> {
    const [song, screens] = await Promise.all([this.followView(), audienceScreens(this.userId)]);
    // read the state last, with nothing awaited after it, so it is the newest
    return { clientId, song, screens, obsClients: this.obsClients(), suggestions: this.suggestionView(), usage: this.usage(), state: this.state };
  }

  /* ───────────── listening ───────────── */

  private async startListening(from: Member, takeover: boolean, sampleRate: number) {
    const publisher = this.state.audioPublisher;
    if (this.listening && publisher?.clientId === from.clientId) return;
    if (this.listening && publisher && !takeover) {
      throw new SessionError('publisher_active', `Audio is already coming from ${publisher.label}. Take over to use this source instead.`);
    }
    if (sampleRate !== this.sampleRate) throw new SessionError('audio_format', `This session needs ${this.sampleRate} Hz mono PCM16 audio.`);
    if (this.listening) {
      // handover: same speech stream, same clock, new publisher
      this.commit('presentation.state', { audioPublisher: publisherOf(from) });
      return;
    }
    const usage = await usageFor(this.userId);
    // this session's earlier listening is not in the ledger until it ends
    const remaining = usage.remainingSeconds - this.clock.seconds(new Date());
    if (!usage.canStartSession || remaining <= 0) throw noTalkTime(remaining);
    await assertLanguage(this.language);
    this.baseUsed = usage.usedSeconds;
    this.allowance = usage.allowanceSeconds;
    this.beginListening(from);
    // connecting can take seconds and must not hold up other commands
    void this.connectSpeech(false);
  }

  private beginListening(from: Member) {
    const now = new Date();
    this.clock.start(now);
    this.listenStartedAt = now;
    this.lastAudioAt = null;
    this.lastTranscriptAt = now.getTime();
    this.speechSince = null;
    this.stt = { name: 'none', stream: null, backup: false };
    this.commit('presentation.state', { listening: true, audioPublisher: publisherOf(from) });
  }

  private stopListening(at: Date) {
    if (!this.listening) return;
    this.speechRun++;
    this.clock.stop(at);
    const stream = this.stt.stream;
    this.stt = { ...this.stt, stream: null, backup: false };
    stream?.close();
    this.pendingAudio = [];
    this.commit('presentation.state', { listening: false, provider: null, backup: false, audioPublisher: null });
    this.send(this.listeningState());
    this.info('provider.status', { state: 'paused', provider: null, backup: false, latencyMs: null });
  }

  /* ───────────── audio + speech ───────────── */

  /** One audio frame. Only the active publisher's audio is used; returns false if this client is not it. */
  audio(clientId: string, pcm: Buffer): boolean {
    if (this.ended || !this.listening || this.state.audioPublisher?.clientId !== clientId) return false;
    if (pcm.length === 0 || pcm.length % 2 !== 0 || pcm.length > env().LIVE_MAX_FRAME_BYTES) return true;
    this.lastAudioAt = new Date();
    this.clock.audio(this.lastAudioAt);
    // speech energy (RMS of 16-bit samples) for latency-based failover
    let sum = 0;
    const n = Math.floor(pcm.length / 2);
    for (let i = 0; i < n; i += 4) sum += pcm.readInt16LE(i * 2) ** 2;
    const rms = Math.sqrt(sum / Math.max(1, n / 4));
    if (rms > 500) {
      this.speechSince ??= Date.now();
      this.lastVoiceAt = Date.now();
    } else this.speechSince = null;
    if (!this.stt.stream) {
      if (this.pendingAudio.length < MAX_PENDING_AUDIO) this.pendingAudio.push(pcm);
      return true;
    }
    this.stt.stream.send(pcm);
    // latency-based failover: sustained speech but no transcripts from the provider
    if (!this.stt.backup && this.speechSince && Date.now() - this.speechSince > this.failoverLatencyMs * 2 && Date.now() - this.lastTranscriptAt > this.failoverLatencyMs * 2) {
      void this.failover('latency');
    }
    return true;
  }

  private async connectSpeech(backup: boolean): Promise<void> {
    const slot = backup ? 'SPEECH_FALLBACK' : 'SPEECH_PRIMARY';
    const run = this.speechRun;
    const active = () => !this.ended && run === this.speechRun;
    try {
      const p = await speechProvider(slot);
      if (!p) throw new Error(`${slot} is disabled`);
      const stream = await p.connect(
        { sampleRate: this.sampleRate, language: this.language },
        {
          onTranscript: (t) => {
            if (active()) void this.onTranscript(t, active);
          },
          onError: (e) => {
            if (!active()) return;
            reportError(e, { area: 'speech', provider: p.name });
            if (!this.stt.backup) void this.failover('error');
            else {
              this.send({ type: 'listening.state', state: 'reconnecting', provider: p.name, backup: true });
              this.providerChanged('reconnecting');
            }
          },
          onClose: () => {
            if (active() && this.stt.stream === stream) {
              this.stt.stream = null;
              if (!this.stt.backup) void this.failover('closed');
            }
          },
        },
      );
      if (!active()) return stream.close(); // listening stopped while connecting
      this.stt = { name: p.name, stream, backup };
      this.lastTranscriptAt = Date.now();
      await db().serviceSession.update({ where: { id: this.id }, data: { sttProvider: p.name } }).catch(() => undefined);
      if (!active()) return;
      for (const a of this.pendingAudio.splice(0)) stream.send(a);
      this.send({ type: 'listening.state', state: 'listening', provider: p.name, backup });
      this.providerChanged('listening');
    } catch (e) {
      if (!active()) return;
      reportError(e, { area: 'speech-connect', slot });
      if (!backup) return this.failover('connect');
      this.stt = { name: 'none', stream: null, backup: true };
      this.send({ type: 'listening.state', state: 'reconnecting', provider: null, backup: true });
      const message = 'Speech recognition is unavailable. You can still show scriptures and songs manually.';
      this.send({ type: 'error', code: 'speech_unavailable', message });
      this.info('warning', { code: 'SPEECH_UNAVAILABLE', message });
      this.providerChanged('reconnecting');
    }
  }

  /** Switch to the fallback provider. Never silent: the console and OBS both get BACKUP_SPEECH. */
  private async failover(why: string) {
    if (this.stt.backup || this.ended) return;
    this.failovers++;
    const old = this.stt.stream;
    this.stt = { name: this.stt.name, stream: null, backup: true };
    old?.close();
    this.warn('BACKUP_SPEECH', 'Using backup speech recognition. Accuracy may be slightly lower.');
    void db().serviceEvent.create({ data: { sessionId: this.id, kind: 'FAILOVER', reference: why } }).catch(() => undefined);
    await this.connectSpeech(true);
  }

  private async onTranscript(t: Transcript, active: () => boolean) {
    this.lastTranscriptAt = Date.now();
    if (!t.final) return;
    if (this.lastVoiceAt !== null) this.latencyMs = Date.now() - this.lastVoiceAt;
    try {
      // detection can be slow (Claude), so it runs outside the queue; the decision runs inside it
      const { candidates } = await this.detector.scripture(t.text, this.state.bibleCode, this.thresholds);
      await this.queue.run(async () => {
        if (active()) await this.applyDetection(t.text, candidates);
      });
    } catch (e) {
      if (e instanceof SessionError) {
        if (e.code !== UNAVAILABLE) this.send({ type: 'error', code: e.code, message: e.message });
      } else reportError(e, { area: 'pipeline' });
    }
  }

  private async applyDetection(text: string, candidates: Candidate[]) {
    const currentKey = this.current?.kind === 'scripture' ? passageId(this.current.ref) : null;
    const d = decide(candidates, { mode: this.state.mode, thresholds: this.thresholds, currentKey });
    if (d.action === 'show') {
      const ref = parseOne(d.candidate.label);
      if (ref) await this.showScripture(ref, this.state.bibleCode, 'AUTO', d.candidate.confidence);
    } else if (d.action === 'suggest') {
      for (const c of d.candidates) {
        const ref = parseOne(c.label);
        if (ref) this.suggestions.set(c.key, { ...c, ref });
      }
      // keep the list short and fresh
      while (this.suggestions.size > 5) this.suggestions.delete(this.suggestions.keys().next().value!);
      await this.emitSuggestions();
    }
    // songs
    const cur = this.follow ? { songId: this.follow.songId, stanza: this.follow.stanza } : null;
    const m = this.detector.song(text, this.set, cur);
    if (m && shouldFollowSong(m.score, cur, m, this.thresholds)) {
      this.follow = { songId: m.songId, stanza: m.stanza, confidence: m.score };
      await this.emitFollow();
      if (this.state.mode === 'auto') await this.showSong(m.songId, m.stanza, 'AUTO', m.score);
    }
  }

  /* ───────────── output ───────────── */

  /** `patch` is applied in the same state change, so a new translation and its text always arrive together. */
  private async showScripture(ref: ScriptureRef, code: string, trigger: Trigger, confidence: number | null, patch: PresentationPatch = {}) {
    let p;
    try {
      p = await getPassage(code, formatRef(ref), { userId: this.userId });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Passage unavailable';
      if (!/unavailable/i.test(message)) throw new SessionError('passage', message);
      const notice = 'The Bible source is unavailable. Showing only cached and local versions.';
      this.warn('BIBLE_SOURCE_UNAVAILABLE', notice);
      throw new SessionError(UNAVAILABLE, notice);
    }
    this.current = { kind: 'scripture', ref, code };
    this.detector.remember(p.reference);
    this.detector.contextBook = ref.book;
    await this.show({ type: 'scripture', text: p.text, reference: p.reference, version: p.version, versionName: p.versionName, copyright: p.copyright }, trigger, { kind: 'SCRIPTURE', reference: p.reference, bibleCode: p.version, confidence }, patch);
    if (p.fumsToken) {
      const api = await bibleApi().catch(() => null);
      void api?.reportFums([p.fumsToken], { deviceId: sha256(this.deviceId ?? 'none').slice(0, 16), sessionId: this.id, userId: sha256(this.userId).slice(0, 16) }).catch(() => undefined);
    }
  }

  private async showSong(songId: string, stanza: number, trigger: 'AUTO' | 'MANUAL', confidence: number | null) {
    const s = await this.approvedSong(songId);
    if (!s || !s.stanzas[stanza]) throw new SessionError('song', 'That song or stanza is not available.');
    this.current = { kind: 'song', songId, stanza };
    if (trigger === 'MANUAL') this.follow = { songId, stanza, confidence: 1 };
    await this.show(
      { type: 'lyrics', song: s.title, stanzaLabel: s.stanzaLabels[stanza] ?? `Verse ${stanza + 1}`, lines: s.stanzas[stanza]!.split('\n'), ...(s.displayCredits && s.credits ? { credits: s.credits } : {}) },
      trigger,
      { kind: 'SONG', songId, songTitle: s.title, stanzaIndex: stanza, confidence },
    );
    if (trigger === 'MANUAL') await this.emitFollow();
  }

  private async step(delta: 1 | -1) {
    const c = this.current;
    if (!c) return;
    if (c.kind === 'scripture') {
      const start = (c.ref.verseEnd && delta > 0 ? c.ref.verseEnd : (c.ref.verseStart ?? 1)) + delta;
      if (start < 1) return;
      return this.showScripture({ book: c.ref.book, chapter: c.ref.chapter, verseStart: start, chapterEnd: null, verseEnd: null }, c.code, 'MANUAL', null);
    }
    return this.showSong(c.songId, Math.max(0, c.stanza + delta), 'MANUAL', null);
  }

  /** Change the shared state, update audience screens and the console, and record metadata only. */
  private async show(
    item: Exclude<AudienceMessage, { type: 'theme' }>,
    trigger: Trigger,
    meta: { kind: 'SCRIPTURE' | 'SONG' | 'CLEAR'; reference?: string; bibleCode?: string; songId?: string; songTitle?: string; stanzaIndex?: number; confidence?: number | null },
    patch: PresentationPatch = {},
  ) {
    if (this.ended) return;
    this.commit(item.type === 'scripture' ? 'presentation.scripture' : item.type === 'lyrics' ? 'presentation.song' : 'presentation.cleared', { ...patch, item });
    await publish(channels.audience(this.userId), { type: 'show', item });
    await setAudienceState(this.userId, item);
    this.send({ type: 'now.showing', item, trigger });
    void db()
      .serviceEvent.create({
        data: {
          sessionId: this.id,
          kind: meta.kind,
          trigger,
          reference: meta.reference ?? null,
          bibleCode: meta.bibleCode ?? null,
          songId: meta.songId ?? null,
          songTitle: meta.songTitle ?? null,
          stanzaIndex: meta.stanzaIndex ?? null,
          confidence: meta.confidence ?? null,
        },
      })
      .catch(() => undefined);
  }

  private suggestionView(): Suggestion[] {
    return [...this.suggestions.values()].map((c) => ({ id: c.key, reference: c.label, confidence: Math.round(c.confidence * 100) / 100, layer: c.layer, preview: null }));
  }

  private async followView(): Promise<SongFollow> {
    if (!this.follow) return null;
    const { songId, stanza, confidence } = this.follow;
    const s = await this.approvedSong(songId);
    return s ? { songId: s.id, title: s.title, credit: s.credits ?? s.author, confidence, stanzas: s.stanzas, current: stanza } : null;
  }

  private async emitSuggestions() {
    const items = this.suggestionView();
    this.send({ type: 'suggestions', items }, true);
    this.info('presentation.suggestion', { scripture: items, song: await this.followView() });
  }

  private async emitFollow() {
    const follow = await this.followView();
    if (this.follow && !follow) return;
    this.send({ type: 'song.following', follow });
    this.info('presentation.suggestion', { scripture: this.suggestionView(), song: follow });
  }

  private async loadSet() {
    const rows = await db().userSong.findMany({ where: { userId: this.userId, song: { status: 'APPROVED' } }, include: { song: { include: { stanzas: { orderBy: { ordinal: 'asc' } } } } } });
    this.set = rows.map((r) => ({ id: r.song.id, title: r.song.title, author: r.song.author, credits: r.song.credits, displayCredits: r.song.displayCredits, stanzas: r.song.stanzas.map((s) => s.text), stanzaLabels: r.song.stanzas.map((s) => s.label) }));
  }

  /** Always read from the library, so a song removed by moderation during a service can no longer be shown. */
  private async approvedSong(id: string): Promise<SetSong | null> {
    const s = await db().song.findFirst({ where: { id, status: 'APPROVED' }, include: { stanzas: { orderBy: { ordinal: 'asc' } } } });
    return s ? { id: s.id, title: s.title, author: s.author, credits: s.credits, displayCredits: s.displayCredits, stanzas: s.stanzas.map((x) => x.text), stanzaLabels: s.stanzas.map((x) => x.label) } : null;
  }

  /* ───────────── metering ───────────── */

  private usage(now = new Date()): Usage {
    const usedSeconds = this.baseUsed + this.clock.seconds(now);
    return { sessionSeconds: Math.round((now.getTime() - this.startedAt.getTime()) / 1000), usedSeconds, allowanceSeconds: this.allowance, remainingSeconds: Math.max(0, this.allowance - usedSeconds) };
  }

  private async tick() {
    if (this.ended) return;
    const now = Date.now();
    if (!this.listening) {
      // present-only: no metering; stop after a long period without any control message
      if (now - this.lastActivityAt > 4 * 3600_000) await this.end('idle');
      return;
    }
    const usage = this.usage(new Date(now));
    for (const w of crossedWarnings(this.lastTickUsed, usage.usedSeconds, this.allowance)) {
      if (this.warned.has(w)) continue;
      this.warned.add(w);
      if (w === 'eighty') this.warn('USAGE_80', 'You have used 80% of your talk time for this cycle.');
      // the running service is never cut off; only new sessions are blocked
      else this.warn('USAGE_EXHAUSTED', 'Your talk time for this cycle is used up. This service will continue; new services need an upgrade or the next cycle.');
    }
    this.lastTickUsed = usage.usedSeconds;
    this.send({ type: 'usage.tick', ...usage }, true);
    this.info('usage.tick', usage);
    this.info('provider.status', { state: this.stt.stream ? 'listening' : 'reconnecting', provider: this.state.provider, backup: this.stt.backup, latencyMs: this.latencyMs });

    const idleFor = now - (this.lastAudioAt ?? this.listenStartedAt).getTime();
    if (idleFor > env().LIVE_IDLE_TIMEOUT_SECONDS * 1000) {
      this.warn('IDLE', 'No audio received for a while, so listening stopped. Tap Speak now to start again.');
      // with OBS attached, only listening stops: a quiet microphone must not blank a live stream
      if (this.members.size > 0) this.stopListening(new Date(now));
      else await this.end('idle');
      return;
    }
    if (now - this.startedAt.getTime() > env().LIVE_MAX_SESSION_HOURS * 3600_000) {
      this.warn('MAX_DURATION', 'This session reached the maximum length and was stopped.');
      await this.end('max-duration');
    }
  }

  /** Control channel: forced logout (device switch, suspension), audience presence. */
  private onControl(m: { type: string; deviceId?: string | null; reason?: string; screens?: number }) {
    if (m.type === 'force_logout' && (m.deviceId === null || m.deviceId === this.deviceId)) {
      const socket = this.socket;
      this.send({ type: 'force_logout', reason: m.reason ?? 'signed-out' });
      void this.end('forced-logout').finally(() => socket?.close(4001, 'force_logout'));
    }
    if (m.type === 'audience.presence') {
      if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(m));
      this.info('audience.presence', { screens: m.screens ?? 0 });
    }
  }
}

const publisherOf = ({ clientId, kind, label }: Member): Member => ({ clientId, kind, label });

function noTalkTime(remainingSeconds: number): SessionError {
  return new SessionError('usage_exhausted', remainingSeconds <= 0 ? 'Your talk time for this cycle is used up. Upgrade or wait for the next cycle to start a new service.' : 'Your plan does not allow live sessions right now.');
}

async function assertLanguage(language: string) {
  const lang = await db().languageSupport.findFirst({ where: { name: language } });
  if (lang && !lang.enabled) throw new SessionError('language_unsupported', `${language} is not supported for live listening yet.`);
}

/** The first translation this church may use. If it may use none of them, every passage is refused anyway. */
async function firstUsable(userId: string, codes: Array<string | undefined>): Promise<string> {
  const wanted = codes.filter((c): c is string => Boolean(c)).map((c) => c.toUpperCase());
  for (const code of wanted) if (await usableVersion(code, userId).catch(() => null)) return code;
  return wanted.at(-1) ?? 'KJV';
}

/** A console message as a session command; null for messages that are not commands. */
export function toCommand(msg: ClientMessage, sampleRate: number): SessionCommand | null {
  switch (msg.type) {
    case 'session.stop':
      return { type: 'stop' };
    case 'session.listen':
      return { type: 'listen', on: msg.on, takeover: msg.takeover, sampleRate };
    case 'control.mode':
      return { type: 'mode', mode: msg.mode };
    case 'control.clear':
      return { type: 'clear' };
    case 'control.next':
      return { type: 'step', delta: 1 };
    case 'control.previous':
      return { type: 'step', delta: -1 };
    case 'show.scripture':
      return { type: 'show_scripture', reference: msg.reference, bibleCode: msg.bibleCode };
    case 'show.song':
      return { type: 'show_song', songId: msg.songId, stanza: msg.stanza };
    case 'suggestion.accept':
      return { type: 'suggestion', action: 'accept', suggestionId: msg.id };
    case 'suggestion.dismiss':
      return { type: 'suggestion', action: 'dismiss', suggestionId: msg.id };
    case 'version.change':
      return { type: 'version', bibleCode: msg.bibleCode };
    default:
      return null;
  }
}

/** What a console is told about a command: an error if it failed, and an ack if it sent a command ID. */
export function consoleReplies(r: CommandResult, commandId: string | null): ServerMessage[] {
  const out: ServerMessage[] = [];
  // the source warning is enough, and an old suggestion was always ignored
  if (!r.ok && r.code !== UNAVAILABLE && r.code !== 'suggestion') out.push({ type: 'error', code: r.code, message: r.message });
  if (commandId) out.push({ type: 'command.ack', id: commandId, ok: r.ok, sequence: r.sequence, version: r.version, ...(r.ok ? {} : { code: r.code, message: r.message }) });
  return out;
}

export async function audienceScreens(userId: string): Promise<number> {
  return Number((await redis().get(`vf:audience:count:${userId}`)) ?? 0);
}
