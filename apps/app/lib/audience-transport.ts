'use client';

import { AudienceMessage } from '@versefloo/api-types';
import { useMocks, wsUrl } from '@versefloo/config';

/**
 * Audience screen sync. The console publishes what is on screen; projector views subscribe.
 *
 *  - BroadcastChannelTransport: same browser, any number of tabs/windows (local default).
 *  - WebSocketTransport: cross-device realtime, used when NEXT_PUBLIC_REALTIME_URL is set.
 *    Protocol (docs/BACKEND.md): connect to `${url}/audience/${code}`; each frame is one
 *    JSON AudienceMessage. The console's socket is authenticated by the session cookie.
 *
 * Every incoming frame is validated with the shared Zod schema before it reaches the UI.
 */
export interface AudienceTransport {
  send(msg: AudienceMessage): void;
  subscribe(fn: (msg: AudienceMessage) => void): () => void;
  /** 'open' | 'connecting' | 'closed' for status UI ("Reconnecting…"). */
  onStatus(fn: (s: TransportStatus) => void): () => void;
  close(): void;
}
export type TransportStatus = 'open' | 'connecting' | 'closed';

const CHANNEL = 'versefloo-audience';
const LAST_KEY = 'vf-audience-last';

class BroadcastChannelTransport implements AudienceTransport {
  private ch: BroadcastChannel;
  constructor() {
    // one channel per browser: the console and every projector tab/window share it
    this.ch = new BroadcastChannel(CHANNEL);
  }
  send(msg: AudienceMessage) {
    this.ch.postMessage(msg);
    try {
      // lets a projector window opened later show the current content straight away
      sessionStorage.setItem(LAST_KEY, JSON.stringify(msg));
      localStorage.setItem(LAST_KEY, JSON.stringify(msg));
    } catch {
      /* storage unavailable */
    }
  }
  subscribe(fn: (msg: AudienceMessage) => void) {
    const h = (e: MessageEvent) => {
      const parsed = AudienceMessage.safeParse(e.data);
      if (parsed.success) fn(parsed.data);
    };
    this.ch.addEventListener('message', h);
    return () => this.ch.removeEventListener('message', h);
  }
  onStatus(fn: (s: TransportStatus) => void) {
    fn('open');
    return () => {};
  }
  close() {
    this.ch.close();
  }
}

class WebSocketTransport implements AudienceTransport {
  private ws: WebSocket | null = null;
  private listeners = new Set<(m: AudienceMessage) => void>();
  private statusListeners = new Set<(s: TransportStatus) => void>();
  private queue: AudienceMessage[] = [];
  private retry = 0;
  private closed = false;
  constructor(private url: string) {
    this.connect();
  }
  private setStatus(s: TransportStatus) {
    this.statusListeners.forEach((f) => f(s));
  }
  private connect() {
    this.setStatus('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.setStatus('open');
      this.queue.splice(0).forEach((m) => ws.send(JSON.stringify(m)));
    };
    ws.onmessage = (e) => {
      try {
        const parsed = AudienceMessage.safeParse(JSON.parse(String(e.data)));
        if (parsed.success) this.listeners.forEach((f) => f(parsed.data));
      } catch {
        /* ignore malformed frame */
      }
    };
    ws.onclose = () => {
      if (this.closed) return this.setStatus('closed');
      this.setStatus('connecting');
      const delay = Math.min(15000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }
  send(msg: AudienceMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    else this.queue.push(msg);
  }
  subscribe(fn: (m: AudienceMessage) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  onStatus(fn: (s: TransportStatus) => void) {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }
  close() {
    this.closed = true;
    this.ws?.close();
  }
}

/**
 * Live mode: the read-only audience socket of the API (GET /v1/audience/ws?token=). It only receives;
 * what it shows is published by the live console session on the server.
 * Demo mode: BroadcastChannel (same browser only).
 */
export function createAudienceTransport(code: string): AudienceTransport {
  if (!useMocks && wsUrl) return new WebSocketTransport(`${wsUrl}/v1/audience/ws?token=${encodeURIComponent(code)}`);
  return new BroadcastChannelTransport();
}

/** Last message published in this browser (BroadcastChannel mode). */
export function lastAudienceMessage(): AudienceMessage | null {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    if (!raw) return null;
    const parsed = AudienceMessage.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
