/** Admin: Bible translations (imports, activation), Bible sources (API.Bible), song moderation, takedowns. */
import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { abuseSignals, canApprove } from '../../domain/credits.js';
import { KNOWN_RIGHTS } from '../../domain/bible/import-validation.js';
import { bibleApi } from '../../integrations/bible/index.js';
import { checkUpload, objectKey, storage } from '../../integrations/storage/index.js';
import { db } from '../../lib/db.js';
import { AppError, errors } from '../../lib/errors.js';
import { cleanLine, cleanText } from '../../lib/sanitize.js';
import { enqueue } from '../../jobs/queue.js';
import { route } from '../../http/route.js';
import { getPassage } from '../../services/bible.js';
import { adminAudit, relTime } from './common.js';

const Translation = z.object({
  code: z.string(),
  name: z.string(),
  language: z.string(),
  source: z.enum(['local', 'api', 'none']),
  rights: z.enum(['public-domain', 'recorded', 'missing']),
  imported: z.string(),
  state: z.enum(['default', 'on', 'off']),
  status: z.string(),
  verseCount: z.number().int(),
  licence: z.string().nullable(),
  attribution: z.string(),
  report: z.unknown().nullable(),
});

const rightsOut = (r: string) => (r === 'PUBLIC_DOMAIN' ? ('public-domain' as const) : r === 'LICENSED' ? ('recorded' as const) : ('missing' as const));

async function translations() {
  const settings = await db().pricingSettings.findUnique({ where: { id: 'default' } });
  const defaults = new Set(settings?.trialVersionCodes ?? ['KJV']);
  const vs = await db().bibleVersion.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] });
  return vs.map((v) => ({
    code: v.code,
    name: v.name,
    language: v.language,
    source: v.source === 'LOCAL' ? (v.verseCount > 0 ? ('local' as const) : ('none' as const)) : ('api' as const),
    rights: rightsOut(v.rightsStatus),
    imported: v.importedAt ? `${v.importedAt.toISOString().slice(0, 10)} · ${v.verseCount.toLocaleString('en-US')} verses` : v.source === 'API_BIBLE' ? 'API.Bible' : 'Not imported',
    state: v.status === 'ACTIVE' ? (defaults.has(v.code) ? ('default' as const) : ('on' as const)) : ('off' as const),
    status: v.status,
    verseCount: v.verseCount,
    licence: v.licenceType,
    attribution: v.attribution,
    report: v.importReport ?? null,
  }));
}

const BibleSource = z.object({
  code: z.string(),
  name: z.string().optional(),
  language: z.string().optional(),
  provider: z.string(),
  translationId: z.string().max(80),
  cachePolicy: z.string().max(40),
  refreshLimit: z.string().max(10),
  attribution: z.string().max(1000),
  licenceType: z.string().max(120).optional(),
  tests: z.array(z.object({ passage: z.string(), result: z.enum(['passed', 'failed']), ms: z.number() })),
  usage: z.object({ calls: z.number(), limit: z.number() }),
  checklist: z.array(z.object({ label: z.string(), ok: z.boolean() })),
});

async function sourceView(code: string) {
  const v = await db().bibleVersion.findUnique({ where: { code } });
  const cacheCount = v ? await db().biblePassageCache.count({ where: { versionId: v.id } }) : 0;
  const report = (v?.importReport ?? {}) as { tests?: Array<{ passage: string; result: 'passed' | 'failed'; ms: number }> };
  return {
    code,
    name: v?.name,
    language: v?.language,
    provider: 'API.Bible',
    translationId: v?.apiTranslationId ?? '',
    cachePolicy: v?.cachePolicy ?? 'refresh-14d',
    refreshLimit: String(v?.refreshDays ?? 14),
    attribution: v?.attribution ?? '',
    licenceType: v?.licenceType ?? undefined,
    tests: report.tests ?? [],
    usage: { calls: cacheCount, limit: 5000 },
    checklist: [
      { label: 'Translation ID set', ok: Boolean(v?.apiTranslationId) },
      { label: 'Copyright notice recorded word for word', ok: Boolean(v?.attribution?.trim()) },
      { label: 'Licence recorded (commercial use for a paid subscription confirmed)', ok: v?.rightsStatus === 'LICENSED' },
      { label: 'Reference tests passed', ok: (report.tests ?? []).length > 0 && (report.tests ?? []).every((t) => t.result === 'passed') },
      { label: 'Cache refresh at most every 30 days', ok: (v?.refreshDays ?? 14) <= 30 },
    ],
  };
}

const SongReview = z.object({
  id: z.string(),
  title: z.string(),
  author: z.string(),
  credits: z.string().nullable(),
  language: z.string(),
  submittedBy: z.string(),
  contributorEmail: z.string().nullable(),
  submittedAt: z.string(),
  reports: z.number().int(),
  takedowns: z.number().int(),
  status: z.enum(['pending', 'reported', 'approved', 'rejected', 'removed']),
  rightsDeclared: z.boolean(),
  rightsStatement: z.string().nullable(),
  permissionSource: z.string().nullable(),
  rights: z.enum(['public-domain', 'licensed', 'community']),
  revision: z.number().int(),
  lyrics: z.string(),
  checks: z.array(z.object({ label: z.string(), ok: z.boolean() })),
  canApprove: z.boolean(),
});

export function adminContentRoutes(app: FastifyInstance) {
  route(app, { method: 'GET', url: '/v1/admin/bible/translations', auth: { admin: 'content.sources' }, tags: ['admin-bible'], summary: 'Translations with source, rights, import status', response: z.array(Translation) }, async () => translations());

  route(app, { method: 'PATCH', url: '/v1/admin/bible/translations/:code', auth: { admin: 'content.sources' }, tags: ['admin-bible'], summary: 'Activate (approve) or deactivate a translation', params: z.object({ code: z.string().max(16) }), body: z.object({ on: z.boolean() }), response: z.array(Translation) }, async ({ admin, params, body, req }) => {
    const v = await db().bibleVersion.findUnique({ where: { code: params.code.toUpperCase() } });
    if (!v) throw errors.notFound('Translation');
    if (body.on) {
      if (v.rightsStatus === 'LICENCE_MISSING') throw errors.validation(`${v.code} has no recorded rights (LICENCE_MISSING) and cannot go live.`);
      if (v.source === 'LOCAL' && v.verseCount === 0) throw errors.validation(`${v.code} has not been imported yet.`);
      if (v.source === 'LOCAL' && v.importReport && (v.importReport as { ok?: boolean }).ok === false) throw errors.validation(`${v.code} import report has errors. Fix and re-import first.`);
      if (v.source === 'API_BIBLE' && !v.apiTranslationId) throw errors.validation('Set the API.Bible translation ID first.');
    }
    await db().bibleVersion.update({ where: { id: v.id }, data: body.on ? { status: 'ACTIVE', approvedById: admin.id, approvedAt: new Date() } : { status: 'DISABLED' } });
    await adminAudit(admin, req, body.on ? 'bible.translation_activated' : 'bible.translation_deactivated', 'BibleVersion', v.id, { status: v.status }, { status: body.on ? 'ACTIVE' : 'DISABLED' });
    return translations();
  });

  // multipart upload: file = JSON export from github.com/jadenzaleski/bible-translations (bt CLI)
  route(app, { method: 'POST', url: '/v1/admin/bible/translations/:code/import', auth: { admin: 'content.sources' }, tags: ['admin-bible'], summary: 'Upload a translation export (JSON); validated and imported by a background job', params: z.object({ code: z.string().max(16) }), status: 202 }, async ({ admin, params, req }) => {
    const code = params.code.toUpperCase();
    if (!KNOWN_RIGHTS[code]) throw errors.validation(`${code} has no verified rights record. Only rights-verified translations can be imported (see docs/BIBLE_TRANSLATION_SOURCES.md).`);
    const file = await req.file({ limits: { fileSize: 50 * 1024 * 1024, files: 1 } });
    if (!file) throw errors.validation('Attach the translation file.');
    const buf = await file.toBuffer();
    const type = file.mimetype === 'application/json' || file.filename.endsWith('.json') ? 'application/json' : file.mimetype;
    checkUpload('bible-imports', type, buf.length);
    const key = objectKey('bible-imports', code, 'json');
    await storage().put(key, buf, type);
    await db().bibleVersion.upsert({
      where: { code },
      create: { code, name: KNOWN_RIGHTS[code]!.name, language: 'English', source: 'LOCAL', status: 'IMPORTING', rightsStatus: KNOWN_RIGHTS[code]!.rights, licenceType: KNOWN_RIGHTS[code]!.licenceType, licenceDetails: KNOWN_RIGHTS[code]!.notes, attribution: KNOWN_RIGHTS[code]!.attribution },
      update: { status: 'IMPORTING' },
    });
    await enqueue('bible-import', { code, storageKey: key, adminId: admin.id }, { jobId: `bible-import-${code}-${Date.now()}` });
    await adminAudit(admin, req, 'bible.import_started', 'BibleVersion', code, undefined, { storageKey: key, bytes: buf.length });
    return undefined;
  });

  route(app, { method: 'GET', url: '/v1/admin/bible/sources/:code', auth: { admin: 'content.sources' }, tags: ['admin-bible'], summary: 'API.Bible configuration for a translation', params: z.object({ code: z.string().max(16) }), response: BibleSource }, async ({ params }) => sourceView(params.code.toUpperCase()));

  route(
    app,
    { method: 'PUT', url: '/v1/admin/bible/sources/:code', auth: { admin: 'content.sources' }, tags: ['admin-bible'], summary: 'Save translation ID, cache policy, attribution, licence', params: z.object({ code: z.string().max(16) }), body: BibleSource.partial({ tests: true, usage: true, checklist: true, provider: true }), response: BibleSource },
    async ({ admin, params, body, req }) => {
      const code = params.code.toUpperCase();
      const refresh = Number(body.refreshLimit);
      if (!Number.isInteger(refresh) || refresh < 1 || refresh > 30) throw errors.validation('Cached content must refresh at least every 30 days (1–30).', { refreshLimit: '1–30 days' });
      const before = await sourceView(code);
      await db().bibleVersion.upsert({
        where: { code },
        create: {
          code,
          name: body.name ? cleanLine(body.name) : code,
          language: body.language ? cleanLine(body.language) : 'English',
          source: 'API_BIBLE',
          apiTranslationId: body.translationId.trim(),
          cachePolicy: body.cachePolicy,
          refreshDays: refresh,
          attribution: cleanText(body.attribution),
          licenceType: body.licenceType ?? null,
          rightsStatus: body.licenceType ? 'LICENSED' : 'LICENCE_MISSING',
          status: 'DRAFT',
        },
        update: {
          ...(body.name ? { name: cleanLine(body.name) } : {}),
          apiTranslationId: body.translationId.trim(),
          cachePolicy: body.cachePolicy,
          refreshDays: refresh,
          attribution: cleanText(body.attribution),
          ...(body.licenceType !== undefined ? { licenceType: body.licenceType, rightsStatus: body.licenceType ? 'LICENSED' : 'LICENCE_MISSING' } : {}),
        },
      });
      const after = await sourceView(code);
      await adminAudit(admin, req, 'bible.source_updated', 'BibleVersion', code, before, after);
      return after;
    },
  );

  route(app, { method: 'POST', url: '/v1/admin/bible/sources/:code/test', auth: { admin: 'content.sources' }, tags: ['admin-bible'], summary: 'Run reference tests against the source', params: z.object({ code: z.string().max(16) }), response: BibleSource }, async ({ admin, params, req }) => {
    const code = params.code.toUpperCase();
    const v = await db().bibleVersion.findUnique({ where: { code } });
    if (!v) throw errors.notFound('Translation');
    const tests: Array<{ passage: string; result: 'passed' | 'failed'; ms: number }> = [];
    for (const passage of ['John 3:16', 'Psalm 23:1', 'Genesis 1:1', '1 Corinthians 13:4-7']) {
      const t = performance.now();
      try {
        if (v.source === 'API_BIBLE') {
          const api = await bibleApi();
          await api.passage(v.apiTranslationId ?? '', passage === 'John 3:16' ? 'JHN.3.16' : passage === 'Psalm 23:1' ? 'PSA.23.1' : passage === 'Genesis 1:1' ? 'GEN.1.1' : '1CO.13.4-1CO.13.7');
        } else if (v.status === 'ACTIVE') {
          await getPassage(code, passage);
        } else {
          // local text can be tested before activation: the verse must exist in the import
          const [book, ch, vs] = passage === 'John 3:16' ? ['JHN', 3, 16] : passage === 'Psalm 23:1' ? ['PSA', 23, 1] : passage === 'Genesis 1:1' ? ['GEN', 1, 1] : ['1CO', 13, 4];
          const found = await db().bibleVerse.findFirst({ where: { versionId: v.id, chapter: ch as number, verse: vs as number, book: { code: book as string } } });
          if (!found) throw new Error('missing');
        }
        tests.push({ passage, result: 'passed', ms: Math.round(performance.now() - t) });
      } catch {
        tests.push({ passage, result: 'failed', ms: Math.round(performance.now() - t) });
      }
    }
    await db().bibleVersion.update({ where: { id: v.id }, data: { importReport: { ...((v.importReport as object | null) ?? {}), tests } as Prisma.InputJsonValue } });
    await adminAudit(admin, req, 'bible.source_tested', 'BibleVersion', v.id, undefined, { tests });
    return sourceView(code);
  });

  /* ───────────── songs ───────────── */

  route(app, { method: 'GET', url: '/v1/admin/songs/reviews', auth: { admin: 'songs.moderate' }, tags: ['admin-songs'], summary: 'Moderation queue with credits and rights declaration', query: z.object({ tab: z.enum(['pending', 'reported', 'all', 'takedowns']).default('pending'), q: z.string().max(100).optional() }), response: z.array(SongReview) }, async ({ query }) => {
    const where: Prisma.SongWhereInput =
      query.tab === 'pending'
        ? { status: 'PENDING' }
        : query.tab === 'reported'
          ? { reports: { some: { status: 'OPEN' } } }
          : query.tab === 'takedowns'
            ? { takedowns: { some: { status: 'OPEN' } } }
            : {};
    if (query.q) where.OR = [{ title: { contains: query.q, mode: 'insensitive' } }, { author: { contains: query.q, mode: 'insensitive' } }, { credits: { contains: query.q, mode: 'insensitive' } }];
    const songs = await db().song.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      take: 200,
      include: { contributor: true, stanzas: { orderBy: { ordinal: 'asc' } }, _count: { select: { reports: { where: { status: 'OPEN' } }, takedowns: { where: { status: 'OPEN' } } } } },
    });
    return songs.map((s) => {
      const lyrics = s.stanzas.map((x) => x.text).join('\n\n');
      const approval = canApprove({ rightsAttested: s.rightsAttested, title: s.title, stanzaCount: s.stanzas.length, openTakedowns: s._count.takedowns });
      const signals = abuseSignals(`${s.title}\n${s.credits ?? ''}\n${lyrics}`);
      return {
        id: s.id,
        title: s.title,
        author: s.author,
        credits: s.credits,
        language: s.language,
        submittedBy: s.contributor?.churchName ?? 'Deleted account',
        contributorEmail: s.contributor?.email ?? null,
        submittedAt: s.createdAt.toISOString(),
        reports: s._count.reports,
        takedowns: s._count.takedowns,
        status: s.status === 'PENDING' ? ('pending' as const) : s._count.reports && s.status === 'APPROVED' ? ('reported' as const) : (s.status.toLowerCase() as 'approved' | 'rejected' | 'removed'),
        rightsDeclared: s.rightsAttested,
        rightsStatement: s.rightsStatement,
        permissionSource: s.permissionSource,
        rights: s.rights === 'PUBLIC_DOMAIN' ? ('public-domain' as const) : s.rights === 'LICENSED' ? ('licensed' as const) : ('community' as const),
        revision: s.revision,
        lyrics,
        checks: [
          { label: 'Rights declaration made by the contributor', ok: s.rightsAttested },
          { label: 'Credits given (attribution only, not permission)', ok: Boolean(s.credits) },
          { label: 'No open takedown request', ok: s._count.takedowns === 0 },
          ...signals.map((label) => ({ label, ok: false })),
        ],
        canApprove: approval.ok,
      };
    });
  });

  route(
    app,
    {
      method: 'POST',
      url: '/v1/admin/songs/reviews/:id',
      auth: { admin: 'songs.moderate' },
      tags: ['admin-songs'],
      summary: 'Approve, reject or remove (approval needs the rights declaration, whatever the credits say)',
      params: z.object({ id: z.string() }),
      body: z.object({ decision: z.enum(['approve', 'reject', 'remove']), reason: z.string().max(500).optional(), rights: z.enum(['public-domain', 'licensed', 'community']).optional(), displayCredits: z.boolean().optional() }),
    },
    async ({ admin, params, body, req }) => {
      const s = await db().song.findUnique({ where: { id: params.id }, include: { stanzas: true, _count: { select: { takedowns: { where: { status: 'OPEN' } } } } } });
      if (!s) throw errors.notFound('Song');
      if (body.decision === 'approve') {
        const check = canApprove({ rightsAttested: s.rightsAttested, title: s.title, stanzaCount: s.stanzas.length, openTakedowns: s._count.takedowns });
        if (!check.ok) throw new AppError('validation', check.problems[0]!, { problems: check.problems });
      }
      if ((body.decision === 'reject' || body.decision === 'remove') && !body.reason?.trim()) throw errors.validation('Give a reason for the contributor.', { reason: 'Required' });
      const evidence = { title: s.title, author: s.author, credits: s.credits, language: s.language, rightsAttested: s.rightsAttested, rightsStatement: s.rightsStatement, permissionSource: s.permissionSource, revision: s.revision };
      const rightsMap = { 'public-domain': 'PUBLIC_DOMAIN', licensed: 'LICENSED', community: 'COMMUNITY' } as const;
      await db().$transaction(async (tx) => {
        await tx.song.update({
          where: { id: s.id },
          data: {
            status: body.decision === 'approve' ? 'APPROVED' : body.decision === 'reject' ? 'REJECTED' : 'REMOVED',
            rejectionReason: body.decision === 'approve' ? null : (body.reason ?? null),
            moderatedById: admin.id,
            moderatedAt: new Date(),
            ...(body.rights ? { rights: rightsMap[body.rights] } : {}),
            ...(body.displayCredits !== undefined ? { displayCredits: body.displayCredits } : {}),
          },
        });
        await tx.songModeration.create({ data: { songId: s.id, adminId: admin.id, decision: body.decision, reason: body.reason ?? null, evidence } });
        if (body.decision !== 'approve') await tx.songReport.updateMany({ where: { songId: s.id, status: 'OPEN' }, data: { status: 'RESOLVED' } });
        await adminAudit(admin, req, `song.${body.decision}`, 'Song', s.id, { status: s.status }, { ...evidence, decision: body.decision, reason: body.reason ?? null }, tx);
      });
    },
  );

  const Takedown = z.object({
    id: z.string(),
    song: z.string(),
    author: z.string(),
    credits: z.string().nullable(),
    language: z.string(),
    contributor: z.string().nullable(),
    usageCount: z.number().int(),
    requester: z.string(),
    requesterEmail: z.string(),
    status: z.enum(['open', 'removed', 'rejected']),
    received: z.string(),
    summary: z.string(),
    request: z.string(),
    checks: z.array(z.object({ label: z.string(), ok: z.boolean() })),
  });

  route(app, { method: 'GET', url: '/v1/admin/songs/takedowns', auth: { admin: 'songs.moderate' }, tags: ['admin-songs'], summary: 'Takedown requests', response: z.array(Takedown) }, async () => {
    const rows = await db().takedownRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { song: { include: { contributor: true } } } });
    return rows.map((t) => ({
      id: t.id,
      song: t.title,
      author: t.author,
      credits: t.credits,
      language: t.language,
      contributor: t.song?.contributor?.churchName ?? t.contributor,
      usageCount: t.song?.usageCount ?? t.usageCount,
      requester: t.requesterName,
      requesterEmail: t.requesterEmail,
      status: t.status.toLowerCase() as 'open' | 'removed' | 'rejected',
      received: relTime(t.createdAt),
      summary: t.summary,
      request: t.request,
      checks: [
        { label: 'Requester identified', ok: Boolean(t.requesterEmail) },
        { label: 'Song still in the library', ok: Boolean(t.song && t.song.status === 'APPROVED') },
      ],
    }));
  });

  route(app, { method: 'POST', url: '/v1/admin/songs/takedowns/:id', auth: { admin: 'songs.moderate' }, tags: ['admin-songs'], summary: 'Remove the song or reject the request', params: z.object({ id: z.string() }), body: z.object({ decision: z.enum(['remove', 'reject']), notes: z.string().max(1000).default('') }) }, async ({ admin, params, body, req }) => {
    const t = await db().takedownRequest.findUnique({ where: { id: params.id } });
    if (!t) throw errors.notFound('Takedown request');
    if (t.status !== 'OPEN') throw errors.conflict('This request was already decided.');
    if (body.decision === 'reject' && !body.notes.trim()) throw errors.validation('Explain why the request is rejected.', { notes: 'Required' });
    await db().$transaction(async (tx) => {
      await tx.takedownRequest.update({ where: { id: t.id }, data: { status: body.decision === 'remove' ? 'REMOVED' : 'REJECTED', notes: body.notes, rejectionReason: body.decision === 'reject' ? body.notes : null, decidedById: admin.id, decidedAt: new Date() } });
      if (body.decision === 'remove' && t.songId) {
        await tx.song.update({ where: { id: t.songId }, data: { status: 'REMOVED', rejectionReason: 'Removed after a takedown request.', moderatedById: admin.id, moderatedAt: new Date() } });
        await tx.songModeration.create({ data: { songId: t.songId, adminId: admin.id, decision: 'remove', reason: `takedown ${t.id}`, evidence: { title: t.title, author: t.author, credits: t.credits, request: t.summary } } });
      }
      await adminAudit(admin, req, `takedown.${body.decision}`, 'TakedownRequest', t.id, { status: t.status }, { decision: body.decision, notes: body.notes }, tx);
    });
  });
}
