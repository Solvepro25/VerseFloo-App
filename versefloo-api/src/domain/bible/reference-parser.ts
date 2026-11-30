/**
 * Scripture reference parser for written and spoken references.
 *
 * Handles: "John 3:16", "John 3:16-18", "John 3:16–4:2", "Genesis 1:1", "Psalm 23", "1 Corinthians 13",
 * "First Corinthians chapter thirteen", "Malachi 4", "Song of Solomon 2:4", "Song of Songs",
 * abbreviations ("Jn 3:16", "1 Cor 13:4", "Gen 1.1"), spoken numbers ("John three sixteen"),
 * "chapter X verse Y", ranges with "to/through/and", single-chapter books ("Jude 3"),
 * bare references resolved against the previous book ("3:16-18"), several references per sentence.
 *
 * Confidence reflects how explicit the reference is; the decision engine only auto-shows above its
 * threshold (default 0.85), so chapter-only or bare references become suggestions.
 */
import { ALIASES, BOOK_BY_CODE, BOOKS, SINGLE_CHAPTER, normaliseOrdinal } from './books.js';

export type ScriptureRef = {
  book: string; // USFM code, e.g. JHN
  chapter: number;
  verseStart: number | null; // null = whole chapter
  chapterEnd: number | null; // set for cross-chapter ranges
  verseEnd: number | null;
};

export type ParsedRef = ScriptureRef & {
  /** Matched text as it appeared (after number-word normalisation). */
  match: string;
  index: number;
  confidence: number;
  label: string;
};

/* ───────────── spoken numbers → digits ───────────── */

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** Converts cardinal number words to digits: "twenty three" → "23", "one hundred and nineteen" → "119", "three sixteen" → "3 16". */
export function numberWordsToDigits(text: string): string {
  // split hyphenated number words ("twenty-three") but keep digit ranges ("16-18") intact
  const tokens = text.replace(/([a-z])-([a-z])/gi, '$1 $2').split(/(\s+)/);
  const out: string[] = [];
  let i = 0;
  const word = (t: string | undefined) => (t ?? '').toLowerCase().replace(/[.,;!?]$/, '');
  const isNum = (t: string | undefined) => word(t) in UNITS || word(t) in TENS || word(t) === 'hundred';
  while (i < tokens.length) {
    const t = tokens[i]!;
    if (!isNum(t) || (word(t) === 'hundred' && !(out.length && /\d$/.test(out[out.length - 1] ?? '')))) {
      out.push(t);
      i++;
      continue;
    }
    // read one number: [units|tens [units]] [hundred [and] [tens] [units]]
    let value = 0;
    let consumed = 0;
    const peek = (k: number) => word(tokens[i + k * 2]); // skip whitespace tokens
    let w = peek(0);
    let hundreds = 0;
    if (w in UNITS && peek(1) === 'hundred') {
      hundreds = UNITS[w]! * 100;
      consumed = 2;
      if (peek(consumed) === 'and') consumed++;
      w = peek(consumed);
    }
    let rest = 0;
    if (w in TENS) {
      rest = TENS[w]!;
      consumed++;
      const u = peek(consumed);
      if (u in UNITS && UNITS[u]! < 10 && UNITS[u]! > 0) {
        rest += UNITS[u]!;
        consumed++;
      }
    } else if (w in UNITS && (hundreds || consumed === 0)) {
      rest = UNITS[w]!;
      consumed++;
    }
    value = hundreds + rest;
    if (consumed === 0) {
      out.push(t);
      i++;
      continue;
    }
    const last = tokens[i + (consumed - 1) * 2] ?? '';
    const trail = /[.,;!?]$/.test(last) ? last.slice(-1) : '';
    out.push(String(value) + trail);
    i += consumed * 2 - 1;
  }
  return out.join('');
}

/* ───────────── regex construction ───────────── */

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const BASES = (() => {
  const set = new Set<string>();
  for (const key of ALIASES.keys()) set.add(key.replace(/^[123]\s*/, ''));
  return [...set].filter(Boolean).sort((a, b) => b.length - a.length);
})();

// Roman numerals need a space ("I John"), so "Is"/"Isa" (Isaiah) are not read as "1 Samuel".
const NUM_PREFIX = '(?:(?<num>[123]|1st|2nd|3rd|first|second|third)\\s*|(?<rnum>iii|ii|i)\\s+)?';
const BOOK = `(?<book>${BASES.map((b) => escape(b).replace(/\s+/g, '\\s+')).join('|')})\\.?`;
const CHAPTER = '(?:\\s*,?\\s*(?:chapter|ch\\.?|chap\\.?)\\s*)?\\s*(?<ch>\\d{1,3})';
const VERSE_SEP = '(?:\\s*[:.]\\s*|\\s*,?\\s*(?:verses?|vv?\\.?)\\s*|\\s+(?=\\d))';
const VERSE = `(?:${VERSE_SEP}(?<vs>\\d{1,3})(?<explicitSep>)?)?`;
const RANGE = '(?:\\s*(?:-|–|—|to|through|thru|and)\\s*(?:verse\\s*)?(?:(?<ch2>\\d{1,3})\\s*:\\s*)?(?<ve>\\d{1,3}))?';

// the trailing look-ahead also refuses a dangling "-<digit>" so an invalid range is rejected whole, not truncated
const FULL_RE = new RegExp(`(?<![\\w])${NUM_PREFIX}${BOOK}${CHAPTER}${VERSE}${RANGE}(?![\\w:]|\\s*[-–—]\\s*\\d)`, 'giu');
const BARE_RE = /(?<![\w:])(?<ch>\d{1,3})\s*:\s*(?<vs>\d{1,3})(?:\s*(?:-|–|to|through)\s*(?:(?<ch2>\d{1,3})\s*:\s*)?(?<ve>\d{1,3}))?(?![\w:]|\s*[-–—]\s*\d)/g;

function resolveBook(num: string | undefined, base: string): string | null {
  const b = base.toLowerCase().replace(/\s+/g, ' ');
  if (num) {
    const n = normaliseOrdinal(num);
    if (!n) return null;
    return ALIASES.get(`${n} ${b}`) ?? ALIASES.get(`${n}${b}`) ?? null;
  }
  const code = ALIASES.get(b) ?? null;
  // a numbered book needs its number ("Corinthians 13" is ambiguous)
  if (code && /^[123]/.test(code)) return null;
  return code;
}

export function formatRef(r: ScriptureRef): string {
  const book = BOOK_BY_CODE.get(r.book);
  const name = book ? (book.code === 'PSA' ? 'Psalm' : book.name) : r.book;
  if (r.verseStart === null) return r.chapterEnd ? `${name} ${r.chapter}-${r.chapterEnd}` : `${name} ${r.chapter}`;
  let s = `${name} ${r.chapter}:${r.verseStart}`;
  if (r.chapterEnd && r.chapterEnd !== r.chapter) s += `-${r.chapterEnd}:${r.verseEnd}`;
  else if (r.verseEnd && r.verseEnd !== r.verseStart) s += `-${r.verseEnd}`;
  return s;
}

/** USFM passage ID for API.Bible: "JHN.3.16-JHN.3.18", or "JHN.3" for a whole chapter. */
export function passageId(r: ScriptureRef): string {
  if (r.verseStart === null) return `${r.book}.${r.chapter}`;
  const start = `${r.book}.${r.chapter}.${r.verseStart}`;
  const endCh = r.chapterEnd ?? r.chapter;
  const endV = r.verseEnd ?? r.verseStart;
  return endCh === r.chapter && endV === r.verseStart ? start : `${start}-${r.book}.${endCh}.${endV}`;
}

const MAX_VERSE = 176; // Psalm 119

function validate(r: ScriptureRef): boolean {
  const book = BOOK_BY_CODE.get(r.book);
  if (!book) return false;
  if (r.chapter < 1 || r.chapter > book.chapters) return false;
  if (r.chapterEnd !== null && (r.chapterEnd < r.chapter || r.chapterEnd > book.chapters)) return false;
  if (r.verseStart !== null && (r.verseStart < 1 || r.verseStart > MAX_VERSE)) return false;
  if (r.verseEnd !== null && (r.verseEnd < 1 || r.verseEnd > MAX_VERSE)) return false;
  if (r.verseStart !== null && r.verseEnd !== null && (r.chapterEnd ?? r.chapter) === r.chapter && r.verseEnd < r.verseStart) return false;
  return true;
}

export type ParseOptions = { contextBook?: string | null };

/** Extract every reference in `input`, in order of appearance. */
export function parseReferences(input: string, opts: ParseOptions = {}): ParsedRef[] {
  const text = numberWordsToDigits(input);
  const found: ParsedRef[] = [];
  const taken: Array<[number, number]> = [];

  for (const m of text.matchAll(FULL_RE)) {
    const g = m.groups ?? {};
    const code = resolveBook(g.num ?? g.rnum, g.book ?? '');
    if (!code) continue;
    const isAbbrev = !BOOKS.some((b) => b.name.toLowerCase().replace(/^[123] /, '') === (g.book ?? '').toLowerCase().replace(/\s+/g, ' ')) && !['psalm', 'song of songs', 'revelations'].includes((g.book ?? '').toLowerCase());
    const ch = Number(g.ch);
    let vs = g.vs !== undefined ? Number(g.vs) : null;
    let ve = g.ve !== undefined ? Number(g.ve) : null;
    let ch2 = g.ch2 !== undefined ? Number(g.ch2) : null;
    const raw = m[0];
    const colonForm = /\d\s*[:.]\s*\d/.test(raw) || /verses?/i.test(raw);
    // abbreviations ("Is 5", "Am 3") are only trusted in chapter:verse form
    if (isAbbrev && !colonForm) continue;

    let ref: ScriptureRef;
    if (SINGLE_CHAPTER.has(code) && vs === null) {
      // "Jude 3" = Jude 1:3; "Jude 3-5" = Jude 1:3-5
      ref = { book: code, chapter: 1, verseStart: ch, chapterEnd: null, verseEnd: ve ?? null };
    } else if (vs === null) {
      // "Psalm 23", "Psalms 23-24"
      ref = { book: code, chapter: ch, verseStart: null, chapterEnd: ve !== null && ve > ch ? ve : null, verseEnd: null };
    } else {
      if (ch2 !== null && ch2 === ch) ch2 = null;
      ref = { book: code, chapter: ch, verseStart: vs, chapterEnd: ch2, verseEnd: ve };
    }
    if (ref.verseEnd === ref.verseStart && ref.chapterEnd === null) ref.verseEnd = null;
    if (!validate(ref)) continue;

    let confidence: number;
    if (ref.verseStart !== null && colonForm) confidence = 0.97;
    else if (ref.verseStart !== null) confidence = 0.88; // "John 3 16" (spoken, no separator)
    else confidence = 0.8; // chapter only
    if (isAbbrev) confidence -= 0.02;
    vs = ref.verseStart;
    ve = ref.verseEnd;

    found.push({ ...ref, match: raw.trim(), index: m.index ?? 0, confidence, label: formatRef(ref) });
    taken.push([m.index ?? 0, (m.index ?? 0) + raw.length]);
  }

  // bare "3:16-18" uses the most recent book (in this text, or the caller's context)
  for (const m of text.matchAll(BARE_RE)) {
    const start = m.index ?? 0;
    if (taken.some(([a, b]) => start >= a && start < b)) continue;
    const before = found.filter((f) => f.index < start).pop();
    const book = before?.book ?? opts.contextBook ?? null;
    if (!book) continue;
    const g = m.groups ?? {};
    const ref: ScriptureRef = {
      book,
      chapter: Number(g.ch),
      verseStart: Number(g.vs),
      chapterEnd: g.ch2 !== undefined && Number(g.ch2) !== Number(g.ch) ? Number(g.ch2) : null,
      verseEnd: g.ve !== undefined ? Number(g.ve) : null,
    };
    if (!validate(ref)) continue;
    found.push({ ...ref, match: m[0].trim(), index: start, confidence: 0.78, label: formatRef(ref) });
  }

  return found.sort((a, b) => a.index - b.index);
}

/** Parse exactly one reference (e.g. an API query parameter). Returns null if none or invalid. */
export function parseOne(input: string): ScriptureRef | null {
  const r = parseReferences(input)[0];
  if (!r) return null;
  const { book, chapter, verseStart, chapterEnd, verseEnd } = r;
  return { book, chapter, verseStart, chapterEnd, verseEnd };
}

/**
 * Versification mapping between English (KJV-style) and Hebrew (MT/BHS-style) numbering for the
 * common divergences. Applied when a translation records versification "hebrew".
 */
export function toVersification(r: ScriptureRef, scheme: 'english' | 'hebrew'): ScriptureRef {
  if (scheme === 'english') return r;
  // Malachi 4:1-6 (English) = Malachi 3:19-24 (Hebrew)
  if (r.book === 'MAL' && r.chapter === 4) {
    return {
      book: 'MAL',
      chapter: 3,
      verseStart: r.verseStart === null ? 19 : r.verseStart + 18,
      chapterEnd: null,
      verseEnd: r.verseStart === null ? 24 : r.verseEnd === null ? null : r.verseEnd + 18,
    };
  }
  // Joel 2:28-32 (English) = Joel 3:1-5 (Hebrew); Joel 3 (English) = Joel 4 (Hebrew)
  if (r.book === 'JOL') {
    if (r.chapter === 3) return { ...r, chapter: 4, chapterEnd: r.chapterEnd ? r.chapterEnd + 1 : null };
    if (r.chapter === 2 && r.verseStart !== null && r.verseStart >= 28) {
      return { book: 'JOL', chapter: 3, verseStart: r.verseStart - 27, chapterEnd: null, verseEnd: r.verseEnd === null ? null : r.verseEnd - 27 };
    }
  }
  return r;
}
