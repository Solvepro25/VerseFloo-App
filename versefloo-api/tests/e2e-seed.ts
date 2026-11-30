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
await db.planPrice.updateMany({ where: { plan: { code: 'STARTER' } }, data: { published: false } });
const email = `e2e-admin-${randomBytes(4).toString('hex')}@example.com`;
const password = `E2e-${randomBytes(9).toString('base64url')}`;
await db.adminUser.create({ data: { email, name: 'E2E Super Admin', role: 'SUPER', passwordHash: await hashPassword(password) } });
console.log(JSON.stringify({ email, password }));
await db.$disconnect();
