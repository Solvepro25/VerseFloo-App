import { z } from 'zod';

/** Shared presentation state of a live session (docs/LIVE_PROTOCOL.md, "Shared presentation state"). */
export const PresentationItem = z.discriminatedUnion('type', [
  z.object({ type: z.literal('scripture'), text: z.string(), reference: z.string(), version: z.string(), versionName: z.string(), copyright: z.string() }),
  z.object({ type: z.literal('lyrics'), song: z.string(), stanzaLabel: z.string(), lines: z.array(z.string()), credits: z.string().optional() }),
  z.object({ type: z.literal('waiting') }),
]);
export type PresentationItem = z.infer<typeof PresentationItem>;

export const AudioPublisher = z.object({ clientId: z.string(), kind: z.enum(['console', 'obs']), label: z.string() });
export type AudioPublisher = z.infer<typeof AudioPublisher>;

export const PresentationState = z.object({
  sessionId: z.string(),
  version: z.number(),
  sequence: z.number().int(),
  item: PresentationItem,
  bibleCode: z.string(),
  mode: z.enum(['auto', 'manual']),
  listening: z.boolean(),
  provider: z.string().nullable(),
  backup: z.boolean(),
  audioPublisher: AudioPublisher.nullable(),
});
export type PresentationState = z.infer<typeof PresentationState>;

type Order = Pick<PresentationState, 'version' | 'sequence'>;

/** What to do with an incoming state. Same rules as versefloo-api/src/domain/presentation.ts. */
export function acceptUpdate(local: Order | null, incoming: Order, isSnapshot: boolean): 'apply' | 'stale' | 'snapshot' {
  if (!local) return isSnapshot ? 'apply' : 'snapshot';
  if (incoming.version < local.version) return 'stale';
  if (incoming.version > local.version) return isSnapshot ? 'apply' : 'snapshot';
  if (isSnapshot) return incoming.sequence < local.sequence ? 'stale' : 'apply';
  if (incoming.sequence <= local.sequence) return 'stale';
  return incoming.sequence === local.sequence + 1 ? 'apply' : 'snapshot';
}
