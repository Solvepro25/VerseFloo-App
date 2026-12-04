/** Messages OBS sends over /v1/live/ws, and how they become session commands (docs/LIVE_PROTOCOL.md). */
import { z } from 'zod';
import { AppearanceSettings } from '../../http/schemas.js';
import type { SessionCommand } from '../../live/link.js';

/** Format of every audio frame OBS sends: mono, signed 16-bit little-endian PCM. */
export const OBS_SAMPLE_RATE = 16_000;

const id = z.string().min(1).max(64);
const bibleCode = z.string().min(1).max(16);

export const ObsMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('obs.connect') }),
  z.object({ type: z.literal('obs.disconnect') }),
  z.object({ type: z.literal('obs.heartbeat'), t: z.number().optional(), latencyMs: z.number().int().min(0).max(60_000).optional() }),
  z.object({ type: z.literal('obs.session.join') }),
  z.object({ type: z.literal('obs.session.leave') }),
  /** With a token: rejoin after a reconnect. Without one: ask for a fresh snapshot. */
  z.object({ type: z.literal('obs.session.resume'), resumeToken: z.string().min(20).max(100).optional() }),
  // commands: each needs an ID, and is answered with command.ack
  z.object({ type: z.literal('obs.session.start'), id, listen: z.boolean(), mode: z.enum(['auto', 'manual']).default('auto') }),
  z.object({ type: z.literal('obs.session.stop'), id }),
  z.object({ type: z.literal('obs.audio.start'), id, takeover: z.boolean().default(false) }),
  z.object({ type: z.literal('obs.audio.stop'), id }),
  z.object({ type: z.literal('presentation.show_scripture'), id, reference: z.string().min(2).max(60), bibleCode: bibleCode.optional() }),
  z.object({ type: z.literal('presentation.show_song'), id, songId: z.string().min(1).max(64), stanza: z.number().int().min(0).max(100).default(0) }),
  z.object({ type: z.literal('presentation.next'), id }),
  z.object({ type: z.literal('presentation.previous'), id }),
  z.object({ type: z.literal('presentation.clear'), id }),
  z.object({ type: z.literal('presentation.mode'), id, mode: z.enum(['auto', 'manual']) }),
  z.object({ type: z.literal('presentation.version.change'), id, bibleCode }),
  z.object({ type: z.literal('presentation.settings.update'), id, appearance: AppearanceSettings }),
  z.object({ type: z.literal('suggestion.accept'), id, suggestionId: z.string().min(1).max(64) }),
  z.object({ type: z.literal('suggestion.dismiss'), id, suggestionId: z.string().min(1).max(64) }),
]);
export type ObsMessage = z.infer<typeof ObsMessage>;

/** The session command for a message; null for messages the gateway handles itself. */
export function obsCommand(m: ObsMessage): SessionCommand | null {
  switch (m.type) {
    case 'obs.session.stop':
      return { type: 'stop' };
    case 'obs.audio.start':
      return { type: 'listen', on: true, takeover: m.takeover, sampleRate: OBS_SAMPLE_RATE };
    case 'obs.audio.stop':
      return { type: 'listen', on: false, takeover: false, sampleRate: OBS_SAMPLE_RATE };
    case 'presentation.show_scripture':
      return { type: 'show_scripture', reference: m.reference, bibleCode: m.bibleCode };
    case 'presentation.show_song':
      return { type: 'show_song', songId: m.songId, stanza: m.stanza };
    case 'presentation.next':
      return { type: 'step', delta: 1 };
    case 'presentation.previous':
      return { type: 'step', delta: -1 };
    case 'presentation.clear':
      return { type: 'clear' };
    case 'presentation.mode':
      return { type: 'mode', mode: m.mode };
    case 'presentation.version.change':
      return { type: 'version', bibleCode: m.bibleCode };
    case 'presentation.settings.update':
      return { type: 'settings', appearance: m.appearance };
    case 'suggestion.accept':
      return { type: 'suggestion', action: 'accept', suggestionId: m.suggestionId };
    case 'suggestion.dismiss':
      return { type: 'suggestion', action: 'dismiss', suggestionId: m.suggestionId };
    default:
      return null;
  }
}
