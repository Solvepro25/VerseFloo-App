'use client';

import { create } from 'zustand';
import type { AudienceMessage } from '@versefloo/api-types';

export type NowShowing =
  | { kind: 'scripture'; reference: string; version: string; text: string; verified: boolean }
  | { kind: 'lyrics'; song: string; stanzaIndex: number; stanzaLabel: string; lines: string[] }
  | { kind: 'none' };

export type ActivityItem = { id: string; label: string; meta: string; item: NowShowing };

type ConsoleState = {
  mode: 'auto' | 'manual';
  version: string;
  listening: boolean;
  startedAt: number | null;
  elapsedBefore: number;
  now: NowShowing;
  dismissed: string[];
  activity: ActivityItem[];
  setMode: (m: 'auto' | 'manual') => void;
  setVersion: (v: string) => void;
  setListening: (on: boolean) => void;
  show: (item: Exclude<NowShowing, { kind: 'none' }>) => void;
  clear: () => void;
  /** Apply what the server says is on the audience screen (live mode). */
  applyShown: (item: NowShowing) => void;
  dismiss: (id: string) => void;
  seed: (activity: ActivityItem[]) => void;
};

/**
 * Live mode: a presenter sends show/clear requests to the API (live WebSocket) and returns true;
 * the screen state then changes when the server confirms with now.showing (applyShown).
 * Demo mode has no presenter, so show/clear update local state directly.
 */
let presenter: ((item: NowShowing) => boolean) | null = null;
export function setPresenter(p: ((item: NowShowing) => boolean) | null) {
  presenter = p;
}

const timeLabel = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/** Initial content matches design 0: John 3:16 KJV on screen, three recent items. */
export const useConsole = create<ConsoleState>((set) => ({
  mode: 'auto',
  version: 'KJV',
  listening: false,
  startedAt: null,
  elapsedBefore: 0,
  now: {
    kind: 'scripture',
    reference: 'John 3:16',
    version: 'KJV',
    verified: true,
    text: 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.',
  },
  dismissed: [],
  activity: [],
  setMode: (mode) => set({ mode }),
  setVersion: (version) => set({ version }),
  setListening: (on) =>
    set((s) =>
      on
        ? { listening: true, startedAt: Date.now() }
        : { listening: false, startedAt: null, elapsedBefore: s.elapsedBefore + (s.startedAt ? Date.now() - s.startedAt : 0) },
    ),
  show: (item) => {
    if (presenter?.(item)) return;
    useConsole.getState().applyShown(item);
  },
  applyShown: (item) =>
    set((s) => {
      if (item.kind === 'none') return { now: item };
      const label = item.kind === 'scripture' ? `${item.reference} · ${item.version}` : `${item.song} · ${item.stanzaLabel.toLowerCase()}`;
      const meta = `${item.kind === 'scripture' ? 'Scripture' : 'Song'} · ${timeLabel()}`;
      return { now: item, activity: [{ id: `${Date.now()}`, label, meta, item }, ...s.activity].slice(0, 20) };
    }),
  clear: () => {
    if (presenter?.({ kind: 'none' })) return;
    set({ now: { kind: 'none' } });
  },
  dismiss: (id) => set((s) => ({ dismissed: [...s.dismissed, id] })),
  seed: (activity) => set((s) => (s.activity.length ? s : { activity })),
}));

export function toAudienceMessage(now: NowShowing, versionName: string, copyright: string): AudienceMessage {
  if (now.kind === 'scripture') return { type: 'scripture', text: now.text, reference: now.reference, version: now.version, versionName, copyright };
  if (now.kind === 'lyrics') return { type: 'lyrics', song: now.song, stanzaLabel: now.stanzaLabel, lines: now.lines };
  return { type: 'waiting' };
}

/** Next/previous verse reference within the same chapter ("John 3:16" -> "John 3:17"). */
export function stepReference(ref: string, delta: number): string | null {
  const m = /^(.*\s)(\d+):(\d+)$/.exec(ref);
  if (!m) return null;
  const verse = Number(m[3]) + delta;
  return verse < 1 ? null : `${m[1]}${m[2]}:${verse}`;
}
