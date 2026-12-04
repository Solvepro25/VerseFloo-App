/**
 * Bible text. Text only ever comes from a verified source: an imported, rights-verified local
 * translation, or API.Bible for licensed translations (cached, refreshed every `refreshDays`, at most
 * 30 days). Plan-based access per translation. Never AI-generated.
 */
import type { BibleVersion } from '@prisma/client';
import { BOOK_BY_CODE } from '../domain/bible/books.js';
import { formatRef, parseOne, passageId, type ScriptureRef } from '../domain/bible/reference-parser.js';
import { bibleApi, MockBibleApi } from '../integrations/bible/index.js';
import { db } from '../lib/db.js';
import { AppError, errors } from '../lib/errors.js';
import { pricingSettings } from './pricing.js';
import { recordSystemError } from './system.js';

export type PassageResult = { reference: string; version: string; versionName: string; text: string; copyright: string; verified: boolean; fumsToken: string | null };

/** Versions a church may use right now (plan coverage, or the trial list). */
export async function allowedVersionIds(userId: string): Promise<Set<string>> {
  const sub = await db().subscription.findUniqueOrThrow({ where: { userId } });
  const live = (v: BibleVersion) => v.status === 'ACTIVE' && v.rightsStatus !== 'LICENCE_MISSING';
  if (sub.state === 'TRIAL' || !sub.planId) {
    const settings = await pricingSettings();
    const vs = await db().bibleVersion.findMany({ where: { code: { in: settings.trialVersionCodes } } });
    return new Set(vs.filter(live).map((v) => v.id));
  }
  const rows = await db().planBibleVersion.findMany({ where: { planId: sub.planId }, include: { bibleVersion: true } });
  return new Set(rows.filter((r) => live(r.bibleVersion)).map((r) => r.bibleVersionId));
}

async function localText(version: BibleVersion, ref: ScriptureRef): Promise<string | null> {
  const book = await db().bibleBook.findUnique({ where: { versionId_code: { versionId: version.id, code: ref.book } } });
  if (!book) return null;
  const endCh = ref.chapterEnd ?? ref.chapter;
  const verses = await db().bibleVerse.findMany({
    where: { versionId: version.id, bookId: book.id, chapter: { gte: ref.chapter, lte: endCh } },
    orderBy: [{ chapter: 'asc' }, { verse: 'asc' }],
  });
  const selected = verses.filter((v) => {
    if (ref.verseStart === null) return true;
    const afterStart = v.chapter > ref.chapter || v.verse >= ref.verseStart;
    const endV = ref.verseEnd ?? (ref.chapterEnd ? Number.MAX_SAFE_INTEGER : ref.verseStart);
    const beforeEnd = v.chapter < endCh || v.verse <= endV;
    return afterStart && beforeEnd;
  });
  if (!selected.length) return null;
  // exact text preserved; verses joined with a space
  return selected.map((v) => v.text).join(' ');
}

/** The version if it is live and licensed and, when a church is given, included in its plan. Otherwise throws. */
export async function usableVersion(code: string, userId?: string): Promise<BibleVersion> {
  const version = await db().bibleVersion.findUnique({ where: { code: code.toUpperCase() } });
  if (!version || version.status !== 'ACTIVE' || version.rightsStatus === 'LICENCE_MISSING') throw errors.notFound('Bible version');
  if (userId && !(await allowedVersionIds(userId)).has(version.id)) throw new AppError('payment_required', `${version.name} is not included in your plan.`);
  return version;
}

export async function getPassage(code: string, reference: string, opts: { userId?: string } = {}): Promise<PassageResult> {
  const version = await usableVersion(code, opts.userId);
  const ref = parseOne(reference);
  if (!ref) throw errors.validation('That is not a reference we recognise, e.g. "John 3:16".', { ref: 'Unrecognised reference' });
  const label = formatRef(ref);
  if (version.source === 'LOCAL') {
    const text = await localText(version, ref);
    if (!text) throw errors.notFound('Passage');
    return { reference: label, version: version.code, versionName: version.name, text, copyright: version.attribution, verified: true, fumsToken: null };
  }
  // API.Bible with cache
  if (!version.apiTranslationId) throw new AppError('not_configured', `${version.name} has no API.Bible translation ID configured.`);
  const pid = passageId(ref);
  const cached = await db().biblePassageCache.findUnique({ where: { versionId_passageId: { versionId: version.id, passageId: pid } } });
  if (cached && cached.expiresAt > new Date()) {
    return { reference: label, version: version.code, versionName: version.name, text: cached.content, copyright: cached.copyright || version.attribution, verified: true, fumsToken: cached.fumsToken };
  }
  try {
    const api = await bibleApi();
    const p = ref.verseStart === null ? await api.chapter(version.apiTranslationId, pid) : await api.passage(version.apiTranslationId, pid);
    const isMock = api instanceof MockBibleApi;
    if (!isMock) {
      const days = Math.min(30, Math.max(1, version.refreshDays));
      await db().biblePassageCache.upsert({
        where: { versionId_passageId: { versionId: version.id, passageId: pid } },
        create: { versionId: version.id, passageId: pid, reference: p.reference, content: p.content, copyright: p.copyright, fumsToken: p.fumsToken, expiresAt: new Date(Date.now() + days * 86_400_000) },
        update: { reference: p.reference, content: p.content, copyright: p.copyright, fumsToken: p.fumsToken, fetchedAt: new Date(), expiresAt: new Date(Date.now() + days * 86_400_000) },
      });
    }
    return { reference: label, version: version.code, versionName: version.name, text: p.content, copyright: p.copyright || version.attribution, verified: !isMock, fumsToken: p.fumsToken };
  } catch (e) {
    await recordSystemError('bible-api', 'passage', e instanceof Error ? e.message : 'failed');
    if (cached) {
      // stale cache is still verified text; better than nothing while the source is down (max 30 days old)
      return { reference: label, version: version.code, versionName: version.name, text: cached.content, copyright: cached.copyright || version.attribution, verified: true, fumsToken: cached.fumsToken };
    }
    throw new AppError('provider_unavailable', 'The Bible source is unavailable right now.');
  }
}

/** Full-text quote search across a local translation (detection layer 2). */
export async function searchQuote(versionId: string, words: string[], limit = 5): Promise<Array<{ book: string; chapter: number; verse: number; text: string; rank: number }>> {
  const terms = words.map((w) => w.toLowerCase().replace(/[^a-z']/g, '')).filter((w) => w.length > 2).slice(0, 12);
  if (terms.length < 3) return [];
  const query = terms.join(' & ');
  return db().$queryRaw<Array<{ book: string; chapter: number; verse: number; text: string; rank: number }>>`
    SELECT b.code AS book, v.chapter, v.verse, v.text, ts_rank(to_tsvector('simple', v.text), to_tsquery('simple', ${query}))::float AS rank
    FROM "BibleVerse" v JOIN "BibleBook" b ON b.id = v."bookId"
    WHERE v."versionId" = ${versionId} AND to_tsvector('simple', v.text) @@ to_tsquery('simple', ${query})
    ORDER BY rank DESC LIMIT ${limit}`;
}

export function bookName(code: string): string {
  return BOOK_BY_CODE.get(code)?.name ?? code;
}
