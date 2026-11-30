/** Bible versions for a church (in use, default, locked by plan) and verified passage lookup. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { db } from '../lib/db.js';
import { AppError, errors } from '../lib/errors.js';
import { route } from '../http/route.js';
import { BibleVersionView, Verse } from '../http/schemas.js';
import { allowedVersionIds, getPassage } from '../services/bible.js';

export async function versionsFor(userId: string) {
  const [user, versions, allowed, inUse, sub] = await Promise.all([
    db().user.findUniqueOrThrow({ where: { id: userId } }),
    db().bibleVersion.findMany({ where: { status: 'ACTIVE', rightsStatus: { not: 'LICENCE_MISSING' } }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], include: { plans: { include: { plan: true } } } }),
    allowedVersionIds(userId),
    db().userBibleVersion.findMany({ where: { userId } }),
    db().subscription.findUniqueOrThrow({ where: { userId } }),
  ]);
  void sub;
  const inUseIds = new Set(inUse.map((u) => u.versionId));
  return versions.map((v) => {
    const cheapest = v.plans.map((p) => p.plan).sort((a, b) => a.sortOrder - b.sortOrder)[0];
    const state = !allowed.has(v.id) ? ('locked' as const) : v.code === user.defaultBibleCode ? ('default' as const) : inUseIds.has(v.id) ? ('in-use' as const) : ('available' as const);
    return {
      code: v.code,
      name: v.name,
      language: v.language,
      rights: v.rightsStatus === 'PUBLIC_DOMAIN' ? ('public-domain' as const) : ('licensed' as const),
      copyright: v.attribution,
      state,
      requiredPlan: state === 'locked' ? (cheapest?.name ?? null) : null,
    };
  });
}

async function versionLimit(userId: string): Promise<number | null> {
  const sub = await db().subscription.findUniqueOrThrow({ where: { userId }, include: { plan: true } });
  if (sub.state === 'TRIAL' || !sub.plan) return 1;
  return sub.plan.bibleVersionLimit;
}

export function bibleRoutes(app: FastifyInstance) {
  route(app, { method: 'GET', url: '/v1/bibles', auth: 'user', tags: ['bibles'], summary: 'Bible versions with state for this church', response: z.array(BibleVersionView) }, async ({ user }) => versionsFor(user.id));

  route(app, { method: 'PUT', url: '/v1/bibles/default', auth: 'user', tags: ['bibles'], summary: 'Set the default version', body: z.object({ code: z.string().max(16) }), response: z.array(BibleVersionView) }, async ({ user, body }) => {
    const v = await db().bibleVersion.findUnique({ where: { code: body.code.toUpperCase() } });
    if (!v || !(await allowedVersionIds(user.id)).has(v.id)) throw new AppError('payment_required', 'That version is not included in your plan.');
    await db().userBibleVersion.upsert({ where: { userId_versionId: { userId: user.id, versionId: v.id } }, create: { userId: user.id, versionId: v.id }, update: {} });
    await db().user.update({ where: { id: user.id }, data: { defaultBibleCode: v.code } });
    await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'bibles.default_changed', targetType: 'User', targetId: user.id, after: { code: v.code } });
    return versionsFor(user.id);
  });

  route(
    app,
    { method: 'PATCH', url: '/v1/bibles/:code', auth: 'user', tags: ['bibles'], summary: 'Turn a version on or off for this church (within the plan limit)', params: z.object({ code: z.string().max(16) }), body: z.object({ inUse: z.boolean() }), response: z.array(BibleVersionView) },
    async ({ user, params, body }) => {
      const v = await db().bibleVersion.findUnique({ where: { code: params.code.toUpperCase() } });
      if (!v || !(await allowedVersionIds(user.id)).has(v.id)) throw new AppError('payment_required', 'That version is not included in your plan.');
      const u = await db().user.findUniqueOrThrow({ where: { id: user.id } });
      if (body.inUse) {
        const limit = await versionLimit(user.id);
        const count = await db().userBibleVersion.count({ where: { userId: user.id } });
        if (limit !== null && count >= limit) throw errors.validation(`Your plan includes ${limit} version${limit === 1 ? '' : 's'}. Turn one off first or upgrade.`);
        await db().userBibleVersion.upsert({ where: { userId_versionId: { userId: user.id, versionId: v.id } }, create: { userId: user.id, versionId: v.id }, update: {} });
      } else {
        if (u.defaultBibleCode === v.code) throw errors.validation('Choose another default version before turning this one off.');
        await db().userBibleVersion.deleteMany({ where: { userId: user.id, versionId: v.id } });
      }
      return versionsFor(user.id);
    },
  );

  route(
    app,
    { method: 'GET', url: '/v1/bibles/:code/passage', auth: 'user', tags: ['bibles'], summary: 'Verified passage text (never AI-generated)', params: z.object({ code: z.string().max(16) }), query: z.object({ ref: z.string().min(2).max(60) }), response: Verse },
    async ({ user, params, query }) => {
      const p = await getPassage(params.code, query.ref, { userId: user.id });
      return { reference: p.reference, version: p.version, versionName: p.versionName, text: p.text, copyright: p.copyright, verified: p.verified };
    },
  );
}
