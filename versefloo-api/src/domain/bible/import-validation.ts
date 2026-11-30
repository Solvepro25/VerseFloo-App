/**
 * Validation for Bible translation imports (pure). Input format: the JSON export of
 * github.com/jadenzaleski/bible-translations (`bt` CLI, non-flat):
 *   { info: { translation, abbreviation, language, copyright, url, fetch_date },
 *     books: [ { name, chapters: [ { number, verses: [ { number, text } ] } ] } ] }
 * The repository's MIT licence covers its software only, not the Bible text. Rights are recorded
 * separately and a translation is only activated after an admin approves the import report.
 */
import { z } from 'zod';
import { BOOKS } from './books.js';

export const BtExport = z.object({
  info: z.object({
    translation: z.string(),
    abbreviation: z.string(),
    language: z.string(),
    copyright: z.string().optional().default(''),
    url: z.string().optional().default(''),
    fetch_date: z.string().optional().default(''),
  }),
  books: z.array(
    z.object({
      name: z.string(),
      chapters: z.array(z.object({ number: z.number().int().positive(), verses: z.array(z.object({ number: z.number().int().positive(), text: z.string() })) })),
    }),
  ),
});
export type BtExport = z.infer<typeof BtExport>;

/** Rights decisions per translation (see docs/BIBLE_TRANSLATION_SOURCES.md). Only these may be imported. */
export const KNOWN_RIGHTS: Record<
  string,
  { name: string; rights: 'PUBLIC_DOMAIN' | 'LICENCE_MISSING'; licenceType: string; attribution: string; notes: string }
> = {
  KJV: {
    name: 'King James Version',
    rights: 'PUBLIC_DOMAIN',
    licenceType: 'Public domain (outside the UK)',
    attribution: 'King James Version (public domain)',
    notes: 'Public domain worldwide except the United Kingdom, where rights are vested in the Crown (Letters Patent). Owner must confirm UK distribution terms before serving UK churches.',
  },
  ASV: { name: 'American Standard Version', rights: 'PUBLIC_DOMAIN', licenceType: 'Public domain', attribution: 'American Standard Version (1901, public domain)', notes: 'Published 1901; copyright expired.' },
  WEB: {
    name: 'World English Bible',
    rights: 'PUBLIC_DOMAIN',
    licenceType: 'Public domain (dedicated)',
    attribution: 'World English Bible (public domain)',
    notes: 'Dedicated to the public domain by eBible.org. "World English Bible" is a trademark: altered text must not use the name.',
  },
  YLT: { name: "Young's Literal Translation", rights: 'PUBLIC_DOMAIN', licenceType: 'Public domain', attribution: "Young's Literal Translation (1898, public domain)", notes: 'Published 1862/1898; copyright expired.' },
  DARBY: { name: 'Darby Translation', rights: 'PUBLIC_DOMAIN', licenceType: 'Public domain', attribution: 'Darby Translation (1890, public domain)', notes: 'Published 1890; copyright expired.' },
  DRA: { name: 'Douay-Rheims 1899 American Edition', rights: 'PUBLIC_DOMAIN', licenceType: 'Public domain', attribution: 'Douay-Rheims 1899 American Edition (public domain)', notes: 'Published 1899; copyright expired. Uses Vulgate book names and numbering; 73 books.' },
};

const NAME_TO_CODE = (() => {
  const m = new Map<string, string>();
  for (const b of BOOKS) m.set(b.name.toLowerCase(), b.code);
  m.set('psalm', 'PSA');
  m.set('song of songs', 'SNG');
  m.set('revelation of john', 'REV');
  return m;
})();

export type ImportIssue = { level: 'error' | 'warning'; message: string };
export type ImportReport = {
  code: string;
  translation: string;
  books: number;
  chapters: number;
  verses: number;
  issues: ImportIssue[];
  ok: boolean;
  rights: string;
  unknownBooks: string[];
};

/** Validate structure, book names, chapter counts, verse numbering, duplicates and empty text. */
export function validateExport(data: BtExport): ImportReport {
  const issues: ImportIssue[] = [];
  const code = data.info.abbreviation.toUpperCase();
  const rights = KNOWN_RIGHTS[code];
  if (!rights) issues.push({ level: 'error', message: `No rights record for ${code}. It is marked LICENCE_MISSING and cannot go live.` });
  else if (rights.rights !== 'PUBLIC_DOMAIN') issues.push({ level: 'error', message: `${code} rights are ${rights.rights}.` });

  let chapters = 0;
  let verses = 0;
  const seenBooks = new Set<string>();
  const unknownBooks: string[] = [];
  for (const book of data.books) {
    const bc = NAME_TO_CODE.get(book.name.toLowerCase().trim());
    if (!bc) {
      unknownBooks.push(book.name);
      issues.push({ level: 'warning', message: `Unknown book "${book.name}" (not in the 66-book canon); it will be skipped.` });
      continue;
    }
    if (seenBooks.has(bc)) issues.push({ level: 'error', message: `Duplicate book ${book.name}.` });
    seenBooks.add(bc);
    const def = BOOKS.find((b) => b.code === bc)!;
    if (book.chapters.length !== def.chapters) {
      issues.push({ level: code === 'DRA' ? 'warning' : 'error', message: `${book.name}: ${book.chapters.length} chapters, expected ${def.chapters} (versification differs).` });
    }
    const seenCh = new Set<number>();
    for (const ch of book.chapters) {
      chapters++;
      if (seenCh.has(ch.number)) issues.push({ level: 'error', message: `${book.name} ${ch.number}: duplicate chapter.` });
      seenCh.add(ch.number);
      if (ch.verses.length === 0) issues.push({ level: 'error', message: `${book.name} ${ch.number}: no verses.` });
      const seenV = new Set<number>();
      let expected = 1;
      for (const v of ch.verses) {
        verses++;
        if (seenV.has(v.number)) issues.push({ level: 'error', message: `${book.name} ${ch.number}:${v.number}: duplicate verse.` });
        seenV.add(v.number);
        if (v.number !== expected) issues.push({ level: 'warning', message: `${book.name} ${ch.number}: verse ${v.number} follows ${expected - 1} (gap or reordering).` });
        expected = v.number + 1;
        if (!v.text.trim()) issues.push({ level: 'error', message: `${book.name} ${ch.number}:${v.number}: empty text.` });
      }
    }
  }
  const missing = BOOKS.filter((b) => !seenBooks.has(b.code));
  if (missing.length && missing.length < BOOKS.length) {
    issues.push({ level: 'warning', message: `Missing books: ${missing.map((b) => b.name).join(', ')}.` });
  }
  if (seenBooks.size === 0) issues.push({ level: 'error', message: 'No recognisable books.' });
  // cap issue list for storage
  const capped = issues.length > 200 ? [...issues.slice(0, 200), { level: 'warning' as const, message: `${issues.length - 200} more issues not shown.` }] : issues;
  return {
    code,
    translation: data.info.translation,
    books: seenBooks.size,
    chapters,
    verses,
    issues: capped,
    ok: !issues.some((i) => i.level === 'error'),
    rights: rights?.rights ?? 'LICENCE_MISSING',
    unknownBooks,
  };
}

export function bookCodeForName(name: string): string | null {
  return NAME_TO_CODE.get(name.toLowerCase().trim()) ?? null;
}
