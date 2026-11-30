/**
 * Song submission rules (pure). Credits are attribution only, never permission: a song can only
 * be approved when the contributor made the rights declaration, whatever the credits say.
 */
import { z } from 'zod';
import { cleanLine, cleanText, splitStanzas } from '../lib/sanitize.js';

export const CREDITS_MAX = 300;

export const CreditsField = z
  .string()
  .max(CREDITS_MAX * 2)
  .transform((s) => cleanLine(s))
  .pipe(z.string().max(CREDITS_MAX, `Credits must be ${CREDITS_MAX} characters or fewer`))
  .transform((s) => (s === '' ? null : s));

export const SongInput = z.object({
  title: z.string().transform(cleanLine).pipe(z.string().min(1, 'Enter the song title').max(160)),
  author: z.string().transform(cleanLine).pipe(z.string().min(1, 'Enter the author').max(160)),
  language: z.string().transform(cleanLine).pipe(z.string().min(1, 'Enter the language').max(40)),
  lyrics: z.string().max(20_000).transform(cleanText).pipe(z.string().min(10, 'Paste the lyrics')),
  credits: CreditsField.nullish().transform((v) => v ?? null),
  rightsConfirmed: z.literal(true, { error: 'Confirm you have the right to share these lyrics' }),
  permissionSource: z
    .string()
    .max(1000)
    .transform(cleanText)
    .transform((s) => (s === '' ? null : s))
    .nullish()
    .transform((v) => v ?? null),
});
export type SongInput = z.output<typeof SongInput>;

export function stanzasFrom(lyrics: string): Array<{ ordinal: number; label: string; text: string }> {
  return splitStanzas(lyrics)
    .slice(0, 60)
    .map((text, i) => ({ ordinal: i, label: /^(chorus|refrain)\b/i.test(text) ? 'Chorus' : `Verse ${i + 1}`, text }));
}

export type ApprovalCheck = { ok: boolean; problems: string[] };

/** Moderators must see title, author, credits and the rights declaration; approval needs the declaration. */
export function canApprove(song: { rightsAttested: boolean; title: string; stanzaCount: number; openTakedowns: number }): ApprovalCheck {
  const problems: string[] = [];
  if (!song.rightsAttested) problems.push('The contributor has not declared the right to share these lyrics. Credits do not grant permission.');
  if (!song.title.trim()) problems.push('The song has no title.');
  if (song.stanzaCount === 0) problems.push('The song has no lyrics.');
  if (song.openTakedowns > 0) problems.push('There is an open takedown request for this song.');
  return { ok: problems.length === 0, problems };
}

/** Cheap abuse signals shown to moderators (not a block on their own). */
export function abuseSignals(text: string): string[] {
  const s: string[] = [];
  if (/https?:\/\//i.test(text)) s.push('Contains a link');
  if (/(.)\1{9,}/.test(text)) s.push('Repeated characters');
  if (/<\s*\/?\s*[a-z][^>]*>/i.test(text)) s.push('Contains HTML-like markup');
  return s;
}
