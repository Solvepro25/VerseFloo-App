'use client';

/**
 * Live console client for GET /v1/live/ws (protocol: docs/LIVE_PROTOCOL.md).
 * - Microphone → AudioWorklet → 16 kHz mono PCM16 frames (100 ms) sent as binary WebSocket frames.
 * - Low latency: frames are sent as soon as they are produced; at most ~1 s is buffered while the
 *   socket reconnects, older audio is dropped rather than queued.
 * - Reconnects with backoff and resumes the server session with its resume token.
 * - While the console page is open it also follows a session started elsewhere (session.watch), and
 *   applies the shared presentation state in order.
 * - Audio and transcripts never touch storage; nothing is recorded in the browser.
 */
import { create } from 'zustand';
import { wsUrl } from '@versefloo/config';
import { acceptUpdate, PresentationState, type AudienceMessage, type AudioPublisher } from '@versefloo/api-types';

type Suggestion = { id: string; reference: string; confidence: number; quote: string | null };
type Follow = { songId: string; title: string; credit: string; confidence: number; stanzas: string[]; current: number } | null;
type Warning = { code: string; message: string; at: number };

type LiveStore = {
  socket: 'closed' | 'connecting' | 'open';
  session: 'none' | 'present' | 'listening';
  provider: string | null;
  backup: boolean;
  speechUnavailable: boolean;
  bibleUnavailable: boolean;
  reasoningPaused: boolean;
  languageUnsupported: boolean;
  suggestions: Suggestion[];
  follow: Follow;
  screens: number;
  /** OBS clients attached to the current session. */
  obsClients: number;
  /** The one client whose audio is used, or null when nobody is listening. */
  publisher: AudioPublisher | null;
  usage: { usedSeconds: number; allowanceSeconds: number; remainingSeconds: number } | null;
  warnings: Warning[];
  lastError: { code: string; message: string } | null;
};

export const useLive = create<LiveStore>(() => ({
  socket: 'closed',
  session: 'none',
  provider: null,
  backup: false,
  speechUnavailable: false,
  bibleUnavailable: false,
  reasoningPaused: false,
  languageUnsupported: false,
  suggestions: [],
  follow: null,
  screens: 0,
  obsClients: 0,
  publisher: null,
  usage: null,
  warnings: [],
  lastError: null,
}));

/** Shape read by services/http.ts consoleService getters. */
export function liveState() {
  const s = useLive.getState();
  return {
    suggestions: s.suggestions,
    follow: s.follow,
    status: { usingBackupSpeech: s.backup, bibleSourceUnavailable: s.bibleUnavailable, paraphrasePaused: s.reasoningPaused, speechSupportedForLanguage: !s.languageUnsupported },
  };
}

type StartOpts = { mode: 'auto' | 'manual'; language: string; bibleCode: string };
type Listener = { shared: (state: PresentationState, snapshot: boolean) => void; listeningEnded: (by: AudioPublisher | null) => void; showing: (item: AudienceMessage, trigger: string) => void; changed: () => void; forceLogout: (reason: string) => void; error: (e: { code: string; message: string }) => void };

const WORKLET = `
class PcmCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.ratio = sampleRate / (options.processorOptions.targetRate || 16000);
    this.frame = new Int16Array(Math.round((options.processorOptions.targetRate || 16000) / 10));
    this.n = 0; this.pos = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (; this.pos < ch.length; this.pos += this.ratio) {
      const s = Math.max(-1, Math.min(1, ch[Math.floor(this.pos)]));
      this.frame[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.n === this.frame.length) { this.port.postMessage(this.frame.buffer.slice(0)); this.n = 0; }
    }
    this.pos -= ch.length;
    return true;
  }
}
registerProcessor('vf-pcm-capture', PcmCapture);
`;

class LiveClient {
  private ws: WebSocket | null = null;
  private resumeToken: string | null = null;
  private wanted: (StartOpts & { listen: boolean }) | null = null;
  private retry = 0;
  private listeners = new Set<Partial<Listener>>();
  private audio: { ctx: AudioContext; stream: MediaStream; node: AudioWorkletNode } | null = null;
  private pending: ArrayBuffer[] = [];
  private queue: string[] = [];
  private closedByUs = false;
  private watching = false;
  /** In a session this console did not start. After a reconnect it rejoins and never starts a new one. */
  private following = false;
  private clientId: string | null = null;
  private order: { version: number; sequence: number } | null = null;
  /** This console is the active audio publisher. */
  private publishing = false;
  /** Session stops we asked for whose confirmation has not arrived yet. */
  private stopping = 0;

  on(l: Partial<Listener>) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit<K extends keyof Listener>(k: K, ...args: Parameters<Listener[K]>) {
    for (const l of this.listeners) (l[k] as ((...a: Parameters<Listener[K]>) => void) | undefined)?.(...args);
  }

  private connect() {
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) return;
    this.closedByUs = false;
    useLive.setState({ socket: 'connecting' });
    const ws = new WebSocket(`${wsUrl}/v1/live/ws`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      useLive.setState({ socket: 'open' });
      if (this.wanted) this.raw({ type: 'session.start', ...this.wanted, sampleRate: 16000, ...(this.resumeToken ? { resumeToken: this.resumeToken } : {}) });
      if (this.watching) this.sendWatch();
      for (const q of this.queue.splice(0)) ws.send(q);
    };
    ws.onmessage = (e) => this.onMessage(String(e.data));
    ws.onclose = (e) => {
      useLive.setState({ socket: 'closed' });
      this.ws = null;
      this.stopping = 0; // a lost socket cannot confirm a stop
      if (this.closedByUs || e.code === 4001 || !(this.wanted || this.watching)) return;
      // with no session to return to, stop trying after about a minute; the next action connects again
      if (!this.wanted && !this.following && this.retry >= 10) return;
      // random jitter, so consoles do not all reconnect at the same moment
      const delay = Math.min(10_000, 500 * 2 ** this.retry++) * (0.5 + Math.random() / 2);
      setTimeout(() => (this.wanted || this.watching) && this.connect(), delay);
    };
  }

  private sendWatch() {
    this.ws?.send(JSON.stringify({ type: 'session.watch', ...(this.following && this.resumeToken ? { resumeToken: this.resumeToken } : {}) }));
  }

  private inSession() {
    return useLive.getState().session !== 'none';
  }

  /** The session is over: forget everything about it. */
  private reset() {
    this.resumeToken = null;
    this.following = false;
    this.clientId = null;
    this.order = null;
    useLive.setState({ session: 'none', publisher: null, obsClients: 0 });
  }

  /** Stop sending audio because another client took over or listening ended, and update the page. */
  private endAudio(by: AudioPublisher | null) {
    const wasListening = this.publishing || this.audio !== null;
    this.publishing = false;
    this.stopAudio();
    if (this.wanted) this.wanted = { ...this.wanted, listen: false };
    if (wasListening) this.emit('listeningEnded', by);
  }

  private onState(m: Record<string, unknown>) {
    const parsed = PresentationState.safeParse(m.state);
    if (!parsed.success) return;
    const state = parsed.data;
    const snapshot = m.snapshot === true;
    const action = acceptUpdate(this.order, state, snapshot);
    if (action === 'stale') return;
    // a gap: reconnecting always returns a fresh snapshot
    if (action === 'snapshot') return void this.ws?.close(4000, 'resync');
    this.order = { version: state.version, sequence: state.sequence };
    const mine = state.audioPublisher !== null && state.audioPublisher.clientId === this.clientId;
    if (this.publishing && !mine) this.endAudio(state.audioPublisher);
    this.publishing = mine;
    useLive.setState({ publisher: state.audioPublisher, session: mine ? 'listening' : 'present', backup: state.backup });
    this.emit('shared', state, snapshot);
  }

  private raw(m: unknown) {
    const s = JSON.stringify(m);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(s);
    else {
      this.queue.push(s);
      this.connect();
    }
  }

  private onMessage(data: string) {
    let m: Record<string, unknown> & { type: string };
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    switch (m.type) {
      case 'session.started':
        this.resumeToken = String(m.resumeToken);
        this.clientId = typeof m.clientId === 'string' ? m.clientId : null;
        this.following = this.wanted === null;
        useLive.setState({ session: this.wanted?.listen ? 'listening' : 'present', lastError: null });
        break;
      case 'listening.state':
        useLive.setState({ provider: (m.provider as string | null) ?? null, backup: Boolean(m.backup), speechUnavailable: m.state === 'reconnecting' && !m.provider });
        if (m.state === 'stopped') {
          if (this.stopping > 0) this.stopping--;
          else {
            // ended elsewhere (OBS, idle, time limit): a reconnect must not start a new session
            this.endAudio(null);
            this.wanted = null;
          }
          this.reset();
        }
        break;
      case 'presentation.state':
        this.onState(m);
        break;
      case 'obs.presence':
        useLive.setState({ obsClients: Number(m.clients) || 0 });
        break;
      case 'usage.tick':
        useLive.setState({ usage: { usedSeconds: Number(m.usedSeconds), allowanceSeconds: Number(m.allowanceSeconds), remainingSeconds: Number(m.remainingSeconds) } });
        break;
      case 'now.showing':
        this.emit('showing', m.item as AudienceMessage, String(m.trigger));
        break;
      case 'suggestions':
        useLive.setState({ suggestions: (m.items as Array<{ id: string; reference: string; confidence: number }>).map((s) => ({ id: s.id, reference: s.reference, confidence: s.confidence, quote: null })) });
        this.emit('changed');
        break;
      case 'song.following':
        useLive.setState({ follow: (m.follow as Follow) ?? null });
        this.emit('changed');
        break;
      case 'warning': {
        const code = String(m.code);
        useLive.setState((s) => ({
          warnings: [...s.warnings, { code, message: String(m.message), at: Date.now() }].slice(-10),
          ...(code === 'BACKUP_SPEECH' ? { backup: true } : {}),
          ...(code === 'BIBLE_SOURCE_UNAVAILABLE' ? { bibleUnavailable: true } : {}),
          ...(code === 'REASONING_PAUSED' ? { reasoningPaused: true } : {}),
          ...(code === 'LANGUAGE_UNSUPPORTED' ? { languageUnsupported: true } : {}),
        }));
        this.emit('changed');
        break;
      }
      case 'audience.presence':
        useLive.setState({ screens: Number(m.screens) || 0 });
        break;
      case 'force_logout':
        this.wanted = null;
        this.watching = false;
        this.stopAudio();
        this.emit('forceLogout', String(m.reason ?? 'signed-out'));
        break;
      case 'error': {
        const err = { code: String(m.code), message: String(m.message) };
        useLive.setState({ lastError: err });
        const refused = ['usage_exhausted', 'session_active', 'language_unsupported', 'publisher_active', 'audio_format'].includes(err.code);
        // already in a session: only listening was refused, so carry on presenting
        if (refused && this.order && this.inSession()) this.endAudio(null);
        else if (refused) {
          this.wanted = null;
          this.stopAudio();
          useLive.setState({ session: 'none' });
        }
        this.emit('error', err);
        break;
      }
    }
  }

  /** Make sure a session exists for manual presentation (no listening, no talk time used). */
  ensurePresenting(opts: StartOpts) {
    if (this.wanted || (this.following && this.inSession())) return;
    this.wanted = { ...opts, listen: false };
    this.connect();
    if (this.ws?.readyState === WebSocket.OPEN) this.raw({ type: 'session.start', ...this.wanted, sampleRate: 16000 });
  }

  /** Start listening: opens the microphone, starts a listening session and streams PCM frames. */
  async startListening(opts: StartOpts, micDeviceId?: string, takeover = false) {
    useLive.setState({ lastError: null });
    if (this.wanted || (this.following && this.inSession())) {
      // same session: attached OBS clients stay connected
      if (this.wanted) this.wanted = { ...this.wanted, listen: true };
      this.raw({ type: 'session.listen', on: true, takeover });
    } else {
      this.wanted = { ...opts, listen: true };
      this.connect();
      if (this.ws?.readyState === WebSocket.OPEN) this.raw({ type: 'session.start', ...this.wanted, sampleRate: 16000 });
    }
    await this.startAudio(micDeviceId);
  }

  async stopListening() {
    this.stopAudio();
    this.publishing = false;
    if (this.following || useLive.getState().obsClients > 0) {
      // OBS is using this session: stop listening, but keep what is on the stream
      if (this.wanted) this.wanted = { ...this.wanted, listen: false };
      this.raw({ type: 'session.listen', on: false });
      return;
    }
    this.stopping++;
    this.raw({ type: 'session.stop' });
    this.wanted = null;
    this.resumeToken = null;
  }

  send(msg: { type: string; [k: string]: unknown }) {
    this.raw(msg);
  }

  /** Follow a session started elsewhere while the console page is open. Never starts one. */
  watch() {
    this.watching = true;
    if (this.ws?.readyState === WebSocket.OPEN) this.sendWatch();
    else this.connect();
  }

  unwatch() {
    this.watching = false;
  }

  close() {
    this.watching = false;
    this.closedByUs = true;
    this.stopAudio();
    this.wanted = null;
    this.ws?.close(1000);
  }

  private async startAudio(deviceId?: string) {
    if (this.audio) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { ...(deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : {}), channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ sampleRate: 16000, latencyHint: 'interactive' });
    } catch {
      ctx = new AudioContext({ latencyHint: 'interactive' });
    }
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const node = new AudioWorkletNode(ctx, 'vf-pcm-capture', { processorOptions: { targetRate: 16000 } });
    node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => {
      if (this.ws?.readyState === WebSocket.OPEN && this.ws.bufferedAmount < 256_000) {
        for (const p of this.pending.splice(0)) this.ws.send(p);
        this.ws.send(e.data);
      } else {
        this.pending.push(e.data);
        if (this.pending.length > 10) this.pending.shift(); // keep at most ~1 s while reconnecting
      }
    };
    ctx.createMediaStreamSource(stream).connect(node);
    this.audio = { ctx, stream, node };
  }

  private stopAudio() {
    if (!this.audio) return;
    this.audio.node.port.onmessage = null;
    this.audio.stream.getTracks().forEach((t) => t.stop());
    void this.audio.ctx.close();
    this.audio = null;
    this.pending = [];
  }
}

let client: LiveClient | null = null;
export function liveClient(): LiveClient {
  client ??= new LiveClient();
  return client;
}
