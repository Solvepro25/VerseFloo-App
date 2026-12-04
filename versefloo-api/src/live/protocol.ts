/** Live console WebSocket protocol (documented in docs/LIVE_PROTOCOL.md). */
import { z } from 'zod';
import type { PresentationState } from '../domain/presentation.js';

export const ClientMessage = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('session.start'),
    mode: z.enum(['auto', 'manual']).default('auto'),
    language: z.string().max(40).default('English'),
    sampleRate: z.number().int().min(8000).max(48000).optional(),
    bibleCode: z.string().max(16).optional(),
    resumeToken: z.string().max(100).optional(),
    /** false = present-only (manual control of the audience screen; no speech, no talk time used). */
    listen: z.boolean().default(true),
  }),
  /** Follow the church's live session when there is one (for example, started in OBS). Never starts one. */
  z.object({ type: z.literal('session.watch'), resumeToken: z.string().max(100).optional() }),
  z.object({ type: z.literal('audio.chunk'), data: z.string().max(200_000) }),
  z.object({ type: z.literal('session.stop') }),
  /** Start or stop listening without changing the session, so attached OBS clients stay connected. */
  z.object({ type: z.literal('session.listen'), on: z.boolean(), takeover: z.boolean().default(false) }),
  z.object({ type: z.literal('control.next') }),
  z.object({ type: z.literal('control.previous') }),
  z.object({ type: z.literal('control.clear') }),
  z.object({ type: z.literal('control.mode'), mode: z.enum(['auto', 'manual']) }),
  z.object({ type: z.literal('show.scripture'), reference: z.string().min(2).max(60), bibleCode: z.string().max(16).optional() }),
  z.object({ type: z.literal('show.song'), songId: z.string().max(64), stanza: z.number().int().min(0).max(100).default(0) }),
  z.object({ type: z.literal('suggestion.accept'), id: z.string().max(64) }),
  z.object({ type: z.literal('suggestion.dismiss'), id: z.string().max(64) }),
  z.object({ type: z.literal('version.change'), bibleCode: z.string().max(16) }),
  z.object({ type: z.literal('ping'), t: z.number().optional() }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

/** What an audience screen receives (matches packages/api-types AudienceMessage). */
export type AudienceMessage =
  | { type: 'scripture'; text: string; reference: string; version: string; versionName: string; copyright: string }
  | { type: 'lyrics'; song: string; stanzaLabel: string; lines: string[]; credits?: string }
  | { type: 'waiting' }
  | { type: 'theme'; theme: 'classic' | 'light' | 'high-contrast' };

export type Suggestion = { id: string; reference: string; confidence: number; layer: string; preview: string | null };

export type ServerMessage =
  | { type: 'session.started'; sessionId: string; resumeToken: string; mode: 'auto' | 'manual'; provider: string; resumed: boolean; clientId: string }
  | { type: 'listening.state'; state: 'listening' | 'reconnecting' | 'paused' | 'stopped'; provider: string | null; backup: boolean }
  | { type: 'usage.tick'; sessionSeconds: number; usedSeconds: number; allowanceSeconds: number; remainingSeconds: number }
  | { type: 'now.showing'; item: AudienceMessage; trigger: 'AUTO' | 'MANUAL' | 'SUGGESTION_ACCEPTED' }
  | { type: 'suggestions'; items: Suggestion[] }
  | { type: 'song.following'; follow: { songId: string; title: string; credit: string; confidence: number; stanzas: string[]; current: number } | null }
  | { type: 'warning'; code: 'BACKUP_SPEECH' | 'USAGE_80' | 'USAGE_EXHAUSTED' | 'BIBLE_SOURCE_UNAVAILABLE' | 'REASONING_PAUSED' | 'LANGUAGE_UNSUPPORTED' | 'IDLE' | 'MAX_DURATION'; message: string }
  | { type: 'obs.presence'; clients: number }
  | { type: 'presentation.state'; snapshot: boolean; state: PresentationState }
  | { type: 'command.ack'; id: string; ok: boolean; sequence: number; version: number; code?: string; message?: string }
  | { type: 'force_logout'; reason: string }
  | { type: 'error'; code: string; message: string }
  | { type: 'pong'; t?: number };
