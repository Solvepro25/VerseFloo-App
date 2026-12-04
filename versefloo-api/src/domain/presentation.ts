/**
 * Shared presentation state (pure). One state per live session; only the process that owns the
 * session writes it. Clients use `acceptUpdate` (rules in docs/OBS_ARCHITECTURE.md).
 */
import type { AudienceMessage } from '../live/protocol.js';

export type Appearance = Record<string, unknown>;
export type AudioPublisher = { clientId: string; kind: 'console' | 'obs'; label: string };
export type PresentationItem = Exclude<AudienceMessage, { type: 'theme' }>;

export type PresentationState = {
  sessionId: string;
  /** Session version: higher for every new session of the church. */
  version: number;
  /** Rises by exactly 1 for every state change in the session. */
  sequence: number;
  item: PresentationItem;
  bibleCode: string;
  mode: 'auto' | 'manual';
  appearance: Appearance | null;
  listening: boolean;
  provider: string | null;
  backup: boolean;
  audioPublisher: AudioPublisher | null;
};

export type PresentationPatch = Partial<Omit<PresentationState, 'sessionId' | 'version' | 'sequence'>>;

export function initialState(s: Pick<PresentationState, 'sessionId' | 'version' | 'bibleCode' | 'mode' | 'appearance'>): PresentationState {
  return { ...s, sequence: 1, item: { type: 'waiting' }, listening: false, provider: null, backup: false, audioPublisher: null };
}

/** The next state. Identity and ordering fields always come from `prev`, never from the patch. */
export function nextState(prev: PresentationState, patch: PresentationPatch): PresentationState {
  return { ...prev, ...patch, sessionId: prev.sessionId, version: prev.version, sequence: prev.sequence + 1 };
}

export type Order = Pick<PresentationState, 'version' | 'sequence'>;

/** What a client must do with an incoming state: apply it, drop it, or ask for a snapshot. */
export function acceptUpdate(local: Order | null, incoming: Order, isSnapshot: boolean): 'apply' | 'stale' | 'snapshot' {
  if (!local) return isSnapshot ? 'apply' : 'snapshot';
  if (incoming.version < local.version) return 'stale';
  if (incoming.version > local.version) return isSnapshot ? 'apply' : 'snapshot';
  if (isSnapshot) return incoming.sequence < local.sequence ? 'stale' : 'apply';
  if (incoming.sequence <= local.sequence) return 'stale';
  return incoming.sequence === local.sequence + 1 ? 'apply' : 'snapshot';
}
