/**
 * Link between an attached client (OBS or a joined console) and the process that owns its session.
 * Commands always travel over the bus, so it makes no difference which API instance the client is
 * connected to. Audio takes the same route only when the owner is another process; it is relayed in
 * memory and never stored.
 */
import type { Appearance, AudioPublisher, PresentationState } from '../domain/presentation.js';
import { randomToken } from '../lib/crypto.js';
import { channels, getPresentationState, publish, subscribe } from '../realtime/bus.js';
import type { ServerMessage, Suggestion } from './protocol.js';

export type Member = AudioPublisher;

export type SessionCommand =
  | { type: 'join'; resumeToken?: string | undefined }
  | { type: 'leave'; explicit: boolean }
  | { type: 'snapshot' }
  | { type: 'show_scripture'; reference: string; bibleCode?: string | undefined }
  | { type: 'show_song'; songId: string; stanza: number }
  | { type: 'step'; delta: 1 | -1 }
  | { type: 'clear' }
  | { type: 'mode'; mode: 'auto' | 'manual' }
  | { type: 'version'; bibleCode: string }
  | { type: 'settings'; appearance: Appearance }
  | { type: 'reload_settings' }
  | { type: 'suggestion'; action: 'accept' | 'dismiss'; suggestionId: string }
  | { type: 'listen'; on: boolean; takeover: boolean; sampleRate: number }
  | { type: 'stop' };

export type SongFollow = Extract<ServerMessage, { type: 'song.following' }>['follow'];
export type Usage = { sessionSeconds: number; usedSeconds: number; allowanceSeconds: number; remainingSeconds: number };

/** Everything a client needs when it joins or asks for a snapshot. */
export type Snapshot = {
  state: PresentationState;
  clientId: string;
  /** Only for joined consoles; OBS uses the resume token stored in ObsSession. */
  resumeToken?: string;
  suggestions: Suggestion[];
  song: SongFollow;
  usage: Usage;
  screens: number;
  obsClients: number;
};

export type CommandResult = ({ ok: true; snapshot?: Snapshot } | { ok: false; code: string; message: string }) & { sequence: number; version: number };

export type Inbound =
  | { t: 'command'; request: string; replyTo: string; from: Member; commandId: string | null; command: SessionCommand }
  | { t: 'audio'; from: string; data: string }
  | { t: 'seen'; from: string };

export type Outbound =
  | { t: 'event'; type: string; state: PresentationState }
  | { t: 'info'; type: string; sessionId: string; version: number; sequence: number; data: Record<string, unknown> }
  | { t: 'console'; message: ServerMessage };

/** Failure with a code the client understands. */
export class SessionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const processId = randomToken(9);
const waiting = new Map<string, (r: CommandResult) => void>();
let listening: Promise<unknown> | null = null;

export function reply(to: Pick<Extract<Inbound, { t: 'command' }>, 'request' | 'replyTo'>, result: CommandResult): Promise<void> {
  return publish(to.replyTo, { request: to.request, result });
}

/** Send a command to the session's owner and wait for its result. */
export async function dispatch(sessionId: string, from: Member, commandId: string | null, command: SessionCommand, timeoutMs = 15_000): Promise<CommandResult> {
  listening ??= subscribe(channels.liveReply(processId), (m) => {
    const r = m as { request: string; result: CommandResult };
    waiting.get(r.request)?.(r.result);
  }).catch((e: unknown) => {
    listening = null;
    throw e;
  });
  await listening;
  const request = randomToken(12);
  return new Promise<CommandResult>((resolve) => {
    const done = (r: CommandResult) => {
      clearTimeout(timer);
      waiting.delete(request);
      resolve(r);
    };
    // the command may still have run: clients retry with the same command ID, which never runs it twice
    const timer = setTimeout(() => done({ ok: false, code: 'timeout', message: 'The live session did not answer. Try again.', sequence: 0, version: 0 }), timeoutMs);
    waiting.set(request, done);
    const msg: Inbound = { t: 'command', request, replyTo: channels.liveReply(processId), from, commandId, command };
    publish(channels.liveIn(sessionId), msg).catch(() => done({ ok: false, code: 'unavailable', message: 'The live service is unavailable. Try again.', sequence: 0, version: 0 }));
  });
}

/** Apply settings saved outside the live session (for example on the Settings page) to a running one. */
export async function reloadLiveSettings(userId: string): Promise<void> {
  const state = await getPresentationState(userId);
  if (state) void dispatch(state.sessionId, { clientId: 'settings', kind: 'console', label: 'Settings' }, null, { type: 'reload_settings' }, 3000);
}
