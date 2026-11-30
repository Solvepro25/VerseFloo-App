/** Account, subscription, usage and terms views + state changes for church accounts. */
import type { Prisma, Subscription as SubRow, User } from '@prisma/client';
import { z } from 'zod';
import { canGoLive, toClientStatus, transition, type SubEvent, type SubState } from '../domain/subscription.js';
import { canStartSession, cycleBounds, summarise } from '../domain/usage.js';
import { auditTx, type AuditInput } from '../lib/audit.js';
import { db, type Tx } from '../lib/db.js';
import { formatMoney } from '../lib/money.js';
import type { Account, Subscription, TermsStatus, Usage } from '../http/schemas.js';
import { billingFromInterval, planIdFromCode, pricingSettings } from './pricing.js';

export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter((w) => /^[A-Za-zÀ-ÿ]/.test(w))
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || 'VF'
  );
}

export function accountView(u: User): z.infer<typeof Account> {
  return {
    id: u.id,
    name: u.churchName,
    email: u.email,
    city: u.city,
    country: u.country,
    language: u.presentationLanguage,
    defaultVersion: u.defaultBibleCode,
    licenceNumber: u.musicLicenceNo ?? '',
    initials: initials(u.churchName),
    reference: u.reference,
    theme: (['classic', 'light', 'high-contrast'].includes(u.audienceTheme) ? u.audienceTheme : 'classic') as 'classic' | 'light' | 'high-contrast',
    ...(u.microphoneId ? { microphoneId: u.microphoneId } : {}),
  };
}

export async function getSubscription(userId: string) {
  const s = await db().subscription.findUnique({ where: { userId }, include: { plan: true } });
  if (!s) throw new Error(`No subscription for user ${userId}`);
  return s;
}

/** Allowance in seconds for the current cycle (trial uses PricingSettings.trialMinutes). */
async function allowanceSeconds(s: SubRow & { plan: { talkMinutes: number } | null }) {
  if (s.state === 'TRIAL' || !s.plan) {
    const settings = await pricingSettings();
    return settings.trialMinutes * 60;
  }
  return s.plan.talkMinutes * 60;
}

export async function usageFor(userId: string, now = new Date()): Promise<z.infer<typeof Usage>> {
  const s = await getSubscription(userId);
  const { start, end } = cycleBounds(s, now);
  const [used, bonus, base] = await Promise.all([
    db().usageLedger.aggregate({ where: { userId, occurredAt: { gte: start, lt: end } }, _sum: { seconds: true } }),
    db().usageAdjustment.aggregate({ where: { userId, cycleStart: { gte: start, lt: end } }, _sum: { seconds: true } }),
    allowanceSeconds(s),
  ]);
  const summary = summarise(used._sum.seconds ?? 0, base, bonus._sum.seconds ?? 0);
  return {
    usedSeconds: summary.usedSeconds,
    allowanceSeconds: summary.allowanceSeconds,
    remainingSeconds: summary.remainingSeconds,
    hoursUsed: Math.round((summary.usedSeconds / 3600) * 100) / 100,
    hoursIncluded: Math.round((summary.allowanceSeconds / 3600) * 100) / 100,
    cycleStart: start.toISOString(),
    cycleEnd: end.toISOString(),
    warning: summary.warning,
    canStartSession: canGoLive(s.state) && canStartSession(summary),
  };
}

export async function subscriptionView(userId: string, now = new Date()): Promise<z.infer<typeof Subscription>> {
  const s = await getSubscription(userId);
  const usage = await usageFor(userId, now);
  const settings = await pricingSettings();
  const paidBefore = (await db().payment.count({ where: { userId, status: 'SUCCESS', kind: { not: 'UPDATE_PAYMENT' } } })) > 0;
  const inUse = await db().userBibleVersion.count({ where: { userId } });
  const versionsIncluded = s.state === 'TRIAL' || !s.plan ? settings.trialVersionCodes.length : (s.plan.bibleVersionLimit ?? (await db().bibleVersion.count({ where: { status: 'ACTIVE' } })));
  const pending = s.pendingPlanId ? await db().plan.findUnique({ where: { id: s.pendingPlanId } }) : null;
  return {
    status: toClientStatus(s.state, !paidBefore),
    state: s.state,
    plan: s.plan ? planIdFromCode(s.plan.code) : null,
    billing: billingFromInterval(s.interval),
    hoursUsed: usage.hoursUsed,
    hoursIncluded: usage.hoursIncluded,
    versionsIncluded,
    versionsInUse: Math.max(1, inUse),
    trialEndsAt: s.trialEndsAt?.toISOString() ?? null,
    trialDaysLeft: s.state === 'TRIAL' && s.trialEndsAt ? Math.max(0, Math.ceil((s.trialEndsAt.getTime() - now.getTime()) / 86_400_000)) : null,
    renewsAt: s.state === 'ACTIVE' ? (s.currentPeriodEnd?.toISOString() ?? null) : null,
    graceUntil: s.graceUntil?.toISOString() ?? null,
    cycleResetsAt: usage.cycleEnd,
    paymentMethod: s.cardLast4 ? `${(s.cardBrand ?? 'Card').replace(/^\w/, (c) => c.toUpperCase())} •••• ${s.cardLast4}` : null,
    autoRenew: s.state === 'ACTIVE',
    price: s.priceMinor && s.currency ? formatMoney(s.priceMinor, s.currency) : null,
    pendingPlan: pending ? planIdFromCode(pending.code) : null,
  };
}

/** Latest published Terms (and Privacy) and whether this user must accept them. */
export async function termsStatus(userId: string): Promise<z.infer<typeof TermsStatus>> {
  const terms = await db().legalVersion.findFirst({ where: { state: 'PUBLISHED', document: { type: 'TERMS' } }, orderBy: { version: 'desc' } });
  if (!terms) return { version: '0', effectiveAt: new Date(0).toISOString(), changes: [], mustAccept: false };
  const accepted = await db().userTermsAcceptance.findUnique({ where: { userId_legalVersionId: { userId, legalVersionId: terms.id } } });
  const user = await db().user.findUniqueOrThrow({ where: { id: userId }, select: { termsVersion: true } });
  const mustAccept = !accepted && terms.askToAccept && (user.termsVersion ?? 0) < terms.version && terms.effectiveDate <= new Date(Date.now() + 30 * 86_400_000);
  return { version: String(terms.version), effectiveAt: terms.effectiveDate.toISOString(), changes: terms.changes, mustAccept };
}

/** Apply a subscription state transition with audit. */
export async function applyTransition(
  tx: Tx,
  sub: SubRow,
  event: SubEvent,
  data: Prisma.SubscriptionUpdateInput,
  actor: Pick<AuditInput, 'actorType' | 'actorId' | 'actorLabel'>,
) {
  const to: SubState = transition(sub.state, event);
  const updated = await tx.subscription.update({ where: { id: sub.id }, data: { ...data, state: to } });
  await auditTx(tx, {
    ...actor,
    action: `subscription.${event.toLowerCase()}`,
    targetType: 'Subscription',
    targetId: sub.id,
    before: { state: sub.state },
    after: { state: to },
  });
  return updated;
}

export async function newAccountReference(): Promise<string> {
  const { randomCode } = await import('../lib/crypto.js');
  for (let i = 0; i < 5; i++) {
    const ref = `VF-${randomCode(6)}`;
    if (!(await db().user.findUnique({ where: { reference: ref } }))) return ref;
  }
  throw new Error('Could not allocate an account reference');
}
