/** Admin: support inbox, landing SEO, legal pages, AI providers, languages, health, audit log, team, jobs. */
import type { FastifyInstance } from 'fastify';
import type { LegalType, Prisma } from '@prisma/client';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { validateThresholds } from '../../domain/decision.js';
import { wouldRemoveLastSuper } from '../../domain/permissions.js';
import { emailHealth } from '../../integrations/email/index.js';
import { emails } from '../../integrations/email/templates.js';
import { bibleApiHealth } from '../../integrations/bible/index.js';
import { payments } from '../../integrations/payments/index.js';
import { replaceKey, resolveProvider, saveProvider, thresholds, invalidateProviderCache } from '../../integrations/provider-config.js';
import { reasoningProvider } from '../../integrations/reasoning/index.js';
import { testSpeech } from '../../integrations/speech/index.js';
import { checkUpload, objectKey, storage } from '../../integrations/storage/index.js';
import { verifyChain } from '../../lib/audit.js';
import { toCsv } from '../../lib/csv.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { db } from '../../lib/db.js';
import { AppError, errors } from '../../lib/errors.js';
import { redis } from '../../lib/redis.js';
import { cleanLine, cleanText } from '../../lib/sanitize.js';
import { enqueue, queueCounts } from '../../jobs/queue.js';
import { route } from '../../http/route.js';
import { Email } from '../../http/schemas.js';
import { sendEmail } from '../../services/notify.js';
import { DEFAULT_SEO } from '../public.js';
import { sessions } from '../../live/session.js';
import { adminAudit, ListQuery, relTime } from './common.js';
import { Staff, staffView } from './auth.js';

const SupportMessage = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  message: z.string(),
  status: z.enum(['new', 'handled']),
  source: z.string(),
  received: z.string(),
  receivedAt: z.string(),
  replies: z.array(z.object({ at: z.string(), admin: z.string(), body: z.string() })),
});

const LegalSlug = z.enum(['privacy', 'terms', 'refund']);
const TITLES: Record<string, string> = { privacy: 'Privacy policy', terms: 'Terms of service', refund: 'Refund policy' };

async function legalView(slug: z.infer<typeof LegalSlug>) {
  const type = slug.toUpperCase() as LegalType;
  const doc = await db().legalDocument.upsert({ where: { type }, create: { type, title: TITLES[slug]! }, update: {}, include: { versions: { orderBy: { version: 'desc' } } } });
  const draft = doc.versions.find((v) => v.state === 'DRAFT');
  const published = doc.versions.find((v) => v.state === 'PUBLISHED');
  const cur = draft ?? published;
  return {
    slug,
    title: doc.title,
    draftVersion: draft?.version ?? (published ? published.version + 1 : 1),
    body: cur?.body ?? '',
    changes: cur?.changes ?? [],
    versions: doc.versions.map((v) => ({ label: `Version ${v.version}`, date: (v.publishedAt ?? v.updatedAt).toISOString().slice(0, 10), state: v.state === 'PUBLISHED' ? ('published' as const) : v.state === 'DRAFT' ? ('draft' as const) : ('old' as const) })),
    emailUsers: draft?.emailUsers ?? false,
    askToAccept: draft?.askToAccept ?? slug === 'terms',
    effectiveDate: (draft?.effectiveDate ?? new Date()).toISOString().slice(0, 10),
  };
}

const LegalDraftView = z.object({
  slug: LegalSlug,
  title: z.string(),
  draftVersion: z.number().int(),
  body: z.string(),
  changes: z.array(z.string()),
  versions: z.array(z.object({ label: z.string(), date: z.string(), state: z.enum(['published', 'draft', 'old']) })),
  emailUsers: z.boolean(),
  askToAccept: z.boolean(),
  effectiveDate: z.string(),
});

const ProviderSlot = z.object({ enabled: z.boolean(), health: z.enum(['healthy', 'degraded', 'down', 'unknown']), primary: z.string(), fallback: z.string(), modelId: z.string(), fallbackModelId: z.string().optional(), keyLast4: z.string().nullable(), keySource: z.string() });
const ProviderSettings = z.object({
  speech: ProviderSlot,
  reasoning: ProviderSlot,
  thresholds: z.object({ autoShow: z.number().min(0).max(1), suggest: z.number().min(0).max(1), songLock: z.number().min(0).max(1), failoverLatencyMs: z.number().int().min(500).max(30_000).optional(), reasoningBudgetPerHour: z.number().int().min(0).max(10_000).optional() }),
  usage: z.array(z.object({ service: z.string(), calls: z.string(), errors: z.string() })),
  options: z.object({ speech: z.array(z.string()), reasoning: z.array(z.string()) }),
});

const healthState = (h: string) => (['healthy', 'degraded', 'down'].includes(h) ? (h as 'healthy' | 'degraded' | 'down') : ('unknown' as const));

async function providersView() {
  const [sp, sf, rs, t] = await Promise.all([resolveProvider('SPEECH_PRIMARY'), resolveProvider('SPEECH_FALLBACK'), resolveProvider('REASONING'), thresholds()]);
  const rows = await db().providerConfig.findMany();
  const h = (slot: string) => rows.find((r) => r.slot === slot)?.health ?? 'unknown';
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [sessionsCount, failovers, errorsCount] = await Promise.all([
    db().serviceSession.count({ where: { startedAt: { gte: since } } }),
    db().serviceEvent.count({ where: { kind: 'FAILOVER', at: { gte: since } } }),
    db().systemError.count({ where: { source: { in: ['speech', 'reasoning', 'pipeline'] }, lastSeen: { gte: since } } }),
  ]);
  return {
    speech: { enabled: sp.enabled, health: healthState(h('SPEECH_PRIMARY')), primary: sp.provider, fallback: sf.provider, modelId: sp.modelId, fallbackModelId: sf.modelId, keyLast4: sp.keyLast4, keySource: sp.keySource },
    reasoning: { enabled: rs.enabled, health: healthState(h('REASONING')), primary: rs.provider, fallback: 'NONE', modelId: rs.modelId, keyLast4: rs.keyLast4, keySource: rs.keySource },
    thresholds: { autoShow: t.autoShow, suggest: t.suggest, songLock: t.songLock, failoverLatencyMs: t.failoverLatencyMs, reasoningBudgetPerHour: t.reasoningBudgetPerHour },
    usage: [
      { service: 'Live sessions (30 days)', calls: String(sessionsCount), errors: String(errorsCount) },
      { service: 'Speech failovers (30 days)', calls: String(failovers), errors: '0' },
    ],
    options: { speech: ['GEMINI', 'DEEPGRAM', 'NONE', ...(env().NODE_ENV === 'production' ? [] : ['MOCK'])], reasoning: ['ANTHROPIC', ...(env().NODE_ENV === 'production' ? [] : ['MOCK'])] },
  };
}

export function adminPlatformRoutes(app: FastifyInstance) {
  /* ───────────── support inbox ───────────── */
  const supportList = async (status?: string, q?: string) => {
    const rows = await db().supportMessage.findMany({
      where: { ...(status === 'new' ? { status: 'NEW' } : status === 'handled' ? { status: 'HANDLED' } : {}), ...(q ? { OR: [{ email: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }, { message: { contains: q, mode: 'insensitive' } }] } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return rows.map((m) => ({ id: m.id, name: m.name, email: m.email, message: m.message, status: m.status === 'NEW' ? ('new' as const) : ('handled' as const), source: m.source, received: relTime(m.createdAt), receivedAt: m.createdAt.toISOString(), replies: (m.replies as Array<{ at: string; admin: string; body: string }>) ?? [] }));
  };

  route(app, { method: 'GET', url: '/v1/admin/support/messages', auth: { admin: 'support.view' }, tags: ['admin-support'], summary: 'Support inbox', query: ListQuery, response: z.array(SupportMessage) }, async ({ query }) => supportList(query.status, query.q));

  route(app, { method: 'PATCH', url: '/v1/admin/support/messages/:id', auth: { admin: 'support.view' }, tags: ['admin-support'], summary: 'Mark handled / new', params: z.object({ id: z.string() }), body: z.object({ status: z.enum(['handled', 'new']) }) }, async ({ admin, params, body, req }) => {
    await db().supportMessage.update({ where: { id: params.id }, data: { status: body.status === 'handled' ? 'HANDLED' : 'NEW', handledById: admin.id, handledAt: new Date() } });
    await adminAudit(admin, req, `support.marked_${body.status}`, 'SupportMessage', params.id);
  });

  route(app, { method: 'POST', url: '/v1/admin/support/messages/:id/reply', auth: { admin: 'support.reply' }, tags: ['admin-support'], summary: 'Reply by email (Resend) and mark handled', params: z.object({ id: z.string() }), body: z.object({ body: z.string().max(5000).transform(cleanText).pipe(z.string().min(2, 'Write a reply')) }), response: SupportMessage }, async ({ admin, params, body, req }) => {
    const m = await db().supportMessage.findUnique({ where: { id: params.id } });
    if (!m) throw errors.notFound('Message');
    const sent = await sendEmail(m.email, emails.supportReply(body.body), 'support-reply');
    if (!sent) throw new AppError('provider_unavailable', 'The reply could not be sent. Nothing was recorded.');
    const replies = [...((m.replies as Array<{ at: string; admin: string; body: string }>) ?? []), { at: new Date().toISOString(), admin: admin.email, body: body.body }];
    await db().supportMessage.update({ where: { id: m.id }, data: { replies, status: 'HANDLED', handledById: admin.id, handledAt: new Date() } });
    await adminAudit(admin, req, 'support.replied', 'SupportMessage', m.id);
    return (await supportList()).find((x) => x.id === m.id)!;
  });

  route(app, { method: 'GET', url: '/v1/admin/support/export', auth: { admin: 'support.view' }, tags: ['admin-support'], summary: 'Support inbox CSV', query: ListQuery }, async ({ query, reply, admin, req }) => {
    const rows = await supportList(query.status, query.q);
    await adminAudit(admin, req, 'support.exported', 'SupportMessage', null, undefined, { count: rows.length });
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="versefloo-support.csv"');
    return reply.send(toCsv(['received', 'name', 'email', 'source', 'status', 'message'], rows.map((r) => [r.receivedAt, r.name, r.email, r.source, r.status, r.message])));
  });

  /* ───────────── landing SEO ───────────── */
  const Seo = z.object({
    title: z.string().transform(cleanLine).pipe(z.string().min(1).max(60, 'Keep the title under 60 characters')),
    description: z.string().transform(cleanLine).pipe(z.string().min(1).max(160, 'Keep the description under 160 characters')),
    canonical: z.string().url('Enter a full URL'),
    verificationTag: z.string().max(200).transform(cleanLine),
    analyticsId: z.string().max(40).regex(/^$|^[A-Z0-9-]+$/i, 'Analytics IDs contain only letters, numbers and dashes'),
    indexable: z.boolean(),
  });
  const seoView = async () => {
    const s = await db().landingSeo.findUnique({ where: { id: 'default' } });
    return { title: s?.title ?? DEFAULT_SEO.title, description: s?.description ?? DEFAULT_SEO.description, canonical: s?.canonical ?? DEFAULT_SEO.canonical, verificationTag: s?.verificationTag ?? '', analyticsId: s?.analyticsId ?? '', indexable: s?.indexable ?? true };
  };
  route(app, { method: 'GET', url: '/v1/admin/seo', auth: { admin: 'seo.manage' }, tags: ['admin-site'], summary: 'Landing SEO', response: Seo }, async () => seoView());
  route(app, { method: 'PUT', url: '/v1/admin/seo', auth: { admin: 'seo.manage' }, tags: ['admin-site'], summary: 'Save landing SEO', body: Seo, response: Seo }, async ({ admin, body, req }) => {
    const before = await seoView();
    await db().landingSeo.upsert({ where: { id: 'default' }, create: { id: 'default', ...body, updatedById: admin.id }, update: { ...body, updatedById: admin.id } });
    await adminAudit(admin, req, 'seo.updated', 'LandingSeo', 'default', before, body);
    return seoView();
  });
  route(app, { method: 'PUT', url: '/v1/admin/seo/image', auth: { admin: 'seo.manage' }, tags: ['admin-site'], summary: 'Replace the share image (1200×630 PNG/JPEG/WebP)' }, async ({ admin, req }) => {
    const file = await req.file({ limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
    if (!file) throw errors.validation('Attach an image.');
    const buf = await file.toBuffer();
    checkUpload('og', file.mimetype, buf.length);
    const key = objectKey('og', 'landing', file.mimetype.split('/')[1] ?? 'png');
    await storage().put(key, buf, file.mimetype);
    await db().landingSeo.upsert({ where: { id: 'default' }, create: { id: 'default', ...DEFAULT_SEO, ogImageKey: key, updatedById: admin.id }, update: { ogImageKey: key, updatedById: admin.id } });
    await adminAudit(admin, req, 'seo.image_replaced', 'LandingSeo', 'default', undefined, { key, bytes: buf.length });
  });

  /* ───────────── legal pages ───────────── */
  route(app, { method: 'GET', url: '/v1/admin/legal/:slug', auth: { admin: 'legal.manage' }, tags: ['admin-site'], summary: 'Legal page draft and versions', params: z.object({ slug: LegalSlug }), response: LegalDraftView }, async ({ params }) => legalView(params.slug));

  route(
    app,
    {
      method: 'PUT',
      url: '/v1/admin/legal/:slug/draft',
      auth: { admin: 'legal.manage' },
      tags: ['admin-site'],
      summary: 'Save the draft (Markdown)',
      params: z.object({ slug: LegalSlug }),
      body: z.object({ body: z.string().max(100_000).transform(cleanText).pipe(z.string().min(20, 'The page is too short')), emailUsers: z.boolean(), askToAccept: z.boolean(), effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), changes: z.array(z.string().max(200)).max(20).optional() }),
      response: LegalDraftView,
    },
    async ({ admin, params, body, req }) => {
      const type = params.slug.toUpperCase() as LegalType;
      const doc = await db().legalDocument.upsert({ where: { type }, create: { type, title: TITLES[params.slug]! }, update: {}, include: { versions: true } });
      const draft = doc.versions.find((v) => v.state === 'DRAFT');
      const next = Math.max(0, ...doc.versions.map((v) => v.version)) + 1;
      const data = { body: body.body, emailUsers: body.emailUsers, askToAccept: params.slug === 'terms' ? body.askToAccept : false, effectiveDate: new Date(`${body.effectiveDate}T00:00:00Z`), changes: body.changes ?? [] };
      if (draft) await db().legalVersion.update({ where: { id: draft.id }, data });
      else await db().legalVersion.create({ data: { documentId: doc.id, version: next, state: 'DRAFT', ...data } });
      await adminAudit(admin, req, 'legal.draft_saved', 'LegalDocument', doc.id, undefined, { slug: params.slug, effectiveDate: body.effectiveDate });
      return legalView(params.slug);
    },
  );

  route(app, { method: 'GET', url: '/v1/admin/legal/:slug/preview', auth: { admin: 'legal.manage' }, tags: ['admin-site'], summary: 'Draft text for preview', params: z.object({ slug: LegalSlug }), response: z.object({ body: z.string(), version: z.number().int() }) }, async ({ params }) => {
    const v = await legalView(params.slug);
    return { body: v.body, version: v.draftVersion };
  });

  route(app, { method: 'POST', url: '/v1/admin/legal/:slug/publish', auth: { admin: 'legal.manage' }, tags: ['admin-site'], summary: 'Publish the draft (Terms with "ask to accept" triggers the Terms-update gate)', params: z.object({ slug: LegalSlug }), response: LegalDraftView }, async ({ admin, params, req }) => {
    const type = params.slug.toUpperCase() as LegalType;
    const doc = await db().legalDocument.findUnique({ where: { type }, include: { versions: true } });
    const draft = doc?.versions.find((v) => v.state === 'DRAFT');
    if (!doc || !draft) throw errors.conflict('There is no draft to publish.');
    await db().$transaction([
      db().legalVersion.updateMany({ where: { documentId: doc.id, state: 'PUBLISHED' }, data: { state: 'SUPERSEDED' } }),
      db().legalVersion.update({ where: { id: draft.id }, data: { state: 'PUBLISHED', publishedAt: new Date(), publishedById: admin.id } }),
    ]);
    await adminAudit(admin, req, 'legal.published', 'LegalVersion', draft.id, undefined, { slug: params.slug, version: draft.version, askToAccept: draft.askToAccept });
    if (draft.emailUsers) {
      const users = await db().user.findMany({ where: { status: 'ACTIVE' }, select: { email: true } });
      for (const u of users) {
        await enqueue('send-email', { to: u.email, template: 'legal-updated', title: doc.title, effectiveDate: draft.effectiveDate.toISOString().slice(0, 10) });
      }
    }
    return legalView(params.slug);
  });

  /* ───────────── AI providers ───────────── */
  route(app, { method: 'GET', url: '/v1/admin/providers', auth: { admin: 'platform.providers' }, tags: ['admin-platform'], summary: 'Speech and reasoning providers, model IDs, thresholds (keys never returned)', response: ProviderSettings }, async () => providersView());

  route(app, { method: 'PUT', url: '/v1/admin/providers', auth: { admin: 'platform.providers' }, tags: ['admin-platform'], summary: 'Save providers, model IDs and thresholds', body: ProviderSettings, response: ProviderSettings }, async ({ admin, body, req }) => {
    const problems = validateThresholds({ autoShow: body.thresholds.autoShow, suggest: body.thresholds.suggest, songLock: body.thresholds.songLock });
    if (problems.length) throw errors.validation(problems[0]!);
    const prod = env().NODE_ENV === 'production';
    if (prod && [body.speech.primary, body.speech.fallback, body.reasoning.primary].includes('MOCK')) throw errors.validation('Mock providers cannot be used in production.');
    if (body.speech.primary === body.speech.fallback && !['NONE', 'MOCK'].includes(body.speech.primary)) throw errors.validation('Primary and fallback speech providers must differ.');
    const before = await providersView();
    await saveProvider('SPEECH_PRIMARY', { provider: body.speech.primary, modelId: cleanLine(body.speech.modelId), enabled: body.speech.enabled }, admin.id);
    await saveProvider('SPEECH_FALLBACK', { provider: body.speech.fallback, modelId: cleanLine(body.speech.fallbackModelId ?? ''), enabled: body.speech.fallback !== 'NONE' }, admin.id);
    await saveProvider('REASONING', { provider: body.reasoning.primary, modelId: cleanLine(body.reasoning.modelId), enabled: body.reasoning.enabled }, admin.id);
    await db().aiThresholds.upsert({
      where: { id: 'default' },
      create: { id: 'default', autoShow: body.thresholds.autoShow, suggest: body.thresholds.suggest, songLock: body.thresholds.songLock, updatedById: admin.id },
      update: {
        autoShow: body.thresholds.autoShow,
        suggest: body.thresholds.suggest,
        songLock: body.thresholds.songLock,
        ...(body.thresholds.failoverLatencyMs ? { failoverLatencyMs: body.thresholds.failoverLatencyMs } : {}),
        ...(body.thresholds.reasoningBudgetPerHour !== undefined ? { reasoningBudgetPerHour: body.thresholds.reasoningBudgetPerHour } : {}),
        updatedById: admin.id,
      },
    });
    await invalidateProviderCache();
    const after = await providersView();
    await adminAudit(admin, req, 'providers.updated', 'ProviderConfig', null, before, after);
    return after;
  });

  route(
    app,
    { method: 'POST', url: '/v1/admin/providers/test', auth: { admin: 'platform.providers' }, tags: ['admin-platform'], summary: 'Connection tests for speech (primary, fallback) and reasoning', response: z.object({ ok: z.boolean(), details: z.string(), results: z.array(z.object({ slot: z.string(), ok: z.boolean(), ms: z.number().nullable(), detail: z.string() })) }) },
    async ({ admin, req }) => {
      const results = [];
      for (const slot of ['SPEECH_PRIMARY', 'SPEECH_FALLBACK'] as const) {
        const r = await testSpeech(slot);
        results.push({ slot, ...r });
        await db().providerConfig.upsert({ where: { slot }, create: { slot, provider: (await resolveProvider(slot)).provider, health: r.ok ? 'healthy' : 'down', lastCheckedAt: new Date(), lastLatencyMs: r.ms, lastError: r.ok ? null : r.detail }, update: { health: r.ok ? 'healthy' : 'down', lastCheckedAt: new Date(), lastLatencyMs: r.ms, lastError: r.ok ? null : r.detail } });
      }
      const rp = await reasoningProvider().catch(() => null);
      const rr = rp ? await rp.health() : { ok: false, ms: null, detail: 'Reasoning provider not configured' };
      results.push({ slot: 'REASONING', ...rr });
      await db().providerConfig.upsert({ where: { slot: 'REASONING' }, create: { slot: 'REASONING', provider: (await resolveProvider('REASONING')).provider, health: rr.ok ? 'healthy' : 'down', lastCheckedAt: new Date(), lastLatencyMs: rr.ms }, update: { health: rr.ok ? 'healthy' : 'down', lastCheckedAt: new Date(), lastLatencyMs: rr.ms, lastError: rr.ok ? null : rr.detail } });
      await adminAudit(admin, req, 'providers.tested', 'ProviderConfig', null, undefined, results);
      return { ok: results.every((r) => r.ok), details: results.map((r) => `${r.slot}: ${r.ok ? 'OK' : 'FAILED'} (${r.detail})`).join('; '), results };
    },
  );

  route(app, { method: 'PUT', url: '/v1/admin/keys/:slot', auth: { admin: 'platform.providers' }, tags: ['admin-platform'], summary: 'Replace a provider key (stored AES-256-GCM encrypted; never returned)', params: z.object({ slot: z.enum(['speech', 'speech-fallback', 'reasoning', 'bible']) }), body: z.object({ key: z.string().trim().min(8).max(500) }) }, async ({ admin, params, body, req }) => {
    const map = { speech: 'SPEECH_PRIMARY', 'speech-fallback': 'SPEECH_FALLBACK', reasoning: 'REASONING', bible: 'BIBLE_API' } as const;
    await replaceKey(map[params.slot], body.key, admin.id);
    await adminAudit(admin, req, 'providers.key_replaced', 'ProviderConfig', map[params.slot], undefined, { last4: body.key.slice(-4) });
  });

  /* ───────────── languages ───────────── */
  const LanguageRow = z.object({ name: z.string(), code: z.string(), isDefault: z.boolean(), gemini: z.enum(['listed', 'unverified', 'not-listed']), deepgram: z.enum(['listed', 'unverified', 'not-listed']), test: z.enum(['passed', 'failed', 'not-run']), enabled: z.boolean() });
  const langView = async () =>
    (await db().languageSupport.findMany({ orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] })).map((l) => ({
      name: l.name,
      code: l.code,
      isDefault: l.isDefault,
      gemini: l.geminiStatus as 'listed' | 'unverified' | 'not-listed',
      deepgram: l.deepgramStatus as 'listed' | 'unverified' | 'not-listed',
      test: l.testStatus as 'passed' | 'failed' | 'not-run',
      enabled: l.enabled,
    }));
  route(app, { method: 'GET', url: '/v1/admin/languages', auth: { admin: 'platform.languages' }, tags: ['admin-platform'], summary: 'Presentation languages', response: z.array(LanguageRow) }, async () => langView());
  route(app, { method: 'PUT', url: '/v1/admin/languages', auth: { admin: 'platform.languages' }, tags: ['admin-platform'], summary: 'Enable languages (only if evaluated and provider-supported)', body: z.array(LanguageRow.pick({ code: true, enabled: true })), response: z.array(LanguageRow) }, async ({ admin, body, req }) => {
    const rows = await db().languageSupport.findMany();
    for (const b of body) {
      const l = rows.find((r) => r.code === b.code);
      if (!l) continue;
      if (b.enabled && !l.enabled) {
        const supported = l.geminiStatus === 'listed' || l.deepgramStatus === 'listed';
        if (!supported || l.testStatus !== 'passed') throw errors.validation(`${l.name} can only be enabled after a provider lists it and the evaluation passes.`);
      }
      if (l.isDefault && !b.enabled) throw errors.validation('The default language cannot be disabled.');
    }
    const before = await langView();
    for (const b of body) await db().languageSupport.updateMany({ where: { code: b.code }, data: { enabled: b.enabled } });
    const after = await langView();
    await adminAudit(admin, req, 'languages.updated', 'LanguageSupport', null, before, after);
    return after;
  });
  route(app, { method: 'POST', url: '/v1/admin/languages/evaluate', auth: { admin: 'platform.languages' }, tags: ['admin-platform'], summary: 'Queue the language evaluation job', status: 202 }, async ({ admin, req }) => {
    await enqueue('language-evaluation', { adminId: admin.id }, { jobId: `lang-eval-${Date.now()}` });
    await adminAudit(admin, req, 'languages.evaluation_started', 'LanguageSupport', null);
    return undefined;
  });

  /* ───────────── system health ───────────── */
  const HealthView = z.object({
    services: z.array(z.object({ name: z.string(), state: z.enum(['healthy', 'degraded', 'down']), detail: z.string() })),
    latency: z.object({ scripture: z.array(z.number()), lyrics: z.array(z.number()) }),
    errors: z.array(z.object({ id: z.string(), time: z.string(), error: z.string(), state: z.enum(['retried', 'open', 'resolved']), source: z.string(), count: z.number().int() })),
    jobs: z.unknown(),
  });
  route(app, { method: 'GET', url: '/v1/admin/health', auth: { admin: 'health.view' }, tags: ['admin-platform'], summary: 'API, database, Redis, WebSockets, providers, webhooks, latency, errors', response: HealthView }, async () => {
    const t0 = performance.now();
    const dbOk = await db().$queryRaw`SELECT 1`.then(() => true).catch(() => false);
    const dbMs = Math.round(performance.now() - t0);
    const t1 = performance.now();
    const redisOk = await redis().ping().then((r) => r === 'PONG').catch(() => false);
    const redisMs = Math.round(performance.now() - t1);
    const [email, bible, pay, providerRows, hookErrors, errs, metrics] = await Promise.all([
      emailHealth(),
      bibleApiHealth(),
      payments().health(),
      db().providerConfig.findMany(),
      db().webhookEvent.count({ where: { error: { not: null }, processedAt: null } }),
      db().systemError.findMany({ orderBy: { lastSeen: 'desc' }, take: 30 }),
      db().systemMetric.findMany({ where: { name: { in: ['latency.scripture', 'latency.lyrics'] }, at: { gte: new Date(Date.now() - 86_400_000) } }, orderBy: { at: 'asc' }, take: 500 }),
    ]);
    const st = (ok: boolean, degraded = false) => (ok ? (degraded ? ('degraded' as const) : ('healthy' as const)) : ('down' as const));
    const prov = (slot: string, label: string) => {
      const r = providerRows.find((x) => x.slot === slot);
      return { name: label, state: r?.health === 'healthy' ? ('healthy' as const) : r?.health === 'down' ? ('down' as const) : ('degraded' as const), detail: r ? `${r.provider}${r.lastLatencyMs ? ` · ${r.lastLatencyMs} ms` : ''}${r.lastCheckedAt ? ` · checked ${relTime(r.lastCheckedAt)}` : ' · not tested'}` : 'not tested' };
    };
    return {
      services: [
        { name: 'API', state: 'healthy' as const, detail: `uptime ${Math.round(process.uptime() / 60)} min` },
        { name: 'Database', state: st(dbOk), detail: `${dbMs} ms` },
        { name: 'Redis', state: st(redisOk, redis().constructor.name !== 'Redis'), detail: `${redisMs} ms` },
        { name: 'WebSockets', state: 'healthy' as const, detail: `${sessions.size} live session${sessions.size === 1 ? '' : 's'} on this instance` },
        prov('SPEECH_PRIMARY', 'Speech (primary)'),
        prov('SPEECH_FALLBACK', 'Speech (fallback)'),
        prov('REASONING', 'Reasoning'),
        { name: 'Bible API', state: bible.state === 'healthy' ? ('healthy' as const) : bible.state === 'down' ? ('down' as const) : ('degraded' as const), detail: bible.detail },
        { name: 'Payments (Paystack)', state: pay.state === 'healthy' ? ('healthy' as const) : pay.state === 'down' ? ('down' as const) : ('degraded' as const), detail: pay.detail },
        { name: 'Email (Resend)', state: email.state === 'healthy' ? ('healthy' as const) : email.state === 'down' ? ('down' as const) : ('degraded' as const), detail: email.detail },
        { name: 'Webhooks', state: hookErrors ? ('degraded' as const) : ('healthy' as const), detail: `${hookErrors} unprocessed` },
      ],
      latency: { scripture: metrics.filter((m) => m.name === 'latency.scripture').map((m) => m.value), lyrics: metrics.filter((m) => m.name === 'latency.lyrics').map((m) => m.value) },
      errors: errs.map((e) => ({ id: e.id, time: e.lastSeen.toISOString(), error: `${e.source}/${e.code}: ${e.message}`, state: e.state.toLowerCase() as 'retried' | 'open' | 'resolved', source: e.source, count: e.count })),
      jobs: await queueCounts().catch(() => null),
    };
  });
  route(app, { method: 'POST', url: '/v1/admin/health/errors/:id/resolve', auth: { admin: 'health.view' }, tags: ['admin-platform'], summary: 'Mark a system error resolved', params: z.object({ id: z.string() }) }, async ({ admin, params, req }) => {
    await db().systemError.update({ where: { id: params.id }, data: { state: 'RESOLVED', resolvedById: admin.id, resolvedAt: new Date() } });
    await adminAudit(admin, req, 'health.error_resolved', 'SystemError', params.id);
  });
  route(app, { method: 'GET', url: '/v1/admin/jobs', auth: { admin: 'health.view' }, tags: ['admin-platform'], summary: 'Queue counts (tasks, maintenance, dead letter)', response: z.unknown() }, async () => queueCounts());

  /* ───────────── audit log ───────────── */
  const AuditQuery = ListQuery.extend({ action: z.string().max(80).optional(), actor: z.string().max(120).optional() });
  const auditWhere = (q: z.infer<typeof AuditQuery>): Prisma.AuditLogWhereInput => ({
    ...(q.action ? { action: { startsWith: q.action } } : {}),
    ...(q.actor ? { actorLabel: { contains: q.actor, mode: 'insensitive' } } : {}),
    ...(q.q ? { OR: [{ action: { contains: q.q, mode: 'insensitive' } }, { targetId: { contains: q.q } }, { actorLabel: { contains: q.q, mode: 'insensitive' } }] } : {}),
    ...(q.from || q.to ? { at: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
  });
  const auditRow = (a: { id: bigint; at: Date; actorLabel: string; action: string; targetType: string; targetId: string | null; after: unknown; ipHash: string | null; hash: string }) => ({
    id: a.id.toString(),
    time: a.at.toISOString(),
    admin: a.actorLabel,
    action: a.action,
    target: `${a.targetType}${a.targetId ? ` ${a.targetId}` : ''}`,
    change: a.after ? JSON.stringify(a.after).slice(0, 300) : '',
    ip: a.ipHash ? `${a.ipHash.slice(0, 8)}…` : '',
    hash: a.hash.slice(0, 16),
  });
  route(app, { method: 'GET', url: '/v1/admin/audit', auth: { admin: 'audit.view' }, tags: ['admin-platform'], summary: 'Audit log (search, filter, paginate)', query: AuditQuery, response: z.object({ items: z.array(z.object({ id: z.string(), time: z.string(), admin: z.string(), action: z.string(), target: z.string(), change: z.string(), ip: z.string(), hash: z.string() })), total: z.number().int() }) }, async ({ query }) => {
    const where = auditWhere(query);
    const [rows, total] = await Promise.all([db().auditLog.findMany({ where, orderBy: { id: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }), db().auditLog.count({ where })]);
    return { items: rows.map(auditRow), total };
  });
  route(app, { method: 'GET', url: '/v1/admin/audit/export', auth: { admin: 'audit.view' }, tags: ['admin-platform'], summary: 'Audit log CSV', query: AuditQuery }, async ({ query, reply }) => {
    const rows = await db().auditLog.findMany({ where: auditWhere(query), orderBy: { id: 'asc' }, take: 50_000 });
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="versefloo-audit.csv"');
    return reply.send(toCsv(['id', 'time', 'actor_type', 'actor', 'action', 'target_type', 'target_id', 'after', 'prev_hash', 'hash'], rows.map((r) => [r.id.toString(), r.at.toISOString(), r.actorType, r.actorLabel, r.action, r.targetType, r.targetId ?? '', JSON.stringify(r.after ?? null), r.prevHash, r.hash])));
  });
  route(app, { method: 'GET', url: '/v1/admin/audit/verify', auth: { admin: 'audit.view' }, tags: ['admin-platform'], summary: 'Verify the audit hash chain', response: z.object({ ok: z.boolean(), checked: z.number().int(), brokenAt: z.string().nullable(), reason: z.string().nullable() }) }, async () => verifyChain());

  /* ───────────── admin team ───────────── */
  route(app, { method: 'GET', url: '/v1/admin/staff', auth: { admin: 'team.manage' }, tags: ['admin-team'], summary: 'Admins and pending invitations', response: z.array(Staff) }, async () => {
    const [admins, invites] = await Promise.all([db().adminUser.findMany({ orderBy: { createdAt: 'asc' } }), db().adminInvite.findMany({ where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } })]);
    return [
      ...admins.map(staffView),
      ...invites.map((i) => ({ id: `invite:${i.id}`, name: i.email, email: i.email, initials: i.email.slice(0, 2).toUpperCase(), role: i.role === 'SUPER' ? ('super' as const) : ('support' as const), twoFactor: 'pending' as const, lastActive: i.createdAt.toISOString(), status: 'invited' as const })),
    ];
  });

  const sendInvite = async (email: string, role: 'SUPER' | 'SUPPORT', invitedById: string) => {
    const token = randomToken();
    await db().adminInvite.create({ data: { email, role, tokenHash: sha256(token), invitedById, expiresAt: new Date(Date.now() + 72 * 3600_000) } });
    const url = `${env().PUBLIC_ADMIN_URL}/login/accept?token=${token}`;
    const ok = await sendEmail(email, emails.adminInvite(url, role === 'SUPER' ? 'Super Admin' : 'Support Admin'), 'admin-invite');
    if (!ok) throw new AppError('provider_unavailable', 'The invitation email could not be sent.');
  };

  route(app, { method: 'POST', url: '/v1/admin/staff', auth: { admin: 'team.manage' }, tags: ['admin-team'], summary: 'Invite an admin (email with a 72-hour link)', body: z.object({ email: Email, role: z.enum(['super', 'support']) }), response: Staff, status: 201 }, async ({ admin, body, req }) => {
    if (await db().adminUser.findUnique({ where: { email: body.email } })) throw errors.conflict('This person is already an admin.');
    await db().adminInvite.updateMany({ where: { email: body.email, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    const role = body.role === 'super' ? 'SUPER' : 'SUPPORT';
    await sendInvite(body.email, role, admin.id);
    await adminAudit(admin, req, 'team.invited', 'AdminInvite', body.email, undefined, { role });
    return { id: `invite:${body.email}`, name: body.email, email: body.email, initials: body.email.slice(0, 2).toUpperCase(), role: body.role, twoFactor: 'pending' as const, lastActive: new Date().toISOString(), status: 'invited' as const };
  });

  route(app, { method: 'POST', url: '/v1/admin/staff/:id/resend', auth: { admin: 'team.manage' }, tags: ['admin-team'], summary: 'Resend an invitation', params: z.object({ id: z.string() }) }, async ({ admin, params, req }) => {
    const id = params.id.replace(/^invite:/, '');
    const inv = await db().adminInvite.findFirst({ where: { OR: [{ id }, { email: id }], acceptedAt: null, revokedAt: null } });
    if (!inv) throw errors.notFound('Invitation');
    await db().adminInvite.update({ where: { id: inv.id }, data: { revokedAt: new Date() } });
    await sendInvite(inv.email, inv.role, admin.id);
    await adminAudit(admin, req, 'team.invite_resent', 'AdminInvite', inv.email);
  });

  route(app, { method: 'PATCH', url: '/v1/admin/staff/:id', auth: { admin: 'team.manage' }, tags: ['admin-team'], summary: 'Change role or disable (never the last Super Admin)', params: z.object({ id: z.string() }), body: z.object({ role: z.enum(['super', 'support']).optional(), status: z.enum(['active', 'disabled']).optional() }), response: Staff }, async ({ admin, params, body, req }) => {
    const target = await db().adminUser.findUnique({ where: { id: params.id } });
    if (!target) throw errors.notFound('Admin');
    const supers = await db().adminUser.count({ where: { role: 'SUPER', status: 'ACTIVE' } });
    const isActiveSuper = target.role === 'SUPER' && target.status === 'ACTIVE';
    if ((body.role === 'support' && wouldRemoveLastSuper(supers, isActiveSuper, 'demote')) || (body.status === 'disabled' && wouldRemoveLastSuper(supers, isActiveSuper, 'disable'))) {
      throw errors.conflict('There must always be at least one active Super Admin.');
    }
    const updated = await db().adminUser.update({ where: { id: target.id }, data: { ...(body.role ? { role: body.role === 'super' ? 'SUPER' : 'SUPPORT' } : {}), ...(body.status ? { status: body.status === 'active' ? 'ACTIVE' : 'DISABLED' } : {}) } });
    if (body.status === 'disabled') await db().adminSession.updateMany({ where: { adminId: target.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await adminAudit(admin, req, 'team.updated', 'AdminUser', target.id, { role: target.role, status: target.status }, { role: updated.role, status: updated.status });
    return staffView(updated);
  });

  route(app, { method: 'POST', url: '/v1/admin/staff/:id/reset-2fa', auth: { admin: 'team.manage' }, tags: ['admin-team'], summary: 'Reset two-step verification (re-enrol on next sign-in)', params: z.object({ id: z.string() }) }, async ({ admin, params, req }) => {
    const target = await db().adminUser.findUnique({ where: { id: params.id } });
    if (!target) throw errors.notFound('Admin');
    await db().$transaction([
      db().adminUser.update({ where: { id: target.id }, data: { totpSecretEnc: null, totpPendingEnc: null } }),
      db().adminRecoveryCode.deleteMany({ where: { adminId: target.id } }),
      db().adminSession.updateMany({ where: { adminId: target.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await adminAudit(admin, req, 'team.2fa_reset', 'AdminUser', target.id);
  });
}
