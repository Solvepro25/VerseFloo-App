/** Public endpoints: plans (DB prices), Bible versions, landing SEO, legal pages, health, contact form. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { branding } from '../config/branding.js';
import { db } from '../lib/db.js';
import { errors } from '../lib/errors.js';
import { redis } from '../lib/redis.js';
import { cleanLine, cleanText } from '../lib/sanitize.js';
import { hashIp } from '../lib/crypto.js';
import { hit, ipLimit } from '../lib/redis.js';
import { route } from '../http/route.js';
import { Email, Plan } from '../http/schemas.js';
import { publicPlans } from '../services/pricing.js';

const Seo = z.object({ title: z.string(), description: z.string(), canonical: z.string(), verificationTag: z.string(), analyticsId: z.string(), indexable: z.boolean(), ogImageUrl: z.string().nullable() });
const Legal = z.object({ type: z.enum(['privacy', 'terms', 'refund']), title: z.string(), version: z.number().int(), body: z.string(), effectiveDate: z.string(), publishedAt: z.string().nullable() });

export const DEFAULT_SEO = {
  title: 'VerseFloo: Bible verses and worship lyrics on your church screen',
  description: 'VerseFloo listens during your service and puts Bible scriptures and worship lyrics on the screen automatically.',
  canonical: 'https://versefloo.com',
};

export function publicRoutes(app: FastifyInstance) {
  route(app, { method: 'GET', url: '/v1/public/plans', auth: 'public', tags: ['public'], summary: 'Active plans with published prices from the database (null = not available)', response: z.array(Plan) }, async ({ reply }) => {
    reply.header('cache-control', 'public, max-age=60');
    return publicPlans();
  });

  route(
    app,
    {
      method: 'GET',
      url: '/v1/public/bible-versions',
      auth: 'public',
      tags: ['public'],
      summary: 'Live Bible versions and attributions',
      response: z.array(z.object({ code: z.string(), name: z.string(), language: z.string(), rights: z.enum(['public-domain', 'licensed']), attribution: z.string(), plans: z.array(z.string()) })),
    },
    async () => {
      const vs = await db().bibleVersion.findMany({ where: { status: 'ACTIVE', rightsStatus: { not: 'LICENCE_MISSING' } }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], include: { plans: { include: { plan: true } } } });
      return vs.map((v) => ({ code: v.code, name: v.name, language: v.language, rights: v.rightsStatus === 'PUBLIC_DOMAIN' ? ('public-domain' as const) : ('licensed' as const), attribution: v.attribution, plans: v.plans.map((p) => p.plan.name) }));
    },
  );

  route(app, { method: 'GET', url: '/v1/public/landing-seo', auth: 'public', tags: ['public'], summary: 'Landing page SEO settings', response: Seo }, async () => {
    const s = await db().landingSeo.findUnique({ where: { id: 'default' } });
    return {
      title: s?.title ?? DEFAULT_SEO.title,
      description: s?.description ?? DEFAULT_SEO.description,
      canonical: s?.canonical ?? DEFAULT_SEO.canonical,
      verificationTag: s?.verificationTag ?? '',
      analyticsId: s?.analyticsId ?? '',
      indexable: s?.indexable ?? true,
      ogImageUrl: s?.ogImageKey ? `${process.env.R2_PUBLIC_ASSET_URL ?? ''}/${s.ogImageKey}` : null,
    };
  });

  route(app, { method: 'GET', url: '/v1/public/legal/:type', auth: 'public', tags: ['public'], summary: 'Current published legal page', params: z.object({ type: z.enum(['privacy', 'terms', 'refund']) }), response: Legal }, async ({ params }) => {
    const v = await db().legalVersion.findFirst({ where: { state: 'PUBLISHED', document: { type: params.type.toUpperCase() as 'PRIVACY' | 'TERMS' | 'REFUND' } }, orderBy: { version: 'desc' }, include: { document: true } });
    if (!v) throw errors.notFound('Legal page');
    return { type: params.type, title: v.document.title, version: v.version, body: v.body, effectiveDate: v.effectiveDate.toISOString(), publishedAt: v.publishedAt?.toISOString() ?? null };
  });

  route(
    app,
    { method: 'GET', url: '/v1/public/health', auth: 'public', tags: ['public'], summary: 'Liveness and readiness (database, Redis)', response: z.object({ status: z.enum(['ok', 'degraded']), db: z.boolean(), redis: z.boolean(), time: z.string(), product: z.string() }) },
    async ({ reply }) => {
      const [dbOk, redisOk] = await Promise.all([
        db().$queryRaw`SELECT 1`.then(() => true).catch(() => false),
        redis().ping().then((r) => r === 'PONG').catch(() => false),
      ]);
      const status = dbOk && redisOk ? ('ok' as const) : ('degraded' as const);
      if (status !== 'ok') reply.code(503);
      return { status, db: dbOk, redis: redisOk, time: new Date().toISOString(), product: branding.product };
    },
  );

  route(
    app,
    {
      method: 'POST',
      url: '/v1/public/contact',
      auth: 'public',
      tags: ['public'],
      summary: 'Landing contact form (appears in the admin support inbox)',
      body: z.object({
        name: z.string().transform(cleanLine).pipe(z.string().min(1, 'Enter your name').max(120)),
        email: Email,
        message: z.string().max(4000).transform(cleanText).pipe(z.string().min(10, 'Tell us a little more (10 characters or more)')),
        /** honeypot: real users leave it empty */
        website: z.string().max(0).optional(),
      }),
      response: z.object({ id: z.string(), receivedAt: z.string() }),
      status: 201,
      rateLimit: { max: 5, timeWindow: '1 minute' },
    },
    async ({ body, req }) => {
      if ((await hit(`contact:${hashIp(req.ip)}`, 3600)) > ipLimit(10)) throw errors.rateLimited();
      const m = await db().supportMessage.create({ data: { name: body.name, email: body.email, message: body.message, source: 'contact' } });
      return { id: m.id, receivedAt: m.createdAt.toISOString() };
    },
  );
}
