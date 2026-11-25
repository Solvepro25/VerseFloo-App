'use client';

import { useEffect, useRef, useState } from 'react';
import type { AudienceMessage, AudienceTheme } from '@versefloo/api-types';
import { createAudienceTransport, lastAudienceMessage, type AudienceTransport, type TransportStatus } from './audience-transport';

/**
 * Console side: publishes `message` whenever it changes, answers sync requests, and reports
 * whether at least one projector view has pinged in the last 8 seconds.
 */
export function useAudiencePublisher(code: string | undefined, message: AudienceMessage | null, theme?: AudienceTheme) {
  const transport = useRef<AudienceTransport | null>(null);
  const latest = useRef<AudienceMessage | null>(message);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const seen = useRef(new Map<string, number>());
  const [connected, setConnected] = useState(false);
  latest.current = message;

  useEffect(() => {
    if (!code) return;
    const t = createAudienceTransport(code);
    transport.current = t;
    const off = t.subscribe((m) => {
      if (m.type === 'presence') {
        seen.current.set(m.screenId, Date.now());
        setConnected(true);
      } else if (m.type === 'sync-request') {
        if (themeRef.current) t.send({ type: 'theme', theme: themeRef.current });
        if (latest.current) t.send(latest.current);
      }
    });
    const sweep = window.setInterval(() => {
      const now = Date.now();
      for (const [id, at] of seen.current) if (now - at > 8000) seen.current.delete(id);
      setConnected(seen.current.size > 0);
    }, 3000);
    return () => {
      off();
      window.clearInterval(sweep);
      t.close();
      transport.current = null;
    };
  }, [code]);

  useEffect(() => {
    if (message) transport.current?.send(message);
  }, [message]);

  useEffect(() => {
    if (theme) transport.current?.send({ type: 'theme', theme });
  }, [theme, code]);

  return { connected };
}

/** Projector side: receives content, announces presence, asks for the current state on open. */
export function useAudienceSubscriber(code: string, initial: AudienceMessage | null) {
  const [message, setMessage] = useState<AudienceMessage | null>(initial);
  const [theme, setTheme] = useState<AudienceTheme>('classic');
  const [status, setStatus] = useState<TransportStatus>('connecting');
  useEffect(() => {
    const t = createAudienceTransport(code);
    const screenId = Math.random().toString(36).slice(2);
    // same-browser fallback until the console answers the sync request
    if (!initial) {
      const last = lastAudienceMessage();
      if (last) setMessage(last);
    }
    const offMsg = t.subscribe((m) => {
      if (m.type === 'presence' || m.type === 'sync-request') return;
      if (m.type === 'theme') setTheme(m.theme);
      else setMessage(m);
    });
    const offStatus = t.onStatus(setStatus);
    t.send({ type: 'sync-request' });
    t.send({ type: 'presence', screenId });
    const ping = window.setInterval(() => t.send({ type: 'presence', screenId }), 3000);
    const online = () => setStatus(navigator.onLine ? 'open' : 'connecting');
    window.addEventListener('online', online);
    window.addEventListener('offline', online);
    if (!navigator.onLine) setStatus('connecting');
    return () => {
      offMsg();
      offStatus();
      window.clearInterval(ping);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', online);
      t.close();
    };
    // initial is only the first-paint content
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);
  return { message, status, theme };
}
