/**
 * Speech-to-text. Primary: Gemini Live API (input audio transcription over the BidiGenerateContent
 * WebSocket). Fallback: Deepgram live streaming. Both run server-side only; keys never reach a
 * browser. Audio and transcripts are processed in memory and never stored or logged.
 *
 * Wire formats checked against the official docs on 2026-11-26:
 *  - Gemini Live: setup { model, generationConfig.responseModalities, inputAudioTranscription: {} };
 *    audio via realtimeInput.audio { data (base64 16-bit LE PCM), mimeType "audio/pcm;rate=16000" };
 *    transcripts arrive in serverContent.inputTranscription.text.
 *  - Deepgram: wss://api.deepgram.com/v1/listen?model&encoding=linear16&sample_rate&channels=1&interim_results=true,
 *    header "Authorization: Token <key>", Results.channel.alternatives[0].transcript, is_final,
 *    KeepAlive / CloseStream control messages.
 */
import WebSocket from 'ws';
import { env } from '../../config/env.js';
import { resolveProvider, type Slot } from '../provider-config.js';

export type Transcript = { text: string; final: boolean; confidence: number | null; language: string | null };

export type SpeechHandlers = {
  onTranscript: (t: Transcript) => void;
  onError: (e: Error) => void;
  onClose: () => void;
};

export interface SpeechStream {
  send(pcm16: Buffer): void;
  close(): void;
}

export interface SpeechProvider {
  readonly name: string;
  connect(opts: { sampleRate: number; language: string }, h: SpeechHandlers): Promise<SpeechStream>;
}

const LANG_CODES: Record<string, string> = { English: 'en', French: 'fr', Spanish: 'es', Portuguese: 'pt', Yoruba: 'yo', Igbo: 'ig', Hausa: 'ha', Swahili: 'sw', German: 'de' };
export const languageCode = (name: string) => LANG_CODES[name] ?? (name.length <= 5 ? name : 'en');

class GeminiLive implements SpeechProvider {
  readonly name = 'GEMINI';
  constructor(
    private key: string,
    private model: string,
  ) {}
  connect(opts: { sampleRate: number; language: string }, h: SpeechHandlers): Promise<SpeechStream> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${env().GEMINI_LIVE_URL}?key=${encodeURIComponent(this.key)}`, { handshakeTimeout: 8000 });
      let ready = false;
      let buffer = '';
      const flush = (final: boolean) => {
        const text = buffer.trim();
        if (!text) return;
        h.onTranscript({ text, final, confidence: null, language: null });
        if (final) buffer = '';
      };
      const timer = setTimeout(() => {
        if (!ready) {
          ws.terminate();
          reject(new Error('Gemini Live setup timed out'));
        }
      }, 10_000);
      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            setup: {
              model: this.model.startsWith('models/') ? this.model : `models/${this.model}`,
              generationConfig: { responseModalities: ['TEXT'] },
              systemInstruction: { parts: [{ text: 'You are a silent transcription relay for a church service. Do not answer or speak.' }] },
              inputAudioTranscription: {},
            },
          }),
        );
      });
      ws.on('message', (raw) => {
        let msg: { setupComplete?: unknown; serverContent?: { inputTranscription?: { text?: string }; turnComplete?: boolean }; error?: { message?: string } };
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (msg.setupComplete !== undefined && !ready) {
          ready = true;
          clearTimeout(timer);
          resolve({
            send: (pcm) => {
              if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ realtimeInput: { audio: { data: pcm.toString('base64'), mimeType: `audio/pcm;rate=${opts.sampleRate}` } } }));
            },
            close: () => ws.close(1000),
          });
          return;
        }
        const piece = msg.serverContent?.inputTranscription?.text;
        if (piece) {
          buffer += piece;
          // sentence end → final segment; otherwise partial
          flush(/[.!?]\s*$/.test(buffer));
        }
        if (msg.serverContent?.turnComplete) flush(true);
        if (msg.error) h.onError(new Error(`Gemini: ${msg.error.message ?? 'error'}`));
      });
      ws.on('error', (e) => {
        if (!ready) reject(e);
        else h.onError(e);
      });
      ws.on('close', () => {
        clearTimeout(timer);
        flush(true);
        if (ready) h.onClose();
      });
    });
  }
}

class DeepgramLive implements SpeechProvider {
  readonly name = 'DEEPGRAM';
  constructor(
    private key: string,
    private model: string,
  ) {}
  connect(opts: { sampleRate: number; language: string }, h: SpeechHandlers): Promise<SpeechStream> {
    const q = new URLSearchParams({
      model: this.model,
      encoding: 'linear16',
      sample_rate: String(opts.sampleRate),
      channels: '1',
      interim_results: 'true',
      smart_format: 'true',
      punctuate: 'true',
      language: languageCode(opts.language),
    });
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${env().DEEPGRAM_LIVE_URL}?${q}`, { headers: { Authorization: `Token ${this.key}` }, handshakeTimeout: 8000 });
      let keepAlive: NodeJS.Timeout | null = null;
      ws.on('open', () => {
        keepAlive = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: 'KeepAlive' })), 8000);
        resolve({
          send: (pcm) => ws.readyState === WebSocket.OPEN && ws.send(pcm),
          close: () => {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'CloseStream' }));
            setTimeout(() => ws.close(1000), 500);
          },
        });
      });
      ws.on('message', (raw) => {
        let msg: { type?: string; is_final?: boolean; channel?: { alternatives?: Array<{ transcript?: string; confidence?: number }> }; metadata?: unknown };
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (msg.type !== 'Results') return;
        const alt = msg.channel?.alternatives?.[0];
        if (alt?.transcript) h.onTranscript({ text: alt.transcript, final: Boolean(msg.is_final), confidence: alt.confidence ?? null, language: null });
      });
      ws.on('error', (e) => h.onError(e));
      ws.on('unexpected-response', (_req, res) => reject(new Error(`Deepgram rejected the connection (HTTP ${res.statusCode})`)));
      ws.on('close', () => {
        if (keepAlive) clearInterval(keepAlive);
        h.onClose();
      });
    });
  }
}

/**
 * Deterministic mock for development, tests and the replay harness. It emits the next scripted line
 * every `chunksPerLine` audio chunks. `failAfterChunks` simulates a provider failure (failover tests).
 * It never produces text from real audio: it is not speech recognition.
 */
export class MockSpeech implements SpeechProvider {
  constructor(
    readonly name: string,
    private script: string[],
    private opts: { chunksPerLine?: number; failAfterChunks?: number; silentAfterChunks?: number } = {},
  ) {}
  async connect(_opts: { sampleRate: number; language: string }, h: SpeechHandlers): Promise<SpeechStream> {
    let chunks = 0;
    let line = 0;
    let closed = false;
    const per = this.opts.chunksPerLine ?? 5;
    return {
      send: () => {
        if (closed) return;
        chunks++;
        if (this.opts.failAfterChunks !== undefined && chunks > this.opts.failAfterChunks) {
          closed = true;
          setImmediate(() => h.onError(new Error(`${this.name} mock failure`)));
          return;
        }
        if (this.opts.silentAfterChunks !== undefined && chunks > this.opts.silentAfterChunks) return;
        if (chunks % per === 0 && line < this.script.length) {
          const text = this.script[line++]!;
          setImmediate(() => {
            h.onTranscript({ text: text.split(' ').slice(0, 3).join(' '), final: false, confidence: 0.6, language: 'en' });
            h.onTranscript({ text, final: true, confidence: 0.95, language: 'en' });
          });
        }
      },
      close: () => {
        if (closed) return;
        closed = true;
        setImmediate(() => h.onClose());
      },
    };
  }
}

type Factory = (slot: Slot) => Promise<SpeechProvider | null>;
let factoryOverride: Factory | null = null;

export function setSpeechFactory(f: Factory | null): void {
  factoryOverride = f;
}

/** Provider for a slot, or null if the slot is disabled/unset. */
export async function speechProvider(slot: Slot): Promise<SpeechProvider | null> {
  if (factoryOverride) return factoryOverride(slot);
  const cfg = await resolveProvider(slot);
  if (!cfg.enabled || cfg.provider === 'NONE') return null;
  if (cfg.provider === 'MOCK') {
    // a scripted line every few audio frames, so an end-to-end test can tell that audio arrived
    const script = slot === 'SPEECH_PRIMARY' ? env().STT_MOCK_SCRIPT.split('|').map((l) => l.trim()).filter(Boolean) : [];
    return new MockSpeech(`MOCK_${slot}`, script);
  }
  if (!cfg.apiKey || !cfg.modelId) throw new Error(`${cfg.provider} is not configured (key and model ID are required)`);
  if (cfg.provider === 'GEMINI') return new GeminiLive(cfg.apiKey, cfg.modelId);
  if (cfg.provider === 'DEEPGRAM') return new DeepgramLive(cfg.apiKey, cfg.modelId);
  throw new Error(`Unknown speech provider ${cfg.provider}`);
}

/** Connection test used by admin "AI providers" (opens and closes a stream; sends a short silence). */
export async function testSpeech(slot: Slot): Promise<{ ok: boolean; ms: number | null; detail: string }> {
  const t = performance.now();
  try {
    const p = await speechProvider(slot);
    if (!p) return { ok: false, ms: null, detail: 'Disabled' };
    const stream = await p.connect({ sampleRate: env().LIVE_SAMPLE_RATE, language: 'English' }, { onTranscript: () => {}, onError: () => {}, onClose: () => {} });
    stream.send(Buffer.alloc(3200));
    stream.close();
    return { ok: true, ms: Math.round(performance.now() - t), detail: `${p.name} connected` };
  } catch (e) {
    return { ok: false, ms: null, detail: e instanceof Error ? e.message : 'failed' };
  }
}
