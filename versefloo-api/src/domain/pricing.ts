/**
 * Pricing rules (pure). No price is ever hardcoded: prices come only from PlanPrice rows that an
 * admin has created and published. A plan/interval without a published, effective price cannot be
 * bought.
 */
export type Interval = 'MONTHLY' | 'ANNUAL';

export type PriceRow = {
  id: string;
  interval: Interval;
  amountMinor: number;
  currency: string;
  effectiveFrom: Date;
  published: boolean;
  createdAt: Date;
};

/** The price that applies at `at`: the latest published row whose effectiveFrom <= at. */
export function activePrice(rows: PriceRow[], interval: Interval, at: Date = new Date()): PriceRow | null {
  let best: PriceRow | null = null;
  for (const r of rows) {
    if (r.interval !== interval || !r.published || r.effectiveFrom.getTime() > at.getTime()) continue;
    if (
      !best ||
      r.effectiveFrom.getTime() > best.effectiveFrom.getTime() ||
      (r.effectiveFrom.getTime() === best.effectiveFrom.getTime() && r.createdAt.getTime() > best.createdAt.getTime())
    ) {
      best = r;
    }
  }
  return best;
}

/** The next scheduled (published, future) price, if any. */
export function scheduledPrice(rows: PriceRow[], interval: Interval, at: Date = new Date()): PriceRow | null {
  return (
    rows
      .filter((r) => r.interval === interval && r.published && r.effectiveFrom.getTime() > at.getTime())
      .sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime())[0] ?? null
  );
}

/** Suggested annual price = monthly × (12 − monthsFree). Admins may override it. */
export function suggestedAnnual(monthlyMinor: number, monthsFree: number): number {
  if (!Number.isInteger(monthlyMinor) || monthlyMinor <= 0) throw new Error('monthly price must be a positive integer');
  if (!Number.isInteger(monthsFree) || monthsFree < 0 || monthsFree > 11) throw new Error('monthsFree must be 0-11');
  return monthlyMinor * (12 - monthsFree);
}

export type PriceChangeInput = { amountMinor: number; currency: string; effectiveFrom: Date; published: boolean };

/** Validation applied to every admin price change. */
export function validatePriceChange(input: PriceChangeInput, now: Date = new Date()): string[] {
  const p: string[] = [];
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) p.push('Price must be a positive amount.');
  if (input.amountMinor > 100_000_000) p.push('Price is unreasonably large.');
  if (!/^[A-Z]{3}$/.test(input.currency)) p.push('Currency must be a 3-letter ISO code.');
  // allow small clock skew for "effective now"
  if (input.effectiveFrom.getTime() < now.getTime() - 5 * 60_000) p.push('Effective date cannot be in the past; past payments are never repriced.');
  return p;
}

export type PriceSnapshot = {
  planCode: string;
  planName: string;
  interval: Interval;
  amountMinor: number;
  currency: string;
  priceId: string;
  talkMinutes: number;
  bibleVersionLimit: number | null;
  capturedAt: string;
};

export function snapshot(
  plan: { code: string; name: string; talkMinutes: number; bibleVersionLimit: number | null },
  price: PriceRow,
  at: Date = new Date(),
): PriceSnapshot {
  return {
    planCode: plan.code,
    planName: plan.name,
    interval: price.interval,
    amountMinor: price.amountMinor,
    currency: price.currency,
    priceId: price.id,
    talkMinutes: plan.talkMinutes,
    bibleVersionLimit: plan.bibleVersionLimit,
    capturedAt: at.toISOString(),
  };
}
