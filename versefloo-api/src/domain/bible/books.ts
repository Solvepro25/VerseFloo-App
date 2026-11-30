/**
 * Canonical book list (Protestant 66-book order) with USFM codes (as used by API.Bible),
 * chapter counts and spoken/written aliases. Book IDs live here and in the database,
 * never in frontend components.
 */
export type BookDef = { code: string; name: string; chapters: number; aliases: string[]; testament: 'OT' | 'NT' };

const B = (code: string, name: string, chapters: number, testament: 'OT' | 'NT', aliases: string[] = []): BookDef => ({
  code,
  name,
  chapters,
  testament,
  aliases,
});

export const BOOKS: BookDef[] = [
  B('GEN', 'Genesis', 50, 'OT', ['gen', 'ge', 'gn']),
  B('EXO', 'Exodus', 40, 'OT', ['exod', 'exo', 'ex']),
  B('LEV', 'Leviticus', 27, 'OT', ['lev', 'le', 'lv']),
  B('NUM', 'Numbers', 36, 'OT', ['num', 'nu', 'nm', 'numb']),
  B('DEU', 'Deuteronomy', 34, 'OT', ['deut', 'deu', 'dt', 'de']),
  B('JOS', 'Joshua', 24, 'OT', ['josh', 'jos', 'jsh']),
  B('JDG', 'Judges', 21, 'OT', ['judg', 'jdg', 'jg', 'jdgs']),
  B('RUT', 'Ruth', 4, 'OT', ['rut', 'ru', 'rth']),
  B('1SA', '1 Samuel', 31, 'OT', ['1 sam', '1 sa', '1sam', '1sa', '1 s']),
  B('2SA', '2 Samuel', 24, 'OT', ['2 sam', '2 sa', '2sam', '2sa', '2 s']),
  B('1KI', '1 Kings', 22, 'OT', ['1 kgs', '1 ki', '1kgs', '1ki', '1 kin']),
  B('2KI', '2 Kings', 25, 'OT', ['2 kgs', '2 ki', '2kgs', '2ki', '2 kin']),
  B('1CH', '1 Chronicles', 29, 'OT', ['1 chron', '1 chr', '1 ch', '1chr', '1ch']),
  B('2CH', '2 Chronicles', 36, 'OT', ['2 chron', '2 chr', '2 ch', '2chr', '2ch']),
  B('EZR', 'Ezra', 10, 'OT', ['ezr', 'ezra']),
  B('NEH', 'Nehemiah', 13, 'OT', ['neh', 'ne']),
  B('EST', 'Esther', 10, 'OT', ['esth', 'est', 'es']),
  B('JOB', 'Job', 42, 'OT', ['jb']),
  B('PSA', 'Psalms', 150, 'OT', ['psalm', 'ps', 'psa', 'pss', 'psm', 'pslm']),
  B('PRO', 'Proverbs', 31, 'OT', ['prov', 'pro', 'prv', 'pr', 'proverb']),
  B('ECC', 'Ecclesiastes', 12, 'OT', ['eccl', 'ecc', 'eccles', 'qoheleth']),
  B('SNG', 'Song of Solomon', 8, 'OT', ['song of songs', 'song of sol', 'song', 'sos', 'canticles', 'canticle of canticles', 'sng']),
  B('ISA', 'Isaiah', 66, 'OT', ['isa', 'is']),
  B('JER', 'Jeremiah', 52, 'OT', ['jer', 'je', 'jr']),
  B('LAM', 'Lamentations', 5, 'OT', ['lam', 'la']),
  B('EZK', 'Ezekiel', 48, 'OT', ['ezek', 'eze', 'ezk']),
  B('DAN', 'Daniel', 12, 'OT', ['dan', 'da', 'dn']),
  B('HOS', 'Hosea', 14, 'OT', ['hos', 'ho']),
  B('JOL', 'Joel', 3, 'OT', ['joe', 'jl']),
  B('AMO', 'Amos', 9, 'OT', ['amo', 'am']),
  B('OBA', 'Obadiah', 1, 'OT', ['obad', 'oba', 'ob']),
  B('JON', 'Jonah', 4, 'OT', ['jon', 'jnh']),
  B('MIC', 'Micah', 7, 'OT', ['mic', 'mc']),
  B('NAM', 'Nahum', 3, 'OT', ['nah', 'nam', 'na']),
  B('HAB', 'Habakkuk', 3, 'OT', ['hab', 'hb']),
  B('ZEP', 'Zephaniah', 3, 'OT', ['zeph', 'zep', 'zp']),
  B('HAG', 'Haggai', 2, 'OT', ['hag', 'hg']),
  B('ZEC', 'Zechariah', 14, 'OT', ['zech', 'zec', 'zc']),
  B('MAL', 'Malachi', 4, 'OT', ['mal', 'ml']),
  B('MAT', 'Matthew', 28, 'NT', ['matt', 'mat', 'mt']),
  B('MRK', 'Mark', 16, 'NT', ['mrk', 'mar', 'mk', 'mr']),
  B('LUK', 'Luke', 24, 'NT', ['luk', 'lk']),
  B('JHN', 'John', 21, 'NT', ['jhn', 'jn', 'joh']),
  B('ACT', 'Acts', 28, 'NT', ['act', 'ac', 'acts of the apostles']),
  B('ROM', 'Romans', 16, 'NT', ['rom', 'ro', 'rm']),
  B('1CO', '1 Corinthians', 16, 'NT', ['1 cor', '1 co', '1cor', '1co']),
  B('2CO', '2 Corinthians', 13, 'NT', ['2 cor', '2 co', '2cor', '2co']),
  B('GAL', 'Galatians', 6, 'NT', ['gal', 'ga']),
  B('EPH', 'Ephesians', 6, 'NT', ['eph', 'ephes']),
  B('PHP', 'Philippians', 4, 'NT', ['phil', 'php', 'pp']),
  B('COL', 'Colossians', 4, 'NT', ['col', 'co']),
  B('1TH', '1 Thessalonians', 5, 'NT', ['1 thess', '1 thes', '1 th', '1thess', '1th']),
  B('2TH', '2 Thessalonians', 3, 'NT', ['2 thess', '2 thes', '2 th', '2thess', '2th']),
  B('1TI', '1 Timothy', 6, 'NT', ['1 tim', '1 ti', '1tim', '1ti']),
  B('2TI', '2 Timothy', 4, 'NT', ['2 tim', '2 ti', '2tim', '2ti']),
  B('TIT', 'Titus', 3, 'NT', ['tit', 'ti']),
  B('PHM', 'Philemon', 1, 'NT', ['philem', 'phm', 'pm']),
  B('HEB', 'Hebrews', 13, 'NT', ['heb']),
  B('JAS', 'James', 5, 'NT', ['jas', 'jm']),
  B('1PE', '1 Peter', 5, 'NT', ['1 pet', '1 pe', '1pet', '1pe', '1 pt']),
  B('2PE', '2 Peter', 3, 'NT', ['2 pet', '2 pe', '2pet', '2pe', '2 pt']),
  B('1JN', '1 John', 5, 'NT', ['1 jn', '1 jhn', '1jn', '1 joh']),
  B('2JN', '2 John', 1, 'NT', ['2 jn', '2 jhn', '2jn', '2 joh']),
  B('3JN', '3 John', 1, 'NT', ['3 jn', '3 jhn', '3jn', '3 joh']),
  B('JUD', 'Jude', 1, 'NT', ['jud', 'jd']),
  B('REV', 'Revelation', 22, 'NT', ['rev', 're', 'revelations', 'the revelation', 'apocalypse']),
];

export const BOOK_BY_CODE = new Map(BOOKS.map((b) => [b.code, b]));

/** Books with one chapter: "Jude 3" means verse 3. */
export const SINGLE_CHAPTER = new Set(['OBA', 'PHM', '2JN', '3JN', 'JUD']);

/** Normalise "1st", "first", "I" … to a leading digit. */
export function normaliseOrdinal(prefix: string): string | null {
  const p = prefix.toLowerCase().replace(/\.$/, '');
  if (['1', '1st', 'first', 'i'].includes(p)) return '1';
  if (['2', '2nd', 'second', 'ii'].includes(p)) return '2';
  if (['3', '3rd', 'third', 'iii'].includes(p)) return '3';
  return null;
}

/** alias (lower-case, single-spaced, numbered books as "1 x") → book code */
export const ALIASES: Map<string, string> = (() => {
  const m = new Map<string, string>();
  for (const b of BOOKS) {
    m.set(b.name.toLowerCase(), b.code);
    for (const a of b.aliases) m.set(a.toLowerCase(), b.code);
  }
  return m;
})();
