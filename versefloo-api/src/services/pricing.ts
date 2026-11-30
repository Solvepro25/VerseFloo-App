/** Database-driven pricing. The only source of prices is PlanPrice rows edited by SUPER admins. */
import type { BillingInterval, Plan as PlanRow, PlanPrice } from '@prisma/client';
import { activePrice, scheduledPrice, type PriceRow } from '../domain/pricing.js';
import { db } from '../lib/db.js';
import { formatMoney } from '../lib/money.js';

export const PLAN_CODES = ['STARTER', 'GROWTH', 'MINISTRY'] as const;
export type PlanCode = (typeof PLAN_CODES)[number];
export const planIdFromCode = (code: string) => code.toLowerCase() as 'starter' | 'growth' | 'ministry';
export const planCodeFromId = (id: string) => id.toUpperCase() as PlanCode;
export const intervalFromBilling = (b: 'monthly' | 'annual'): BillingInterval => (b === 'annual' ? 'ANNUAL' : 'MONTHLY');
export const billingFromInterval = (i: BillingInterval): 'monthly' | 'annual' => (i === 'ANNUAL' ? 'annual' : 'monthly');

export async function pricingSettings() {
  return db().pricingSettings.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: {} });
}

const toRow = (p: PlanPrice): PriceRow => ({ ...p });

export async function plansWithPrices(opts: { includeInactive?: boolean } = {}) {
  return db().plan.findMany({
    where: opts.includeInactive ? {} : { status: 'ACTIVE' },
    orderBy: { sortOrder: 'asc' },
    include: { prices: true },
  });
}

export function currentPrice(plan: PlanRow & { prices: PlanPrice[] }, interval: BillingInterval, at = new Date()) {
  return activePrice(plan.prices.map(toRow), interval, at);
}

export function nextPrice(plan: PlanRow & { prices: PlanPrice[] }, interval: BillingInterval, at = new Date()) {
  return scheduledPrice(plan.prices.map(toRow), interval, at);
}

/** Public plan list (GET /v1/public/plans). Missing or unpublished prices are null → "not available". */
export async function publicPlans() {
  const [plans, settings] = await Promise.all([plansWithPrices(), pricingSettings()]);
  return plans.map((p) => {
    const m = currentPrice(p, 'MONTHLY');
    const a = currentPrice(p, 'ANNUAL');
    return {
      id: planIdFromCode(p.code),
      name: p.name,
      monthlyPrice: m ? formatMoney(m.amountMinor, m.currency) : null,
      annualPrice: a ? formatMoney(a.amountMinor, a.currency) : null,
      monthlyAmountMinor: m?.amountMinor ?? null,
      annualAmountMinor: a?.amountMinor ?? null,
      currency: m?.currency ?? a?.currency ?? settings.currency,
      available: { monthly: Boolean(m), annual: Boolean(a) },
      hours: Math.round((p.talkMinutes / 60) * 10) / 10,
      versions: p.bibleVersionLimit ?? ('all' as const),
      features: p.features,
      popular: p.popular,
      annualMonthsFree: settings.annualMonthsFree,
    };
  });
}
