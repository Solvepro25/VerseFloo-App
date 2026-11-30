/**
 * One live service session: speech provider with failover, detection, decisions, audience output and
 * usage metering. Audio and transcripts exist only in memory here; nothing is persisted or logged
 * except metadata (what was shown, when, how it was triggered).
 */
import type { WebSocket } from 'ws';
import { env } from '../config/env.js';
import { formatRef, parseOne, passageId, type ScriptureRef } from '../domain/bible/reference-parser.js';
import { decide, shouldFollowSong, type Candidate, type Thresholds } from '../domain/decision.js';
import { crossedWarnings, meteredSeconds } from '../domain/usage.js';
import { bibleApi } from '../integrations/bible/index.js';
import { reportError } from '../integrations/errors/index.js';
import { reasoningProvider } from '../integrations/reasoning/index.js';
import { speechProvider, type SpeechStream, type Transcript } from '../integrations/speech/index.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { db } from '../lib/db.js';
import { acquireLock, redis, refreshLock, releaseLock } from '../lib/redis.js';
import { channels, publish, setAudienceState, subscribe } from '../realtime/bus.js';
import { usageFor } from '../services/accounts.js';
import { getPassage, searchQuote } from '../services/bible.js';
import { thresholds as loadThresholds } from '../integrations/provider-config.js';
import { Detector, type SetSong } from './detector.js';
import type { AudienceMessage, ClientMessage, ServerMessage, Suggestion } from './protocol.js';

const TICK_MS = 10_000;
const LOCK_TTL_MS = 45_000;
const MAX_PENDING_AUDIO = 50;
const BACKPRESSURE_BYTES = 1_000_000;

type Current = { kind: 'scripture'; ref: ScriptureRef; code: string } | { kind: 'song'; songId: string; stanza: number } | null;

export const sessions = new Map<string, LiveSession>();
const byResume = new Map<string, string>();

export class SessionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class LiveSession {
  readonly resumeToken = randomToken(24);
  socket: WebSocket | null = null;
  mode: 'auto' | 'manual';
  bibleCode: string;
  private startedAt = new Date();
  private lastAudioAt: Date | null = null;
  private lastTranscriptAt = Date.now();
  private speechSince: number | null = null;
  private baseUsed = 0;
  private allowance = 0;
  private warned = new Set<string>();
  stt: { name: string; stream: SpeechStream | null; backup: boolean } = { name: 'none', stream: null, backup: false };
  private pendingAudio: Buffer[] = [];
  private current: Current = null;
  private suggestions = new Map<string, Candidate & { ref: ScriptureRef }>();
  private follow: { songId: string; stanza: number; confidence: number } | null = null;
  private set: SetSong[] = [];
  private thresholds: Thresholds = { autoShow: 0.85, suggest: 0.6, songLock: 0.75 };
  private failoverLatencyMs = 4000;
  private detector!: Detector;
  private timers: NodeJS.Timeout[] = [];
  private unsubControl: (() => Promise<void>) | null = null;
  private detachedAt: number | null = null;
  private failovers = 0;
  private lastActivityAt = Date.now();
  listening = true;
  ended = false;

  private constructor(
    readonly id: string,
    readonly userId: string,
    readonly deviceId: string | null,
    readonly language: string,
    readonly sampleRate: number,
    mode: 'auto' | 'manual',
    bibleCode: string,
  ) {
    this.mode = mode;
    this.bibleCode = bibleCode;
  }

  /* ───────────── lifecycle ───────────── */

  static async start(user: { id: string; deviceId: string | null }, msg: Extract<ClientMessage, { type: 'session.start' }>): Promise<LiveSession> {
    const usage = await usageFor(user.id);
    if (msg.listen && !usage.canStartSession) {
      throw new SessionError('usage_exhausted', usage.remainingSeconds <= 0 ? 'Your talk time for this cycle is used up. Upgrade or wait for the next cycle to start a new service.' : 'Your plan does not allow live sessions right now.');
    }
    const u = await db().user.findUniqueOrThrow({ where: { id: user.id } });
    const lang = await db().languageSupport.findFirst({ where: { name: msg.language } });
    if (lang && !lang.enabled) throw new SessionError('language_unsupported', `${msg.language} is not supported for live listening yet.`);
    const code = (msg.bibleCode ?? u.defaultBibleCode).toUpperCase();
    const row = await db().serviceSession.create({
      data: { userId: user.id, deviceId: user.deviceId, language: msg.language, mode: msg.mode, sttProvider: 'pending' },
    });
    const s = new LiveSession(row.id, user.id, user.deviceId, msg.language, msg.sampleRate ?? env().LIVE_SAMPLE_RATE, msg.mode, code);
    s.listening = msg.listen;
    if (!(await acquireLock(`vf:live:lock:${user.id}`, s.id, LOCK_TTL_MS))) {
      await db().serviceSession.update({ where: { id: row.id }, data: { endedAt: new Date(), endReason: 'lock-held' } });
      throw new SessionError('session_active', 'A live session is already running for this church. Stop it first.');
    }
    s.baseUsed = usage.usedSeconds;
    s.allowance = usage.allowanceSeconds;
    const t = await loadThresholds();
    s.thresholds = { autoShow: t.autoShow, suggest: t.suggest, songLock: t.songLock };
    s.failoverLatencyMs = t.failoverLatencyMs;
    const reasoning = await reasoningProvider().catch(() => null);
    s.detector = new Detector(
      {
        passage: async (c, ref) => getPassage(c, formatRef(ref), { userId: user.id }).catch(() => null),
        quoteSearch: async (c, words) => {
          const v = await db().bibleVersion.findUnique({ where: { code: c } });
          return v && v.source === 'LOCAL' ? searchQuote(v.id, words) : [];
        },
        reasoning: reasoning
          ? async (text, recent, songTitles) => {
              try {
                return (await reasoning.extract({ text, language: msg.language, recentReferences: recent, songTitles })).candidates;
              } catch (e) {
                reportError(e, { area: 'reasoning' });
                s.warn('REASONING_PAUSED', 'Paraphrase detection is paused. Spoken references still work.');
                return [];
              }
            }
          : null,
      },
      { reasoningPerHour: t.reasoningBudgetPerHour },
    );
    await s.loadSet();
    sessions.set(s.id, s);
    byResume.set(sha256(s.resumeToken), s.id);
    s.unsubControl = await subscribe(channels.control(user.id), (m) => s.onControl(m as { type: string; deviceId?: string | null; reason?: string }));
    s.timers.push(setInterval(() => void s.tick(), TICK_MS));
    s.timers.push(setInterval(() => void refreshLock(`vf:live:lock:${user.id}`, s.id, LOCK_TTL_MS), 15_000));
    if (s.listening) await s.connectSpeech(false);
    else s.stt = { name: 'none', stream: null, backup: false };
    return s;
  }

  static resume(token: string, userId: string): LiveSession | null {
    const id = byResume.get(sha256(token));
    const s = id ? sessions.get(id) : undefined;
    if (!s || s.userId !== userId || s.ended) return null;
    return s;
  }

  attach(socket: WebSocket, resumed: boolean) {
    this.socket = socket;
    this.detachedAt = null;
    this.send({ type: 'session.started', sessionId: this.id, resumeToken: this.resumeToken, mode: this.mode, provider: this.stt.name, resumed });
    this.send({ type: 'listening.state', state: !this.listening ? 'paused' : this.stt.stream ? 'listening' : 'reconnecting', provider: this.listening ? this.stt.name : null, backup: this.stt.backup });
    void this.tick();
    if (this.follow) void this.emitFollow();
  }

  /** Socket closed without session.stop: keep the session for the resume grace period. */
  detach() {
    this.socket = null;
    this.detachedAt = Date.now();
    const grace = env().LIVE_RESUME_GRACE_SECONDS * 1000;
    const t = setTimeout(() => {
      if (!this.socket && !this.ended) void this.end('disconnect');
    }, grace);
    t.unref();
  }

  async end(reason: string) {
    if (this.ended) return;
    this.ended = true;
    for (const t of this.timers) clearInterval(t);
    this.stt.stream?.close();
    this.stt.stream = null;
    this.pendingAudio = [];
    await this.unsubControl?.();
    sessions.delete(this.id);
    byResume.delete(sha256(this.resumeToken));
    await releaseLock(`vf:live:lock:${this.userId}`, this.id);
    const endedAt = this.detachedAt ? new Date(this.detachedAt) : new Date();
    // present-only sessions (no listening) never use talk time
    const seconds = this.listening ? meteredSeconds(this.startedAt, endedAt, this.lastAudioAt ?? this.startedAt, env().LIVE_IDLE_TIMEOUT_SECONDS) : 0;
    try {
      await db().$transaction([
        db().serviceSession.update({ where: { id: this.id }, data: { endedAt, durationSeconds: seconds, endReason: reason, failovers: this.failovers, sttProvider: this.stt.name, metrics: { failovers: this.failovers } } }),
        db().usageLedger.upsert({ where: { serviceSessionId: this.id }, create: { userId: this.userId, serviceSessionId: this.id, seconds, occurredAt: this.startedAt }, update: { seconds } }),
      ]);
    } catch (e) {
      reportError(e, { area: 'live-metering' });
    }
    this.send({ type: 'listening.state', state: 'stopped', provider: null, backup: false });
  }

  /* ───────────── messages ───────────── */

  send(m: ServerMessage, droppable = false) {
    const s = this.socket;
    if (!s || s.readyState !== 1) return;
    if (droppable && s.bufferedAmount > BACKPRESSURE_BYTES) return; // backpressure: drop non-critical updates
    s.send(JSON.stringify(m));
  }

  warn(code: Extract<ServerMessage, { type: 'warning' }>['code'], message: string) {
    this.send({ type: 'warning', code, message });
  }

  async handle(msg: ClientMessage) {
    this.lastActivityAt = Date.now();
    switch (msg.type) {
      case 'audio.chunk':
        return this.audio(Buffer.from(msg.data, 'base64'));
      case 'session.stop':
        return this.end('stopped');
      case 'control.mode':
        this.mode = msg.mode;
        return;
      case 'control.clear':
        this.current = null;
        return this.show({ type: 'waiting' }, 'MANUAL', { kind: 'CLEAR' });
      case 'control.next':
      case 'control.previous':
        return this.step(msg.type === 'control.next' ? 1 : -1);
      case 'show.scripture': {
        const ref = parseOne(msg.reference);
        if (!ref) return this.send({ type: 'error', code: 'validation', message: 'That reference was not recognised.' });
        return this.showScripture(ref, msg.bibleCode?.toUpperCase() ?? this.bibleCode, 'MANUAL', null);
      }
      case 'show.song':
        await this.loadSet();
        return this.showSong(msg.songId, msg.stanza, 'MANUAL', null);
      case 'suggestion.accept': {
        const c = this.suggestions.get(msg.id);
        if (!c) return;
        this.suggestions.delete(msg.id);
        await this.showScripture(c.ref, this.bibleCode, 'SUGGESTION_ACCEPTED', c.confidence);
        return this.emitSuggestions();
      }
      case 'suggestion.dismiss':
        this.suggestions.delete(msg.id);
        return this.emitSuggestions();
      case 'version.change': {
        this.bibleCode = msg.bibleCode.toUpperCase();
        if (this.current?.kind === 'scripture') await this.showScripture(this.current.ref, this.bibleCode, 'MANUAL', null);
        return;
      }
      case 'ping':
        return this.send({ type: 'pong', ...(msg.t !== undefined ? { t: msg.t } : {}) });
      case 'session.start':
        return; // already started
    }
  }

  /* ───────────── audio + speech ───────────── */

  audio(pcm: Buffer) {
    if (this.ended || pcm.length === 0 || !this.listening) return;
    if (pcm.length > env().LIVE_MAX_FRAME_BYTES) return;
    this.lastAudioAt = new Date();
    // speech energy (RMS of 16-bit samples) for latency-based failover
    let sum = 0;
    const n = Math.floor(pcm.length / 2);
    for (let i = 0; i < n; i += 4) sum += pcm.readInt16LE(i * 2) ** 2;
    const rms = Math.sqrt(sum / Math.max(1, n / 4));
    if (rms > 500) this.speechSince ??= Date.now();
    else this.speechSince = null;
    if (!this.stt.stream) {
      if (this.pendingAudio.length < MAX_PENDING_AUDIO) this.pendingAudio.push(pcm);
      return;
    }
    this.stt.stream.send(pcm);
    // latency-based failover: sustained speech but no transcripts from the provider
    if (!this.stt.backup && this.speechSince && Date.now() - this.speechSince > this.failoverLatencyMs * 2 && Date.now() - this.lastTranscriptAt > this.failoverLatencyMs * 2) {
      void this.failover('latency');
    }
  }

  private async connectSpeech(backup: boolean): Promise<void> {
    const slot = backup ? 'SPEECH_FALLBACK' : 'SPEECH_PRIMARY';
    try {
      const p = await speechProvider(slot);
      if (!p) throw new Error(`${slot} is disabled`);
      const stream = await p.connect(
        { sampleRate: this.sampleRate, language: this.language },
        {
          onTranscript: (t) => void this.onTranscript(t),
          onError: (e) => {
            reportError(e, { area: 'speech', provider: p.name });
            if (!this.stt.backup) void this.failover('error');
            else this.send({ type: 'listening.state', state: 'reconnecting', provider: p.name, backup: true });
          },
          onClose: () => {
            if (!this.ended && this.stt.stream === stream) {
              this.stt.stream = null;
              if (!this.stt.backup) void this.failover('closed');
            }
          },
        },
      );
      this.stt = { name: p.name, stream, backup };
      this.lastTranscriptAt = Date.now();
      await db().serviceSession.update({ where: { id: this.id }, data: { sttProvider: p.name } }).catch(() => undefined);
      for (const a of this.pendingAudio.splice(0)) stream.send(a);
      this.send({ type: 'listening.state', state: 'listening', provider: p.name, backup });
    } catch (e) {
      reportError(e, { area: 'speech-connect', slot });
      if (!backup) return this.failover('connect');
      this.stt = { name: 'none', stream: null, backup: true };
      this.send({ type: 'listening.state', state: 'reconnecting', provider: null, backup: true });
      this.send({ type: 'error', code: 'speech_unavailable', message: 'Speech recognition is unavailable. You can still show scriptures and songs manually.' });
    }
  }

  /** Switch to the fallback provider. Never silent: the console gets BACKUP_SPEECH. */
  private async failover(why: string) {
    if (this.stt.backup || this.ended) return;
    this.failovers++;
    this.stt.stream?.close();
    this.stt = { name: this.stt.name, stream: null, backup: true };
    this.warn('BACKUP_SPEECH', 'Using backup speech recognition. Accuracy may be slightly lower.');
    void db().serviceEvent.create({ data: { sessionId: this.id, kind: 'FAILOVER', reference: why } }).catch(() => undefined);
    await this.connectSpeech(true);
  }

  private async onTranscript(t: Transcript) {
    this.lastTranscriptAt = Date.now();
    if (!t.final || this.ended) return;
    try {
      const { candidates } = await this.detector.scripture(t.text, this.bibleCode, this.thresholds);
      const currentKey = this.current?.kind === 'scripture' ? passageId(this.current.ref) : null;
      const d = decide(candidates, { mode: this.mode, thresholds: this.thresholds, currentKey });
      if (d.action === 'show') {
        const ref = parseOne(d.candidate.label);
        if (ref) await this.showScripture(ref, this.bibleCode, 'AUTO', d.candidate.confidence);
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
      const m = this.detector.song(t.text, this.set, cur);
      if (m && shouldFollowSong(m.score, cur, m, this.thresholds)) {
        this.follow = { songId: m.songId, stanza: m.stanza, confidence: m.score };
        await this.emitFollow();
        if (this.mode === 'auto') await this.showSong(m.songId, m.stanza, 'AUTO', m.score);
      }
    } catch (e) {
      reportError(e, { area: 'pipeline' });
    }
  }

  /* ───────────── output ───────────── */

  private async showScripture(ref: ScriptureRef, code: string, trigger: 'AUTO' | 'MANUAL' | 'SUGGESTION_ACCEPTED', confidence: number | null) {
    try {
      const p = await getPassage(code, formatRef(ref), { userId: this.userId });
      this.current = { kind: 'scripture', ref, code };
      this.detector.remember(p.reference);
      this.detector.contextBook = ref.book;
      await this.show({ type: 'scripture', text: p.text, reference: p.reference, version: p.version, versionName: p.versionName, copyright: p.copyright }, trigger, { kind: 'SCRIPTURE', reference: p.reference, bibleCode: p.version, confidence });
      if (p.fumsToken) {
        const api = await bibleApi().catch(() => null);
        void api?.reportFums([p.fumsToken], { deviceId: sha256(this.deviceId ?? 'none').slice(0, 16), sessionId: this.id, userId: sha256(this.userId).slice(0, 16) }).catch(() => undefined);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Passage unavailable';
      if (/unavailable/i.test(message)) this.warn('BIBLE_SOURCE_UNAVAILABLE', 'The Bible source is unavailable. Showing only cached and local versions.');
      else this.send({ type: 'error', code: 'passage', message });
    }
  }

  private async showSong(songId: string, stanza: number, trigger: 'AUTO' | 'MANUAL', confidence: number | null) {
    const s = this.set.find((x) => x.id === songId) ?? (await this.songById(songId));
    if (!s || !s.stanzas[stanza]) return this.send({ type: 'error', code: 'song', message: 'That song or stanza is not available.' });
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

  /** Publish to audience screens, remember the state, tell the console, record metadata only. */
  private async show(item: AudienceMessage, trigger: 'AUTO' | 'MANUAL' | 'SUGGESTION_ACCEPTED', meta: { kind: 'SCRIPTURE' | 'SONG' | 'CLEAR'; reference?: string; bibleCode?: string; songId?: string; songTitle?: string; stanzaIndex?: number; confidence?: number | null }) {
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

  private async emitSuggestions() {
    const items: Suggestion[] = [...this.suggestions.values()].map((c) => ({ id: c.key, reference: c.label, confidence: Math.round(c.confidence * 100) / 100, layer: c.layer, preview: null }));
    this.send({ type: 'suggestions', items }, true);
  }

  private async emitFollow() {
    if (!this.follow) return this.send({ type: 'song.following', follow: null });
    const s = this.set.find((x) => x.id === this.follow!.songId) ?? (await this.songById(this.follow.songId));
    if (!s) return;
    this.send({ type: 'song.following', follow: { songId: s.id, title: s.title, credit: s.credits ?? s.author, confidence: this.follow.confidence, stanzas: s.stanzas, current: this.follow.stanza } });
  }

  private async loadSet() {
    const rows = await db().userSong.findMany({ where: { userId: this.userId, song: { status: 'APPROVED' } }, include: { song: { include: { stanzas: { orderBy: { ordinal: 'asc' } } } } } });
    this.set = rows.map((r) => ({ id: r.song.id, title: r.song.title, author: r.song.author, credits: r.song.credits, displayCredits: r.song.displayCredits, stanzas: r.song.stanzas.map((s) => s.text), stanzaLabels: r.song.stanzas.map((s) => s.label) }));
  }

  private async songById(id: string): Promise<SetSong | null> {
    const s = await db().song.findFirst({ where: { id, status: 'APPROVED' }, include: { stanzas: { orderBy: { ordinal: 'asc' } } } });
    return s ? { id: s.id, title: s.title, author: s.author, credits: s.credits, displayCredits: s.displayCredits, stanzas: s.stanzas.map((x) => x.text), stanzaLabels: s.stanzas.map((x) => x.label) } : null;
  }

  /* ───────────── metering ───────────── */

  private async tick() {
    if (this.ended) return;
    const now = Date.now();
    const sessionSeconds = Math.round((now - this.startedAt.getTime()) / 1000);
    const used = this.baseUsed + sessionSeconds;
    const before = this.baseUsed + Math.max(0, sessionSeconds - TICK_MS / 1000);
    for (const w of crossedWarnings(before, used, this.allowance)) {
      if (this.warned.has(w)) continue;
      this.warned.add(w);
      if (w === 'eighty') this.warn('USAGE_80', 'You have used 80% of your talk time for this cycle.');
      // the running service is never cut off; only new sessions are blocked
      else this.warn('USAGE_EXHAUSTED', 'Your talk time for this cycle is used up. This service will continue; new services need an upgrade or the next cycle.');
    }
    if (!this.listening) {
      // present-only: no metering; stop after a long period without any control message
      if (now - this.lastActivityAt > 4 * 3600_000) await this.end('idle');
      return;
    }
    this.send({ type: 'usage.tick', sessionSeconds, usedSeconds: used, allowanceSeconds: this.allowance, remainingSeconds: Math.max(0, this.allowance - used) }, true);
    const idleFor = now - (this.lastAudioAt?.getTime() ?? this.startedAt.getTime());
    if (idleFor > env().LIVE_IDLE_TIMEOUT_SECONDS * 1000) {
      this.warn('IDLE', 'No audio received for a while, so listening stopped. Tap Speak now to start again.');
      await this.end('idle');
      return;
    }
    if (now - this.startedAt.getTime() > env().LIVE_MAX_SESSION_HOURS * 3600_000) {
      this.warn('MAX_DURATION', 'This session reached the maximum length and was stopped.');
      await this.end('max-duration');
    }
  }

  /** Control channel: forced logout after a device switch, audience presence. */
  private onControl(m: { type: string; deviceId?: string | null; reason?: string; screens?: number }) {
    if (m.type === 'force_logout' && (m.deviceId === null || m.deviceId === this.deviceId)) {
      this.send({ type: 'force_logout', reason: m.reason ?? 'signed-out' });
      void this.end('forced-logout').then(() => this.socket?.close(4001, 'force_logout'));
    }
    if (m.type === 'audience.presence' && this.socket?.readyState === 1) this.socket.send(JSON.stringify(m));
  }
}

export async function audienceScreens(userId: string): Promise<number> {
  return Number((await redis().get(`vf:audience:count:${userId}`)) ?? 0);
}
