import { describe, expect, it } from 'vitest';
import { formatRef, numberWordsToDigits, parseOne, parseReferences, passageId, toVersification } from '../../src/domain/bible/reference-parser.js';

const one = (s: string) => {
  const r = parseReferences(s);
  expect(r, s).toHaveLength(1);
  return r[0]!;
};

describe('reference parser: written forms', () => {
  it.each([
    ['John 3:16', 'JHN', 3, 16, null, 'John 3:16'],
    ['Genesis 1:1', 'GEN', 1, 1, null, 'Genesis 1:1'],
    ['John 3:16-18', 'JHN', 3, 16, 18, 'John 3:16-18'],
    ['John 3:16–18', 'JHN', 3, 16, 18, 'John 3:16-18'],
    ['Jn 3:16', 'JHN', 3, 16, null, 'John 3:16'],
    ['Gen 1.1', 'GEN', 1, 1, null, 'Genesis 1:1'],
    ['1 Cor 13:4-7', '1CO', 13, 4, 7, '1 Corinthians 13:4-7'],
    ['Rev. 21:4', 'REV', 21, 4, null, 'Revelation 21:4'],
    ['Song of Solomon 2:4', 'SNG', 2, 4, null, 'Song of Solomon 2:4'],
    ['Song of Songs 8:7', 'SNG', 8, 7, null, 'Song of Solomon 8:7'],
    ['Psalms 119:105', 'PSA', 119, 105, null, 'Psalm 119:105'],
    ['psalm 23:1', 'PSA', 23, 1, null, 'Psalm 23:1'],
    ['Phil 4:13', 'PHP', 4, 13, null, 'Philippians 4:13'],
  ])('%s', (input, book, ch, vs, ve, label) => {
    const r = one(input);
    expect(r.book).toBe(book);
    expect(r.chapter).toBe(ch);
    expect(r.verseStart).toBe(vs);
    expect(r.verseEnd).toBe(ve);
    expect(r.label).toBe(label);
    expect(r.confidence).toBeGreaterThanOrEqual(0.85);
  });

  it('whole chapters: Psalm 23, 1 Corinthians 13, Malachi 4', () => {
    for (const [s, book, ch] of [
      ['Psalm 23', 'PSA', 23],
      ['1 Corinthians 13', '1CO', 13],
      ['Malachi 4', 'MAL', 4],
    ] as const) {
      const r = one(s);
      expect(r.book).toBe(book);
      expect(r.chapter).toBe(ch);
      expect(r.verseStart).toBeNull();
      expect(r.confidence).toBeLessThan(0.85); // chapter-only → suggestion, not auto-show
    }
  });

  it('cross-chapter range', () => {
    const r = one('John 3:16-4:2');
    expect(r).toMatchObject({ book: 'JHN', chapter: 3, verseStart: 16, chapterEnd: 4, verseEnd: 2 });
    expect(r.label).toBe('John 3:16-4:2');
  });

  it('several references in one sentence, in order', () => {
    const r = parseReferences('Read Romans 8:28 and then turn to John 3:16, and finally Psalm 23');
    expect(r.map((x) => x.label)).toEqual(['Romans 8:28', 'John 3:16', 'Psalm 23']);
  });

  it('bare reference uses the previous book', () => {
    const r = parseReferences('Turn to John 3:16 and look also at 3:17-18');
    expect(r.map((x) => x.label)).toEqual(['John 3:16', 'John 3:17-18']);
    expect(r[1]!.confidence).toBeLessThan(0.85);
  });

  it('bare reference uses the caller context book', () => {
    expect(parseReferences('now verse 3:16-18', { contextBook: 'JHN' }).map((x) => x.label)).toEqual(['John 3:16-18']);
    expect(parseReferences('3:16-18')).toEqual([]);
  });
});

describe('reference parser: spoken forms', () => {
  it('number words', () => {
    expect(numberWordsToDigits('john three sixteen')).toBe('john 3 16');
    expect(numberWordsToDigits('psalm twenty three')).toBe('psalm 23');
    expect(numberWordsToDigits('psalm one hundred and nineteen verse one hundred five')).toBe('psalm 119 verse 105');
    expect(numberWordsToDigits('twenty-three')).toBe('23');
  });

  it('John three sixteen', () => {
    const r = one('turn with me to John three sixteen');
    expect(r.label).toBe('John 3:16');
    expect(r.confidence).toBeGreaterThanOrEqual(0.85);
  });

  it('chapter X verse Y', () => {
    expect(one('Genesis chapter one verse one').label).toBe('Genesis 1:1');
    expect(one('John chapter 3 verses 16 to 18').label).toBe('John 3:16-18');
  });

  it('ordinal book names', () => {
    expect(one('First Corinthians chapter thirteen').label).toBe('1 Corinthians 13');
    expect(one('Second Timothy 3:16').label).toBe('2 Timothy 3:16');
    expect(one('1st John 4:8').label).toBe('1 John 4:8');
    expect(one('I John 1:9').label).toBe('1 John 1:9');
    expect(one('III John 1:4').label).toBe('3 John 1:4');
  });

  it('single-chapter books: Jude 3 means verse 3', () => {
    expect(one('Jude 3').label).toBe('Jude 1:3');
    expect(one('Philemon 6').label).toBe('Philemon 1:6');
    expect(one('Obadiah 1:4').label).toBe('Obadiah 1:4');
  });
});

describe('reference parser: rejects', () => {
  it('impossible chapters and verses', () => {
    expect(parseReferences('John 22:1')).toEqual([]);
    expect(parseReferences('Malachi 5')).toEqual([]);
    expect(parseReferences('Psalm 151')).toEqual([]);
    expect(parseReferences('John 3:200')).toEqual([]);
    expect(parseReferences('John 3:18-16')).toEqual([]);
  });

  it('numbered books without their number are ambiguous', () => {
    expect(parseReferences('Corinthians 13')).toEqual([]);
  });

  it('short abbreviations only count in chapter:verse form', () => {
    expect(parseReferences('this is 5 minutes')).toEqual([]);
    expect(parseReferences('I am 3 years old')).toEqual([]);
    expect(one('Is 53:5').label).toBe('Isaiah 53:5');
  });

  it('ordinary speech has no references', () => {
    expect(parseReferences('Good morning church, please be seated')).toEqual([]);
    expect(parseReferences('we have 2 announcements and 3 songs')).toEqual([]);
  });
});

describe('formatting, passage IDs and versification', () => {
  it('passage IDs for API.Bible', () => {
    expect(passageId(parseOne('John 3:16')!)).toBe('JHN.3.16');
    expect(passageId(parseOne('John 3:16-18')!)).toBe('JHN.3.16-JHN.3.18');
    expect(passageId(parseOne('Psalm 23')!)).toBe('PSA.23');
    expect(passageId(parseOne('John 3:16-4:2')!)).toBe('JHN.3.16-JHN.4.2');
  });
  it('formatRef', () => {
    expect(formatRef({ book: 'PSA', chapter: 23, verseStart: null, chapterEnd: null, verseEnd: null })).toBe('Psalm 23');
  });
  it('Malachi 4 maps to Malachi 3:19-24 in Hebrew numbering', () => {
    expect(toVersification(parseOne('Malachi 4:5')!, 'hebrew')).toMatchObject({ book: 'MAL', chapter: 3, verseStart: 23 });
    expect(toVersification(parseOne('Malachi 4')!, 'hebrew')).toMatchObject({ chapter: 3, verseStart: 19, verseEnd: 24 });
    expect(toVersification(parseOne('Joel 2:28')!, 'hebrew')).toMatchObject({ chapter: 3, verseStart: 1 });
    expect(toVersification(parseOne('John 3:16')!, 'hebrew')).toMatchObject({ chapter: 3, verseStart: 16 });
  });
});
