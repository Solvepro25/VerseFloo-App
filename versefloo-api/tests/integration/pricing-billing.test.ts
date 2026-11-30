/**
 * Must-pass assertions (1)–(5): unpriced plan cannot be checked out; SUPER sets Starter prices;
 * public pricing shows DB prices; checkout uses the DB price; a price change never rewrites past
 * payments. Plus webhook signature, idempotency, amount mismatch, SUPPORT restrictions, history, audit.
 */
import { expect, it } from 'vitest';
import { MockPayments, payments } from '../../src/integrations/payments/index.js';
import { verifyChain } from '../../src/lib/audit.js';
import { db } from '../../src/lib/db.js';
import { adminClient, describeDb, getApp, json, signup } from '../helpers.js';

type Pricing = { plans: Array<{ id: string; name: string; active: boolean; hours: string; versions: string; monthly: string; annual: string; currency: string; published: boolean }>; billing: Record<string, string>; devices: Record<string, string>; trial: Record<string, unknown> };

const editable = (p: Pricing) => ({
  plans: p.plans.map(({ id, name, active, hours, versions, monthly, annual, currency }) => ({ id, name, active, hours, versions, monthly, annual, currency, published: true })),
  billing: p.billing,
  devices: p.devices,
  trial: p.trial,
});

describeDb('configurable pricing and Paystack billing', () => {
  it('runs the full pricing and payment flow', async () => {
    // start from an unpriced Starter (the test DB is not wiped between runs)
    await db().planPrice.updateMany({ where: { plan: { code: { in: ['STARTER', 'GROWTH'] } } }, data: { published: false } });
    // (1) unpriced plan cannot be checked out
    const { client: church, user } = await signup();
    const unpriced = await church.req('POST', '/v1/billing/checkout', { plan: 'starter', billing: 'monthly' });
    expect(unpriced.statusCode).toBe(409);
    expect(json<{ error: { code: string } }>(unpriced).error.code).toBe('price_unavailable');
    const pub0 = json<Array<{ id: string; monthlyPrice: string | null; available: { monthly: boolean } }>>(await church.req('GET', '/v1/public/plans'));
    expect(pub0.find((p) => p.id === 'starter')).toMatchObject({ monthlyPrice: null, available: { monthly: false } });

    // SUPPORT can never change prices
    const support = await adminClient('SUPPORT');
    expect((await support.client.req('GET', '/v1/admin/pricing')).statusCode).toBe(403);

    // (2) SUPER sets Starter monthly and annual prices
    const sup = await adminClient('SUPER');
    const current = json<Pricing>(await sup.client.req('GET', '/v1/admin/pricing'));
    const body = editable(current);
    const starter = body.plans.find((p) => p.id === 'starter')!;
    starter.monthly = '19.50';
    starter.annual = '195.00';
    const historyBefore = await db().pricingHistory.count({ where: { plan: { code: 'STARTER' }, change: { startsWith: 'price.' } } });
    const saved = await sup.client.req('PUT', '/v1/admin/pricing', body);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(json<Pricing>(saved).plans.find((p) => p.id === 'starter')).toMatchObject({ monthly: '19.50', annual: '195.00' });
    expect(await db().pricingHistory.count({ where: { plan: { code: 'STARTER' }, change: { startsWith: 'price.' } } })).toBe(historyBefore + 2);
    expect(await db().auditLog.count({ where: { action: 'pricing.updated', actorId: sup.admin.id } })).toBe(1);

    // invalid price is rejected and nothing is saved
    const bad = editable(json<Pricing>(saved));
    bad.plans[0]!.monthly = 'abc';
    expect((await sup.client.req('PUT', '/v1/admin/pricing', bad)).statusCode).toBe(422);

    // (3) public pricing shows the DB price
    const pub = json<Array<{ id: string; monthlyPrice: string; annualPrice: string; monthlyAmountMinor: number }>>(await church.req('GET', '/v1/public/plans'));
    expect(pub.find((p) => p.id === 'starter')).toMatchObject({ monthlyPrice: '$19.50', annualPrice: '$195.00', monthlyAmountMinor: 1950 });
    expect(pub.find((p) => p.id === 'growth')).toMatchObject({ monthlyPrice: null }); // still unpriced

    // (4) checkout uses the DB price, computed server-side
    const co = await church.req('POST', '/v1/billing/checkout', { plan: 'starter', billing: 'monthly', amount: 1 } as never);
    expect(co.statusCode).toBe(200);
    const { reference, authorizationUrl } = json<{ reference: string; authorizationUrl: string }>(co);
    expect(authorizationUrl).toContain('/v1/dev/paystack/checkout/');
    const pay = await db().payment.findUniqueOrThrow({ where: { reference } });
    expect(pay.amountMinor).toBe(1950);
    expect((pay.priceSnapshot as { amountMinor: number }).amountMinor).toBe(1950);

    // still pending until Paystack confirms; the client callback is not trusted
    expect(json(await church.req('GET', `/v1/billing/payments/${reference}`))).toMatchObject({ status: 'pending' });

    // webhook with a bad signature is rejected
    const app = await getApp();
    const mock = payments() as MockPayments;
    mock.complete(reference, 'success');
    const raw = JSON.stringify({ event: 'charge.success', data: { id: Date.now(), reference } });
    const badSig = await app.inject({ method: 'POST', url: '/v1/billing/webhooks/paystack', payload: raw, headers: { 'content-type': 'application/json', 'x-paystack-signature': 'nope' } });
    expect(badSig.statusCode).toBe(401);
    // valid signature → independently verified → subscription ACTIVE
    const ok = await app.inject({ method: 'POST', url: '/v1/billing/webhooks/paystack', payload: raw, headers: { 'content-type': 'application/json', 'x-paystack-signature': mock.sign(raw) } });
    expect(ok.statusCode).toBe(200);
    const dup = await app.inject({ method: 'POST', url: '/v1/billing/webhooks/paystack', payload: raw, headers: { 'content-type': 'application/json', 'x-paystack-signature': mock.sign(raw) } });
    expect(json(dup)).toMatchObject({ duplicate: true }); // idempotent
    const sub = await db().subscription.findUniqueOrThrow({ where: { userId: user.id } });
    expect(sub).toMatchObject({ state: 'ACTIVE', priceMinor: 1950, currency: 'USD' });
    expect(json(await church.req('GET', `/v1/billing/payments/${reference}`))).toMatchObject({ status: 'success', amount: '$19.50' });

    // (5) a later price change does not rewrite past payments or the agreed price
    const again = editable(json<Pricing>(await sup.client.req('GET', '/v1/admin/pricing')));
    again.plans.find((p) => p.id === 'starter')!.monthly = '24.00';
    expect((await sup.client.req('PUT', '/v1/admin/pricing', again)).statusCode).toBe(200);
    expect((await db().payment.findUniqueOrThrow({ where: { reference } })).amountMinor).toBe(1950);
    expect((await db().subscription.findUniqueOrThrow({ where: { userId: user.id } })).priceMinor).toBe(1950);
    const second = await signup();
    const co2 = json<{ reference: string }>(await second.client.req('POST', '/v1/billing/checkout', { plan: 'starter', billing: 'monthly' }));
    expect((await db().payment.findUniqueOrThrow({ where: { reference: co2.reference } })).amountMinor).toBe(2400);

    // amount mismatch from the provider is never accepted
    mock.complete(co2.reference, 'success', 100);
    expect(json(await second.client.req('GET', `/v1/billing/payments/${co2.reference}`))).toMatchObject({ status: 'failed' });
    expect((await db().subscription.findUniqueOrThrow({ where: { userId: second.user.id } })).state).toBe('TRIAL');

    // cancel at period end, then resume
    expect(json(await church.req('POST', '/v1/billing/cancel'))).toMatchObject({ state: 'CANCELLED_PENDING_END' });
    expect(json(await church.req('POST', '/v1/billing/resume'))).toMatchObject({ state: 'ACTIVE' });

    // history is visible to SUPER
    const hist = json<Array<{ change: string }>>(await sup.client.req('GET', '/v1/admin/pricing/history'));
    expect(hist.filter((h) => h.change === 'price.monthly').length).toBeGreaterThanOrEqual(2);

    // SUPPORT can view payments but cannot override
    expect((await support.client.req('GET', '/v1/admin/payments')).statusCode).toBe(200);
    expect((await support.client.req('POST', `/v1/admin/payments/${co2.reference}/override`, { reason: 'checked in dashboard', checkedInPaystack: true })).statusCode).toBe(403);

    // the audit chain still verifies
    expect((await verifyChain()).ok).toBe(true);
  });
});
