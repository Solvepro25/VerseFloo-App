import type { AudienceMessage } from '@versefloo/api-types';

/** Design sample content (47 / 49) used for the demo preview of each mode. */
export const SAMPLE: Record<'scripture' | 'lyrics' | 'waiting', AudienceMessage> = {
  scripture: {
    type: 'scripture',
    text: 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.',
    reference: 'John 3:16',
    version: 'KJV',
    versionName: 'King James Version',
    copyright: 'King James Version · Public domain',
  },
  lyrics: {
    type: 'lyrics',
    song: 'Amazing Grace',
    stanzaLabel: 'Stanza 2',
    lines: ['’Twas grace that taught my heart to fear,', 'And grace my fears relieved;', 'How precious did that grace appear', 'The hour I first believed.'],
  },
  waiting: { type: 'waiting' },
};

