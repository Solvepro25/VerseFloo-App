/**
 * Plain-text sanitisation for user content (song titles, credits, lyrics, messages).
 * We keep the exact text the user typed (no HTML escaping is stored), but strip control
 * characters and normalise Unicode. Output is always rendered as text, never as HTML.
 */
// Control characters (except tab/newline/CR) plus zero-width and bidi override characters.
// eslint-disable-next-line no-control-regex
const CONTROL = new RegExp('[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F\\u200B-\\u200F\\u202A-\\u202E\\u2066-\\u2069]', 'g');

/** Single-line field: trims, collapses internal whitespace, removes control/bidi characters. */
export function cleanLine(input: string): string {
  return input.normalize('NFC').replace(CONTROL, '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/** Multi-line field: keeps line breaks, removes control/bidi characters, trims trailing spaces. */
export function cleanText(input: string): string {
  return input
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Escape for the few places we build HTML (email templates). */
export function escapeHtml(input: string): string {
  return input.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Split pasted lyrics into stanzas on blank lines. */
export function splitStanzas(lyrics: string): string[] {
  return cleanText(lyrics)
    .split(/\n\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}
