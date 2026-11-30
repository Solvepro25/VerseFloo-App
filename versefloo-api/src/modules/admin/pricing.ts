/**
 * Admin: plans and pricing (SUPER only). Every change is validated, audited and written to
 * PricingHistory. A new price is a new PlanPrice row effective from a date; existing subscriptions
 * keep their agreed price and completed payments are never touched.
 */
import type { FastifyInstance } from 'fastify';
import type { BillingInterval, Prisma } from '@prisma/client';
import { z } from 'zod';
import { suggestedAnnual, validatePriceChange } from '../../domain/pricing.js';
import { db } from '../../lib/db.js';
import { errors } from '../../lib/errors.js';
import { formatMoney, parseMajor, toMajorString } from '../../lib/money.js';
import { cleanLine } from '../../lib/sanitize.js';
import { route } from '../../http/route.js';
import { currentPrice, nextPrice, planIdFromCode, pricingSettings } from '../../services/pricing.js';
import { adminAudit } from './common.js';

const num = (label: string, min: number, max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, `${label} must be a whole number`)
    .refine((v) => Number(v) >= min && Number(v) <= max, `${label} must be between ${min} and ${max}`);

const PlanConfig = z.object({
  id: z.enum(['starter', 'growth', 'ministry']),
  name: z.string().transform(cleanLine).pipe(z.string().min(1).max(40)),
  active: z.boolean(),
  hours: z.string().trim().regex(/^\d+(\.\d)?$/, 'Hours must be a number').refine((v) => Number(v) > 0 && Number(v) <= 1000, 'Hours must be between 0.1 and 1000'),
  versions: z.string().trim().regex(/^(all|\d+)$/i, 'Versions must be a number or "all"'),
  /** Major units, e.g. "29.99"; "" = no price (plan cannot be bought for this interval). */
  monthly: z.string().trim().max(12),
  annual: z.string().trim().max(12),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter code'),
  effectiveFrom: z.string().datetime().optional(),
  published: z.boolean().default(true),
  features: z.array(z.string().transform(cleanLine).pipe(z.string().min(1).max(80))).max(10).optional(),
  popular: z.boolean().optional(),
});

const PricingBody = z.object({
  plans: z.array(PlanConfig).length(3),
  billing: z.object({ annualMonthsFree: num('Free months', 0, 11), reminders: num('Reminder days', 0, 60), graceDays: num('Grace days', 0, 60) }),
  devices: z.object({ daysBetweenSwitches: num('Days between switches', 0, 365), switchesPerYear: num('Switches per year', 1, 100), emergencyDelayHours: num('Emergency delay', 1, 168) }),
  trial: z.object({ enabled: z.boolean(), days: num('Trial days', 1, 60), hours: z.string().trim().regex(/^\d+(\.\d)?$/), versions: z.string().trim().max(100), startsPerDay: num('Trial starts per day', 1, 100_000) }),
});

const Scheduled = z.object({ amount: z.string(), effectiveFrom: z.string() }).nullable();
const PricingView = PricingBody.extend({
  plans: z.array(
    PlanConfig.extend({
      effectiveFrom: z.string().optional(),
      monthlyEffectiveFrom: z.string().nullable(),
      annualEffectiveFrom: z.string().nullable(),
      scheduled: z.object({ monthly: Scheduled, annual: Scheduled }),
      suggestedAnnual: z.string().nullable(),
      features: z.array(z.string()),
      popular: z.boolean(),
    }),
  ),
  currency: z.string(),
});

async function view() {
  const [plans, s] = await Promise.all([db().plan.findMany({ orderBy: { sortOrder: 'asc' }, include: { prices: true } }), pricingSettings()]);
  return {
    plans: plans.map((p) => {
      const m = currentPrice(p, 'MONTHLY');
      const a = currentPrice(p, 'ANNUAL');
      const nm = nextPrice(p, 'MONTHLY');
      const na = nextPrice(p, 'ANNUAL');
      const currency = m?.currency ?? a?.currency ?? s.currency;
      return {
        id: planIdFromCode(p.code),
        name: p.name,
        active: p.status === 'ACTIVE',
        hours: String(Math.round((p.talkMinutes / 60) * 10) / 10),
        versions: p.bibleVersionLimit === null ? 'all' : String(p.bibleVersionLimit),
        monthly: m ? toMajorString(m.amountMinor, m.currency) : '',
        annual: a ? toMajorString(a.amountMinor, a.currency) : '',
        currency,
        // intent for the next save: new prices go live unless the admin switches this off
        published: true,
        monthlyEffectiveFrom: m?.effectiveFrom.toISOString() ?? null,
        annualEffectiveFrom: a?.effectiveFrom.toISOString() ?? null,
        scheduled: {
          monthly: nm ? { amount: formatMoney(nm.amountMinor, nm.currency), effectiveFrom: nm.effectiveFrom.toISOString() } : null,
          annual: na ? { amount: formatMoney(na.amountMinor, na.currency), effectiveFrom: na.effectiveFrom.toISOString() } : null,
        },
        suggestedAnnual: m ? toMajorString(suggestedAnnual(m.amountMinor, s.annualMonthsFree), m.currency) : null,
        features: p.features,
        popular: p.popular,
      };
    }),
    billing: { annualMonthsFree: String(s.annualMonthsFree), reminders: String(s.renewalReminderDays), graceDays: String(s.graceDays) },
    devices: { daysBetweenSwitches: String(s.switchCooldownDays), switchesPerYear: String(s.switchesPerYear), emergencyDelayHours: String(s.emergencyDelayHours) },
    trial: { enabled: s.trialEnabled, days: String(s.trialDays), hours: String(s.trialMinutes / 60), versions: s.trialVersionCodes.join(', '), startsPerDay: String(s.trialStartsPerDay) },
    currency: s.currency,
  };
}

export function adminPricingRoutes(app: FastifyInstance) {
  route(app, { method: 'GET', url: '/v1/admin/pricing', auth: { admin: 'pricing.manage' }, tags: ['admin-pricing'], summary: 'Plans, prices (DB), billing, device and trial rules', response: PricingView }, async () => view());

  route(app, { method: 'PUT', url: '/v1/admin/pricing', auth: { admin: 'pricing.manage' }, tags: ['admin-pricing'], summary: 'Save plans and prices (SUPER only; audited; history recorded)', body: PricingBody, response: PricingView }, async ({ admin, body, req }) => {
    const now = new Date();
    const fieldErrors: Record<string, string> = {};
    // validate every price first: nothing is saved if anything is wrong
    type PriceOp = { planCode: string; interval: BillingInterval; amountMinor: number | null; currency: string; effectiveFrom: Date; published: boolean };
    const ops: PriceOp[] = [];
    const plans = await db().plan.findMany({ include: { prices: true } });
    body.plans.forEach((p, i) => {
      const plan = plans.find((x) => x.code === p.id.toUpperCase());
      if (!plan) {
        fieldErrors[`plans.${i}.id`] = 'Unknown plan';
        return;
      }
      const effectiveFrom = p.effectiveFrom ? new Date(p.effectiveFrom) : now;
      for (const [key, interval] of [
        ['monthly', 'MONTHLY'],
        ['annual', 'ANNUAL'],
      ] as const) {
        const raw = p[key];
        const cur = currentPrice(plan, interval, now);
        if (raw === '' || !p.published) {
          if (cur) ops.push({ planCode: plan.code, interval, amountMinor: null, currency: p.currency, effectiveFrom, published: false });
          continue;
        }
        let amountMinor: number;
        try {
          amountMinor = parseMajor(raw, p.currency);
        } catch {
          fieldErrors[`plans.${i}.${key}`] = 'Enter a price like 29.99';
          continue;
        }
        const scheduled = effectiveFrom.getTime() > now.getTime() + 60_000;
        const changed = !cur || cur.amountMinor !== amountMinor || cur.currency !== p.currency || scheduled;
        if (!changed) continue;
        const problems = validatePriceChange({ amountMinor, currency: p.currency, effectiveFrom, published: p.published }, now);
        if (problems.length) fieldErrors[`plans.${i}.${key}`] = problems[0]!;
        else ops.push({ planCode: plan.code, interval, amountMinor, currency: p.currency, effectiveFrom, published: p.published });
      }
    });
    const trialCodes = body.trial.versions.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean);
    if (!trialCodes.length) fieldErrors['trial.versions'] = 'List at least one version, e.g. KJV';
    if (Object.keys(fieldErrors).length) throw errors.validation(Object.values(fieldErrors)[0]!, fieldErrors);

    const before = await view();
    await db().$transaction(async (tx) => {
      for (const p of body.plans) {
        const plan = plans.find((x) => x.code === p.id.toUpperCase())!;
        const data: Prisma.PlanUpdateInput = {
          name: p.name,
          status: p.active ? 'ACTIVE' : 'DRAFT',
          talkMinutes: Math.round(Number(p.hours) * 60),
          bibleVersionLimit: p.versions.toLowerCase() === 'all' ? null : Number(p.versions),
          ...(p.features ? { features: p.features } : {}),
          ...(p.popular !== undefined ? { popular: p.popular } : {}),
        };
        const structural = plan.name !== p.name || plan.talkMinutes !== data.talkMinutes || plan.bibleVersionLimit !== data.bibleVersionLimit || (plan.status === 'ACTIVE') !== p.active;
        await tx.plan.update({ where: { id: plan.id }, data });
        if (structural) {
          await tx.pricingHistory.create({ data: { planId: plan.id, change: 'plan', before: { name: plan.name, talkMinutes: plan.talkMinutes, bibleVersionLimit: plan.bibleVersionLimit, status: plan.status }, after: { name: p.name, talkMinutes: data.talkMinutes as number, bibleVersionLimit: data.bibleVersionLimit as number | null, status: p.active ? 'ACTIVE' : 'DRAFT' }, adminId: admin.id } });
        }
      }
      for (const op of ops) {
        const plan = plans.find((x) => x.code === op.planCode)!;
        const cur = currentPrice(plan, op.interval, now);
        if (op.amountMinor === null) {
          // unpublish: the current price row stops being offered (no payment is affected)
          if (cur) await tx.planPrice.update({ where: { id: cur.id }, data: { published: false } });
        } else {
          await tx.planPrice.create({ data: { planId: plan.id, interval: op.interval, amountMinor: op.amountMinor, currency: op.currency, effectiveFrom: op.effectiveFrom, published: op.published, createdById: admin.id } });
        }
        await tx.pricingHistory.create({
          data: {
            planId: plan.id,
            change: `price.${op.interval.toLowerCase()}`,
            before: cur ? { amountMinor: cur.amountMinor, currency: cur.currency, effectiveFrom: cur.effectiveFrom.toISOString() } : undefined,
            after: op.amountMinor === null ? { unpublished: true } : { amountMinor: op.amountMinor, currency: op.currency, published: op.published },
            effectiveFrom: op.effectiveFrom,
            adminId: admin.id,
          },
        });
      }
      const s = await tx.pricingSettings.findUniqueOrThrow({ where: { id: 'default' } });
      const settings = {
        annualMonthsFree: Number(body.billing.annualMonthsFree),
        renewalReminderDays: Number(body.billing.reminders),
        graceDays: Number(body.billing.graceDays),
        switchCooldownDays: Number(body.devices.daysBetweenSwitches),
        switchesPerYear: Number(body.devices.switchesPerYear),
        emergencyDelayHours: Number(body.devices.emergencyDelayHours),
        trialEnabled: body.trial.enabled,
        trialDays: Number(body.trial.days),
        trialMinutes: Math.round(Number(body.trial.hours) * 60),
        trialVersionCodes: trialCodes,
        trialStartsPerDay: Number(body.trial.startsPerDay),
      };
      const changed = Object.entries(settings).some(([k, v]) => JSON.stringify(s[k as keyof typeof s]) !== JSON.stringify(v));
      await tx.pricingSettings.update({ where: { id: 'default' }, data: { ...settings, updatedById: admin.id } });
      if (changed) await tx.pricingHistory.create({ data: { change: 'settings', before: JSON.parse(JSON.stringify(s)), after: settings, adminId: admin.id } });
    });
    const after = await view();
    await adminAudit(admin, req, 'pricing.updated', 'PricingSettings', 'default', before, after);
    return after;
  });

  route(
    app,
    {
      method: 'GET',
      url: '/v1/admin/pricing/history',
      auth: { admin: 'pricing.manage' },
      tags: ['admin-pricing'],
      summary: 'Pricing change history',
      response: z.array(z.object({ id: z.string(), at: z.string(), plan: z.string().nullable(), change: z.string(), before: z.unknown(), after: z.unknown(), effectiveFrom: z.string().nullable(), admin: z.string() })),
    },
    async () => {
      const rows = await db().pricingHistory.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { plan: true } });
      const admins = await db().adminUser.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.adminId))] } }, select: { id: true, email: true } });
      return rows.map((r) => ({ id: r.id, at: r.createdAt.toISOString(), plan: r.plan?.name ?? null, change: r.change, before: r.before, after: r.after, effectiveFrom: r.effectiveFrom?.toISOString() ?? null, admin: admins.find((a) => a.id === r.adminId)?.email ?? r.adminId }));
    },
  );

  /* ───────────── coverage matrix (versions × plans) ───────────── */

  const Coverage = z.object({
    tiers: z.array(z.object({ id: z.string(), name: z.string(), hours: z.string(), versionsAllowed: z.string() })),
    versions: z.array(z.object({ code: z.string(), name: z.string(), rights: z.enum(['public-domain', 'recorded', 'missing']), enabled: z.record(z.string(), z.boolean()) })),
  });

  const coverageView = async () => {
    const [plans, versions] = await Promise.all([db().plan.findMany({ orderBy: { sortOrder: 'asc' } }), db().bibleVersion.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], include: { plans: true } })]);
    return {
      tiers: plans.map((p) => ({ id: planIdFromCode(p.code), name: p.name, hours: String(p.talkMinutes / 60), versionsAllowed: p.bibleVersionLimit === null ? 'All' : String(p.bibleVersionLimit) })),
      versions: versions.map((v) => ({
        code: v.code,
        name: v.name,
        rights: v.rightsStatus === 'PUBLIC_DOMAIN' ? ('public-domain' as const) : v.rightsStatus === 'LICENSED' ? ('recorded' as const) : ('missing' as const),
        enabled: Object.fromEntries(plans.map((p) => [planIdFromCode(p.code), v.plans.some((x) => x.planId === p.id)])),
      })),
    };
  };

  route(app, { method: 'GET', url: '/v1/admin/coverage', auth: { admin: 'pricing.manage' }, tags: ['admin-pricing'], summary: 'Bible coverage matrix', response: Coverage }, async () => coverageView());

  route(app, { method: 'PUT', url: '/v1/admin/coverage', auth: { admin: 'pricing.manage' }, tags: ['admin-pricing'], summary: 'Save coverage (versions with missing rights must stay off)', body: Coverage, response: Coverage }, async ({ admin, body, req }) => {
    const [plans, versions] = await Promise.all([db().plan.findMany(), db().bibleVersion.findMany()]);
    const before = await coverageView();
    const rows: Array<{ planId: string; bibleVersionId: string }> = [];
    for (const v of body.versions) {
      const version = versions.find((x) => x.code === v.code);
      if (!version) continue;
      for (const [tier, on] of Object.entries(v.enabled)) {
        if (!on) continue;
        if (version.rightsStatus === 'LICENCE_MISSING') throw errors.validation(`${version.code} has no recorded rights and cannot be enabled for any plan.`);
        const plan = plans.find((p) => p.code === tier.toUpperCase());
        if (plan) rows.push({ planId: plan.id, bibleVersionId: version.id });
      }
    }
    await db().$transaction([db().planBibleVersion.deleteMany({}), db().planBibleVersion.createMany({ data: rows })]);
    const after = await coverageView();
    await adminAudit(admin, req, 'coverage.updated', 'PlanBibleVersion', null, before, after);
    return after;
  });
}
