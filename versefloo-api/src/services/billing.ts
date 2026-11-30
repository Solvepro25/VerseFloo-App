/**
 * Billing. Server-side flow: plan + interval → published DB price → validate → amount computed here →
 * price snapshot stored on Payment → Paystack transaction initialised → browser opens Paystack
 * Checkout → we verify with Paystack ourselves (webhook and/or verify call) before changing the
 * subscription. Client callbacks and client-sent amounts are never trusted.
 */
import type { BillingInterval, Payment, PaymentKind, Prisma } from '@prisma/client';
import { env } from '../config/env.js';
import { snapshot, type PriceSnapshot } from '../domain/pricing.js';
import { addInterval, canTransition } from '../domain/subscription.js';
import { emails } from '../integrations/email/templates.js';
import { payments } from '../integrations/payments/index.js';
import { reportError } from '../integrations/errors/index.js';
import { auditTx } from '../lib/audit.js';
import { encrypt, randomCode } from '../lib/crypto.js';
import { db } from '../lib/db.js';
import { AppError, errors } from '../lib/errors.js';
import { formatMoney } from '../lib/money.js';
import { enqueue } from '../jobs/queue.js';
import { applyTransition } from './accounts.js';
import { sendEmail } from './notify.js';
import { currentPrice, planCodeFromId, pricingSettings } from './pricing.js';
import { recordSystemError } from './system.js';

export const newReference = () => `VF-${randomCode(10)}`;

/** Amount used to verify a new card (refunded right after). Not a subscription price. */
const CARD_CHECK_MINOR = 100;

export async function startCheckout(userId: string, planId: string, interval: BillingInterval, kind: PaymentKind = 'CHECKOUT') {
  const user = await db().user.findUniqueOrThrow({ where: { id: userId }, include: { subscription: true } });
  if (user.status !== 'ACTIVE') throw errors.forbidden('This account cannot make payments.');
  if (user.subscription?.state === 'PAUSED') throw errors.conflict('This account is paused. Please contact support.');
  const plan = await db().plan.findUnique({ where: { code: planCodeFromId(planId) }, include: { prices: true } });
  if (!plan || plan.status !== 'ACTIVE') throw errors.validation('That plan is not available.');
  const price = currentPrice(plan, interval);
  if (!price) {
    throw new AppError('price_unavailable', `The ${plan.name} ${interval === 'ANNUAL' ? 'annual' : 'monthly'} price is not available yet. Please choose another option or contact support.`);
  }
  const snap = snapshot(plan, price);
  const reference = newReference();
  await db().payment.create({
    data: {
      reference,
      userId,
      planCode: plan.code,
      interval,
      kind,
      amountMinor: price.amountMinor,
      currency: price.currency,
      priceSnapshot: snap as unknown as Prisma.InputJsonValue,
    },
  });
  try {
    const init = await payments().initialize({
      email: user.email,
      amountMinor: price.amountMinor,
      currency: price.currency,
      reference,
      callbackUrl: `${env().PUBLIC_CUSTOMER_APP_URL}/payment-result?reference=${encodeURIComponent(reference)}`,
      metadata: { userId, planCode: plan.code, interval, kind, account: user.reference },
    });
    return { reference, authorizationUrl: init.authorizationUrl };
  } catch (e) {
    await db().payment.update({ where: { reference }, data: { status: 'FAILED', failureReason: 'initialise failed' } });
    reportError(e, { area: 'paystack-init' });
    throw new AppError('provider_unavailable', 'Payment could not be started. Please try again shortly.');
  }
}

/** Card update: a small verification charge that is refunded once the new card is saved. */
export async function startCardUpdate(userId: string) {
  const user = await db().user.findUniqueOrThrow({ where: { id: userId }, include: { subscription: true } });
  const sub = user.subscription;
  if (!sub?.planId) throw errors.conflict('There is no paid plan to update.');
  const currency = sub.currency ?? (await pricingSettings()).currency;
  const reference = newReference();
  await db().payment.create({
    data: {
      reference,
      userId,
      planCode: 'CARD_CHECK',
      interval: sub.interval,
      kind: 'UPDATE_PAYMENT',
      amountMinor: CARD_CHECK_MINOR,
      currency,
      priceSnapshot: { purpose: 'card-verification', refunded: true, amountMinor: CARD_CHECK_MINOR, currency },
    },
  });
  const init = await payments().initialize({
    email: user.email,
    amountMinor: CARD_CHECK_MINOR,
    currency,
    reference,
    callbackUrl: `${env().PUBLIC_CUSTOMER_APP_URL}/billing?updated=${encodeURIComponent(reference)}`,
    metadata: { userId, kind: 'UPDATE_PAYMENT' },
  });
  return { reference, authorizationUrl: init.authorizationUrl };
}

export type VerifySource = 'webhook' | 'verify' | 'reconcile' | 'renewal';

/**
 * Verify a payment with Paystack and apply it exactly once. Safe to call repeatedly (webhook retries,
 * client polling, reconciliation).
 */
export async function verifyAndApply(reference: string, source: VerifySource): Promise<Payment> {
  const payment = await db().payment.findUnique({ where: { reference } });
  if (!payment) throw errors.notFound('Payment');
  if (payment.status !== 'PENDING') return payment;
  let v;
  try {
    v = await payments().verify(reference);
  } catch (e) {
    reportError(e, { area: 'paystack-verify' });
    return payment; // stay pending; reconciliation retries
  }
  if (v.status === 'pending') return payment;
  if (v.status !== 'success') {
    const failed = await db().payment.updateMany({ where: { id: payment.id, status: 'PENDING' }, data: { status: v.status === 'abandoned' ? 'ABANDONED' : 'FAILED', failureReason: v.gatewayResponse ?? v.status, verifiedAt: new Date(), verifiedBy: source } });
    if (failed.count && payment.userId && v.status === 'failed') {
      const u = await db().user.findUnique({ where: { id: payment.userId } });
      if (u) await sendEmail(u.email, emails.paymentFailed((payment.priceSnapshot as PriceSnapshot).planName ?? payment.planCode), 'payment-failed');
    }
    return db().payment.findUniqueOrThrow({ where: { id: payment.id } });
  }
  // amount and currency must match what WE asked for
  if (v.amountMinor !== payment.amountMinor || v.currency.toUpperCase() !== payment.currency.toUpperCase()) {
    await db().payment.update({ where: { id: payment.id }, data: { status: 'FAILED', failureReason: `amount mismatch: paid ${v.amountMinor} ${v.currency}, expected ${payment.amountMinor} ${payment.currency}`, verifiedAt: new Date(), verifiedBy: source } });
    await recordSystemError('payments', 'amount-mismatch', `Payment ${reference} amount mismatch`);
    return db().payment.findUniqueOrThrow({ where: { id: payment.id } });
  }
  return applySuccess(payment, { paidAt: v.paidAt ?? new Date(), channel: v.channel, providerRef: v.providerRef, authorization: v.authorization, customerCode: v.customerCode }, source);
}

type SuccessInfo = {
  paidAt: Date;
  channel: string | null;
  providerRef: string | null;
  authorization: { code: string; brand: string | null; last4: string | null; reusable: boolean } | null;
  customerCode: string | null;
};

/** Mark paid and update the subscription in one transaction (idempotent on PENDING). */
export async function applySuccess(payment: Payment, info: SuccessInfo, source: string, actor?: { id: string; label: string }) {
  const result = await db().$transaction(async (tx) => {
    const claimed = await tx.payment.updateMany({
      where: { id: payment.id, status: 'PENDING' },
      data: { status: 'SUCCESS', paidAt: info.paidAt, channel: info.channel, providerRef: info.providerRef, verifiedAt: new Date(), verifiedBy: source },
    });
    if (claimed.count === 0) return null; // already applied by a concurrent call
    if (!payment.userId) return null;
    const sub = await tx.subscription.findUniqueOrThrow({ where: { userId: payment.userId } });
    const card =
      info.authorization?.reusable
        ? { authorizationEnc: encrypt(info.authorization.code), cardBrand: info.authorization.brand, cardLast4: info.authorization.last4 }
        : {};
    if (payment.kind === 'UPDATE_PAYMENT') {
      await tx.subscription.update({ where: { id: sub.id }, data: { ...card, ...(info.customerCode ? { paystackCustomerCode: info.customerCode } : {}) } });
      await auditTx(tx, { actorType: 'USER', actorId: payment.userId, actorLabel: 'customer', action: 'billing.card_updated', targetType: 'Subscription', targetId: sub.id });
      return { sub, card: true };
    }
    const snap = payment.priceSnapshot as unknown as PriceSnapshot;
    const plan = await tx.plan.findUniqueOrThrow({ where: { code: snap.planCode } });
    // renewal extends from the current period end; anything else starts now
    const start = payment.kind === 'RENEWAL' && sub.currentPeriodEnd && sub.currentPeriodEnd > info.paidAt ? sub.currentPeriodEnd : info.paidAt;
    const end = addInterval(start, payment.interval);
    const data: Prisma.SubscriptionUpdateInput = {
      plan: { connect: { id: plan.id } },
      interval: payment.interval,
      priceMinor: payment.amountMinor,
      currency: payment.currency,
      currentPeriodStart: start,
      currentPeriodEnd: end,
      graceUntil: null,
      pendingPlanId: null,
      pendingInterval: null,
      ...card,
      ...(info.customerCode ? { paystackCustomerCode: info.customerCode } : {}),
    };
    const actorInfo = actor ? { actorType: 'ADMIN' as const, actorId: actor.id, actorLabel: actor.label } : { actorType: 'SYSTEM' as const, actorId: null, actorLabel: `payment:${source}` };
    if (canTransition(sub.state, 'PAYMENT_SUCCEEDED')) await applyTransition(tx, sub, 'PAYMENT_SUCCEEDED', data, actorInfo);
    else await tx.subscription.update({ where: { id: sub.id }, data });
    await auditTx(tx, { ...actorInfo, action: 'payment.verified', targetType: 'Payment', targetId: payment.id, after: { reference: payment.reference, amountMinor: payment.amountMinor, currency: payment.currency, source } });
    return { sub, end, planName: plan.name, card: false };
  });
  const fresh = await db().payment.findUniqueOrThrow({ where: { id: payment.id } });
  if (result && payment.userId) {
    if (payment.kind === 'UPDATE_PAYMENT') {
      await payments()
        .refund(payment.reference)
        .then(() => db().payment.update({ where: { id: payment.id }, data: { refundStatus: 'processed', refundedAt: new Date(), status: 'REFUNDED' } }))
        .catch((e) => reportError(e, { area: 'card-check-refund' }));
    } else {
      await enqueue('receipt-pdf', { paymentId: payment.id }, { jobId: `receipt-${payment.id}` });
      const u = await db().user.findUnique({ where: { id: payment.userId } });
      if (u && 'planName' in result) {
        await sendEmail(u.email, emails.paymentConfirmed(`${result.planName} (${payment.interval === 'ANNUAL' ? 'annual' : 'monthly'})`, formatMoney(payment.amountMinor, payment.currency), result.end?.toISOString().slice(0, 10) ?? null), 'payment-confirmed');
      }
    }
  }
  return fresh;
}

/** Renewal by charging the saved authorisation at the subscription's agreed price (never repriced). */
export async function chargeRenewal(subscriptionId: string) {
  const sub = await db().subscription.findUnique({ where: { id: subscriptionId }, include: { user: true, plan: true } });
  if (!sub || sub.state !== 'ACTIVE' || !sub.plan || !sub.authorizationEnc || !sub.priceMinor || !sub.currency) return null;
  // a scheduled downgrade/upgrade applies at renewal with that plan's current published price
  let plan = sub.plan;
  let interval = sub.interval;
  let amountMinor = sub.priceMinor;
  let currency = sub.currency;
  let priceId = 'agreed';
  if (sub.pendingPlanId) {
    const next = await db().plan.findUnique({ where: { id: sub.pendingPlanId }, include: { prices: true } });
    const nextInterval = sub.pendingInterval ?? sub.interval;
    const p = next ? currentPrice(next, nextInterval) : null;
    if (next && p) {
      plan = next;
      interval = nextInterval;
      amountMinor = p.amountMinor;
      currency = p.currency;
      priceId = p.id;
    }
  }
  const reference = newReference();
  const snap: PriceSnapshot = { planCode: plan.code, planName: plan.name, interval, amountMinor, currency, priceId, talkMinutes: plan.talkMinutes, bibleVersionLimit: plan.bibleVersionLimit, capturedAt: new Date().toISOString() };
  const payment = await db().payment.create({ data: { reference, userId: sub.userId, planCode: plan.code, interval, kind: 'RENEWAL', amountMinor, currency, priceSnapshot: snap as unknown as Prisma.InputJsonValue } });
  const { decrypt } = await import('../lib/crypto.js');
  try {
    const v = await payments().chargeAuthorization({ email: sub.user.email, amountMinor, currency, reference, authorizationCode: decrypt(sub.authorizationEnc), metadata: { userId: sub.userId, kind: 'RENEWAL' } });
    if (v.status === 'success' && v.amountMinor === amountMinor) return applySuccess(payment, { paidAt: v.paidAt ?? new Date(), channel: v.channel, providerRef: v.providerRef, authorization: v.authorization, customerCode: v.customerCode }, 'renewal');
    if (v.status === 'pending') return payment; // webhook will settle it
    await db().payment.update({ where: { id: payment.id }, data: { status: 'FAILED', failureReason: v.gatewayResponse ?? v.status } });
  } catch (e) {
    await db().payment.update({ where: { id: payment.id }, data: { status: 'FAILED', failureReason: e instanceof Error ? e.message.slice(0, 200) : 'charge failed' } });
  }
  await sendEmail(sub.user.email, emails.paymentFailed(plan.name), 'payment-failed');
  return null;
}

export async function graceDaysSetting(): Promise<number> {
  return (await pricingSettings()).graceDays;
}
