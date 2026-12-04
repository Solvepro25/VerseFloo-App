/**
 * E2E support (test databases only): makes KJV usable with the fixture verses, clears Starter prices
 * so the admin journey sets them, and creates a fresh Super Admin with a known password and no
 * authenticator yet. Prints {email,password} as JSON. Refuses to run unless the DB name contains "test".
 */
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../src/lib/password.js';
import fixture from './fixtures/kjv-sample.json' with { type: 'json' };
import { BOOKS } from '../src/domain/bible/books.js';

const url = process.env.DATABASE_URL ?? '';
if (!/test/i.test(url)) throw new Error('e2e-seed only runs against a test database');
const db = new PrismaClient();

const kjv = await db.bibleVersion.findUniqueOrThrow({ where: { code: 'KJV' } });
if (kjv.verseCount === 0) {
  for (const b of fixture.books) {
    const def = BOOKS.find((x) => x.name === b.name)!;
    const book = await db.bibleBook.upsert({ where: { versionId_code: { versionId: kjv.id, code: def.code } }, create: { versionId: kjv.id, code: def.code, name: def.name, ordinal: BOOKS.indexOf(def), chapterCount: def.chapters }, update: {} });
    for (const c of b.chapters)
      for (const v of c.verses)
        await db.bibleVerse.upsert({ where: { versionId_bookId_chapter_verse: { versionId: kjv.id, bookId: book.id, chapter: c.number, verse: v.number } }, create: { versionId: kjv.id, bookId: book.id, chapter: c.number, verse: v.number, text: v.text }, update: {} });
  }
}
await db.bibleVersion.update({ where: { id: kjv.id }, data: { status: 'ACTIVE', verseCount: Math.max(kjv.verseCount, 7) } });
// a second translation for translation-change tests: two verses of the World English Bible (public domain)
const web = await db.bibleVersion.findUniqueOrThrow({ where: { code: 'WEB' } });
if (web.verseCount === 0) {
  const john = await db.bibleBook.upsert({ where: { versionId_code: { versionId: web.id, code: 'JHN' } }, create: { versionId: web.id, code: 'JHN', name: 'John', ordinal: 42, chapterCount: 21 }, update: {} });
  const verses: Record<number, string> = {
    16: 'For God so loved the world, that he gave his only born Son, that whoever believes in him should not perish, but have eternal life.',
    17: "For God didn't send his Son into the world to judge the world, but that the world should be saved through him.",
  };
  for (const [verse, text] of Object.entries(verses))
    await db.bibleVerse.upsert({ where: { versionId_bookId_chapter_verse: { versionId: web.id, bookId: john.id, chapter: 3, verse: Number(verse) } }, create: { versionId: web.id, bookId: john.id, chapter: 3, verse: Number(verse), text }, update: {} });
  await db.bibleVersion.update({ where: { id: web.id }, data: { status: 'ACTIVE', verseCount: 2 } });
}
// one approved public-domain hymn, so live tests can show lyrics (live shows approved songs only)
if (!(await db.song.findFirst({ where: { title: 'Amazing Grace (E2E)', status: 'APPROVED' } }))) {
  await db.song.create({
    data: {
      title: 'Amazing Grace (E2E)',
      author: 'John Newton',
      credits: 'Words: John Newton (1779), public domain',
      language: 'English',
      rights: 'PUBLIC_DOMAIN',
      status: 'APPROVED',
      rightsAttested: true,
      rightsAttestedAt: new Date(),
      moderatedAt: new Date(),
      stanzas: {
        create: [
          { ordinal: 0, label: 'Verse 1', text: 'Amazing grace! How sweet the sound\nThat saved a wretch like me!\nI once was lost, but now am found;\nWas blind, but now I see.' },
          { ordinal: 1, label: 'Verse 2', text: "'Twas grace that taught my heart to fear,\nAnd grace my fears relieved;\nHow precious did that grace appear\nThe hour I first believed." },
        ],
      },
    },
  });
}
await db.planPrice.updateMany({ where: { plan: { code: 'STARTER' } }, data: { published: false } });
const email = `e2e-admin-${randomBytes(4).toString('hex')}@example.com`;
const password = `E2e-${randomBytes(9).toString('base64url')}`;
await db.adminUser.create({ data: { email, name: 'E2E Super Admin', role: 'SUPER', passwordHash: await hashPassword(password) } });
console.log(JSON.stringify({ email, password }));
await db.$disconnect();
