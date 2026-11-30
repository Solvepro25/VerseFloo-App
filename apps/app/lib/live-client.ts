'use client';

/**
 * Live console client for GET /v1/live/ws (protocol: docs/LIVE_PROTOCOL.md).
 * - Microphone → AudioWorklet → 16 kHz mono PCM16 frames (100 ms) sent as binary WebSocket frames.
 * - Low latency: frames are sent as soon as they are produced; at most ~1 s is buffered while the
 *   socket reconnects, older audio is dropped rather than queued.
 * - Reconnects with backoff and resumes the server session with its resume token.
 * - Audio and transcripts never touch storage; nothing is recorded in the browser.
 */
import { create } from 'zustand';
import { wsUrl } from '@versefloo/config';
import type { AudienceMessage } from '@versefloo/api-types';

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
type Listener = { showing: (item: AudienceMessage, trigger: string) => void; changed: () => void; forceLogout: (reason: string) => void; error: (e: { code: string; message: string }) => void };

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
      for (const q of this.queue.splice(0)) ws.send(q);
    };
    ws.onmessage = (e) => this.onMessage(String(e.data));
    ws.onclose = (e) => {
      useLive.setState({ socket: 'closed' });
      this.ws = null;
      if (this.closedByUs || e.code === 4001 || !this.wanted) return;
      const delay = Math.min(10_000, 500 * 2 ** this.retry++);
      setTimeout(() => this.wanted && this.connect(), delay);
    };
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
        useLive.setState({ session: this.wanted?.listen ? 'listening' : 'present', lastError: null });
        break;
      case 'listening.state':
        useLive.setState({ provider: (m.provider as string | null) ?? null, backup: Boolean(m.backup), speechUnavailable: m.state === 'reconnecting' && !m.provider });
        if (m.state === 'stopped') {
          this.resumeToken = null;
          useLive.setState({ session: 'none' });
        }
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
        this.stopAudio();
        this.emit('forceLogout', String(m.reason ?? 'signed-out'));
        break;
      case 'error': {
        const err = { code: String(m.code), message: String(m.message) };
        useLive.setState({ lastError: err });
        if (err.code === 'usage_exhausted' || err.code === 'session_active' || err.code === 'language_unsupported') {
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
    if (this.wanted) return;
    this.wanted = { ...opts, listen: false };
    this.connect();
    if (this.ws?.readyState === WebSocket.OPEN) this.raw({ type: 'session.start', ...this.wanted, sampleRate: 16000 });
  }

  /** Start listening: opens the microphone, starts a listening session and streams PCM frames. */
  async startListening(opts: StartOpts, micDeviceId?: string) {
    if (this.wanted && !this.wanted.listen) {
      this.raw({ type: 'session.stop' });
      this.resumeToken = null;
    }
    this.wanted = { ...opts, listen: true };
    this.connect();
    if (this.ws?.readyState === WebSocket.OPEN) this.raw({ type: 'session.start', ...this.wanted, sampleRate: 16000 });
    await this.startAudio(micDeviceId);
  }

  async stopListening() {
    this.stopAudio();
    this.raw({ type: 'session.stop' });
    this.wanted = null;
    this.resumeToken = null;
  }

  send(msg: { type: string; [k: string]: unknown }) {
    this.raw(msg);
  }

  close() {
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
