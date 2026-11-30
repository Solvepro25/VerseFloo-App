/** Billing routes: overview, checkout, verification, receipts, plan changes, Paystack webhook. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env } from '../config/env.js';
import { MockPayments, payments } from '../integrations/payments/index.js';
import { audit } from '../lib/audit.js';
import { sha256 } from '../lib/crypto.js';
import { db } from '../lib/db.js';
import { errors } from '../lib/errors.js';
import { formatMoney } from '../lib/money.js';
import { route } from '../http/route.js';
import { Billing, CheckoutResponse, PaymentStatus, PlanId, Receipt, Subscription } from '../http/schemas.js';
import { applyTransition, subscriptionView } from '../services/accounts.js';
import { startCardUpdate, startCheckout, verifyAndApply } from '../services/billing.js';
import { currentPrice, intervalFromBilling, planCodeFromId } from '../services/pricing.js';
import { storage } from '../integrations/storage/index.js';
import { recordSystemError } from '../services/system.js';
import type { PriceSnapshot } from '../domain/pricing.js';

const CheckoutBody = z.object({ plan: PlanId, billing: Billing });
const ChangePlanResponse = z.object({ reference: z.string().nullable(), authorizationUrl: z.string().nullable(), scheduledFor: z.string().nullable() });

export async function handlePaystackEvent(rawBody: Buffer, signature: string | undefined): Promise<{ status: number; body: unknown }> {
  const valid = payments().verifySignature(rawBody, signature);
  let event: { event?: string; data?: { id?: number | string; reference?: string } };
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return { status: 400, body: { error: { code: 'validation', message: 'Invalid JSON' } } };
  }
  const name = event.event ?? 'unknown';
  const reference = event.data?.reference ?? null;
  const eventKey = `paystack:${name}:${event.data?.id ?? reference ?? sha256(rawBody).slice(0, 16)}`;
  if (!valid) {
    await recordSystemError('webhooks', 'paystack-bad-signature', 'Rejected a Paystack webhook with an invalid signature');
    return { status: 401, body: { error: { code: 'unauthenticated', message: 'Invalid signature' } } };
  }
  const existing = await db().webhookEvent.findUnique({ where: { eventKey } });
  if (existing?.processedAt) return { status: 200, body: { ok: true, duplicate: true } };
  const row = existing ?? (await db().webhookEvent.create({ data: { provider: 'paystack', eventKey, event: name, reference, signatureValid: true } }));
  try {
    if (reference && (name === 'charge.success' || name === 'charge.failed')) {
      const payment = await db().payment.findUnique({ where: { reference } });
      if (payment) await verifyAndApply(reference, 'webhook'); // re-verifies with Paystack; never trusts the payload
    } else if (reference && name === 'refund.processed') {
      await db().payment.updateMany({ where: { reference }, data: { status: 'REFUNDED', refundStatus: 'processed', refundedAt: new Date() } });
    }
    await db().webhookEvent.update({ where: { id: row.id }, data: { processedAt: new Date(), error: null } });
    return { status: 200, body: { ok: true } };
  } catch (e) {
    await db().webhookEvent.update({ where: { id: row.id }, data: { error: e instanceof Error ? e.message.slice(0, 300) : 'failed' } });
    await recordSystemError('webhooks', 'paystack-processing', e instanceof Error ? e.message : 'failed');
    return { status: 500, body: { error: { code: 'internal', message: 'Processing failed; Paystack will retry' } } };
  }
}

async function paymentStatusView(reference: string, userId: string) {
  const p = await db().payment.findUnique({ where: { reference } });
  if (!p || p.userId !== userId) throw errors.notFound('Payment');
  const snap = p.priceSnapshot as unknown as PriceSnapshot;
  const sub = await db().subscription.findUnique({ where: { userId } });
  return {
    reference: p.reference,
    status: p.status === 'SUCCESS' || p.status === 'REFUNDED' ? ('success' as const) : p.status === 'PENDING' ? ('pending' as const) : ('failed' as const),
    planLabel: `${snap.planName ?? p.planCode} (${p.interval === 'ANNUAL' ? 'annual' : 'monthly'})`,
    amount: formatMoney(p.amountMinor, p.currency),
    nextRenewal: p.status === 'SUCCESS' ? (sub?.currentPeriodEnd?.toISOString() ?? null) : null,
  };
}

export function billingRoutes(app: FastifyInstance) {
  route(app, { method: 'GET', url: '/v1/billing/overview', auth: 'user', tags: ['billing'], summary: 'Subscription, plan, usage and payment method', response: Subscription }, async ({ user }) => subscriptionView(user.id));

  route(app, { method: 'POST', url: '/v1/billing/checkout', auth: 'user', tags: ['billing'], summary: 'Start Paystack checkout at the published DB price', body: CheckoutBody, response: CheckoutResponse, rateLimit: { max: 10, timeWindow: '1 minute' } }, async ({ user, body }) => {
    const r = await startCheckout(user.id, body.plan, intervalFromBilling(body.billing), 'CHECKOUT');
    await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'billing.checkout_started', targetType: 'Payment', targetId: r.reference, after: { plan: body.plan, billing: body.billing } });
    return r;
  });

  route(app, { method: 'GET', url: '/v1/billing/payments/:reference', auth: 'user', tags: ['billing'], summary: 'Payment status (verified server-side with Paystack)', params: z.object({ reference: z.string().max(40) }), response: PaymentStatus }, async ({ user, params }) => {
    const p = await db().payment.findUnique({ where: { reference: params.reference } });
    if (!p || p.userId !== user.id) throw errors.notFound('Payment');
    if (p.status === 'PENDING') await verifyAndApply(p.reference, 'verify');
    return paymentStatusView(params.reference, user.id);
  });

  route(app, { method: 'GET', url: '/v1/billing/receipts', auth: 'user', tags: ['billing'], summary: 'Payment history and receipts', response: z.array(Receipt) }, async ({ user }) => {
    const list = await db().payment.findMany({ where: { userId: user.id, kind: { not: 'UPDATE_PAYMENT' }, status: { in: ['SUCCESS', 'REFUNDED', 'FAILED'] } }, orderBy: { createdAt: 'desc' }, include: { receipt: true }, take: 100 });
    return list.map((p) => ({
      id: p.receipt?.id ?? p.id,
      number: p.receipt?.number ?? p.reference,
      date: (p.paidAt ?? p.createdAt).toISOString(),
      plan: `${(p.priceSnapshot as unknown as PriceSnapshot).planName ?? p.planCode} (${p.interval === 'ANNUAL' ? 'annual' : 'monthly'})`,
      amount: formatMoney(p.amountMinor, p.currency),
      status: p.status === 'SUCCESS' ? ('paid' as const) : p.status === 'REFUNDED' ? ('refunded' as const) : ('failed' as const),
      downloadUrl: p.receipt?.storageKey ? `${env().API_URL}/v1/billing/receipts/${p.receipt.id}/download` : null,
    }));
  });

  route(app, { method: 'GET', url: '/v1/billing/receipts/:id/download', auth: 'user', tags: ['billing'], summary: 'Redirect to a short-lived signed receipt URL', params: z.object({ id: z.string() }) }, async ({ user, params, reply }) => {
    const r = await db().receipt.findUnique({ where: { id: params.id } });
    if (!r || r.userId !== user.id || !r.storageKey) throw errors.notFound('Receipt');
    const url = await storage().signedUrl(r.storageKey, 300, `${r.number}.pdf`);
    await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'storage.download', targetType: 'Receipt', targetId: r.id });
    return reply.redirect(url, 302);
  });

  route(app, { method: 'POST', url: '/v1/billing/change-plan', auth: 'user', tags: ['billing'], summary: 'Upgrade now (checkout) or schedule a downgrade for the next renewal', body: CheckoutBody, response: ChangePlanResponse }, async ({ user, body }) => {
    const sub = await db().subscription.findUniqueOrThrow({ where: { userId: user.id }, include: { plan: true } });
    const interval = intervalFromBilling(body.billing);
    const target = await db().plan.findUnique({ where: { code: planCodeFromId(body.plan) }, include: { prices: true } });
    if (!target) throw errors.validation('That plan is not available.');
    if (!currentPrice(target, interval)) throw errors.conflict('That price is not available yet.', { code: 'price_unavailable' });
    const isDowngrade = sub.state === 'ACTIVE' && sub.plan && target.talkMinutes < sub.plan.talkMinutes;
    if (isDowngrade && sub.currentPeriodEnd) {
      await db().subscription.update({ where: { id: sub.id }, data: { pendingPlanId: target.id, pendingInterval: interval } });
      await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'billing.downgrade_scheduled', targetType: 'Subscription', targetId: sub.id, after: { plan: target.code, interval } });
      return { reference: null, authorizationUrl: null, scheduledFor: sub.currentPeriodEnd.toISOString() };
    }
    const r = await startCheckout(user.id, body.plan, interval, 'CHANGE_PLAN');
    return { ...r, scheduledFor: null };
  });

  route(app, { method: 'POST', url: '/v1/billing/cancel', auth: 'user', tags: ['billing'], summary: 'Cancel at the end of the current period', response: Subscription }, async ({ user }) => {
    const sub = await db().subscription.findUniqueOrThrow({ where: { userId: user.id } });
    if (sub.state !== 'ACTIVE' && sub.state !== 'GRACE') throw errors.conflict('There is no active paid plan to cancel.');
    await db().$transaction((tx) => applyTransition(tx, sub, 'CANCEL_REQUESTED', {}, { actorType: 'USER', actorId: user.id, actorLabel: user.email }));
    return subscriptionView(user.id);
  });

  route(app, { method: 'POST', url: '/v1/billing/resume', auth: 'user', tags: ['billing'], summary: 'Undo a cancellation before the period ends', response: Subscription }, async ({ user }) => {
    const sub = await db().subscription.findUniqueOrThrow({ where: { userId: user.id } });
    if (sub.state !== 'CANCELLED_PENDING_END') throw errors.conflict('There is no cancellation to undo.');
    await db().$transaction((tx) => applyTransition(tx, sub, 'RESUME_REQUESTED', {}, { actorType: 'USER', actorId: user.id, actorLabel: user.email }));
    return subscriptionView(user.id);
  });

  route(app, { method: 'POST', url: '/v1/billing/update-payment', auth: 'user', tags: ['billing'], summary: 'Save a new card (small verification charge, refunded)', response: CheckoutResponse }, async ({ user }) => startCardUpdate(user.id));

  route(app, { method: 'POST', url: '/v1/billing/renew', auth: 'user', tags: ['billing'], summary: 'Renew an expired or grace-period plan (checkout at the current DB price)', response: CheckoutResponse }, async ({ user }) => {
    const sub = await db().subscription.findUniqueOrThrow({ where: { userId: user.id }, include: { plan: true } });
    if (!sub.plan) throw errors.conflict('Choose a plan first.');
    return startCheckout(user.id, sub.plan.code.toLowerCase(), sub.interval, 'RENEWAL');
  });

  // Paystack webhook: signature verified against the raw body; idempotent by event key.
  app.post('/v1/billing/webhooks/paystack', { schema: { tags: ['billing'], summary: 'Paystack webhook (x-paystack-signature, HMAC-SHA512 of the raw body)' }, config: { rateLimit: { max: 300, timeWindow: '1 minute' } } }, async (req, reply) => {
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const r = await handlePaystackEvent(raw, req.headers['x-paystack-signature'] as string | undefined);
    return reply.code(r.status).send(r.body);
  });

  // Development only: mock Paystack checkout page.
  if (env().NODE_ENV !== 'production' && env().PAYSTACK_MODE === 'mock') {
    app.get('/v1/dev/paystack/checkout/:reference', { schema: { hide: true } }, async (req, reply) => {
      const { reference } = req.params as { reference: string };
      const p = await db().payment.findUnique({ where: { reference } });
      if (!p) return reply.code(404).send('Unknown reference');
      reply.header('content-type', 'text/html; charset=utf-8');
      // the approve/decline forms redirect back to the customer app (CSP form-action also covers redirects)
      reply.header('content-security-policy', `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${env().PUBLIC_CUSTOMER_APP_URL}`);
      return `<!doctype html><meta name=viewport content="width=device-width"><title>Mock Paystack checkout</title>
<body style="font-family:system-ui;max-width:420px;margin:40px auto;padding:0 16px">
<p style="background:#FFF4D6;padding:8px 12px;border-radius:8px">Development mock. No real payment is taken.</p>
<h1>Pay ${formatMoney(p.amountMinor, p.currency)}</h1><p>Reference ${p.reference}</p>
<form method=post action="/v1/dev/paystack/checkout/${encodeURIComponent(reference)}?outcome=success"><button style="padding:12px 20px">Approve (mock)</button></form><br>
<form method=post action="/v1/dev/paystack/checkout/${encodeURIComponent(reference)}?outcome=failed"><button style="padding:12px 20px">Decline (mock)</button></form></body>`;
    });
    app.post('/v1/dev/paystack/checkout/:reference', { schema: { hide: true } }, async (req, reply) => {
      const { reference } = req.params as { reference: string };
      const outcome = (req.query as { outcome?: string }).outcome === 'failed' ? 'failed' : 'success';
      const mock = payments();
      if (!(mock instanceof MockPayments)) return reply.code(404).send();
      const tx = mock.complete(reference, outcome);
      const body = Buffer.from(JSON.stringify({ event: outcome === 'success' ? 'charge.success' : 'charge.failed', data: { id: tx.providerRef, reference, amount: tx.amountMinor, currency: tx.currency } }));
      await handlePaystackEvent(body, mock.sign(body));
      const p = await db().payment.findUnique({ where: { reference } });
      const dest = p?.kind === 'UPDATE_PAYMENT' ? `/billing?updated=${reference}` : `/payment-result?reference=${encodeURIComponent(reference)}`;
      return reply.redirect(`${env().PUBLIC_CUSTOMER_APP_URL}${dest}`, 303);
    });
  }
}
