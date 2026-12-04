/** Admin: overview, customers (list/search/filter/sort/paginate/CSV/detail/actions), payments. */
import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { permissionForCustomerAction, can } from '../../domain/permissions.js';
import type { PriceSnapshot } from '../../domain/pricing.js';
import { addInterval, canTransition } from '../../domain/subscription.js';
import { cycleBounds } from '../../domain/usage.js';
import { payments } from '../../integrations/payments/index.js';
import { toCsv } from '../../lib/csv.js';
import { db } from '../../lib/db.js';
import { AppError, errors } from '../../lib/errors.js';
import { formatMoney } from '../../lib/money.js';
import { route } from '../../http/route.js';
import { applyTransition, usageFor } from '../../services/accounts.js';
import { applySuccess, verifyAndApply } from '../../services/billing.js';
import { availability, resetDevices } from '../../services/devices.js';
import { revokeUserSessions } from '../../http/sessions.js';
import { channels, publish } from '../../realtime/bus.js';
import { revokeConnections } from '../obs/connections.js';
import { adminAudit, Kpi, ListQuery, relTime } from './common.js';

const Customer = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  location: z.string(),
  plan: z.string(),
  status: z.enum(['trial', 'active', 'expired', 'suspended']),
  state: z.string(),
  hoursUsed: z.number(),
  hoursIncluded: z.number(),
  lastActive: z.string(),
  renews: z.string(),
  device: z.string(),
  switchesLastYear: z.number().int(),
  reference: z.string(),
  createdAt: z.string(),
});

const AdminPayment = z.object({
  reference: z.string(),
  customer: z.string(),
  customerId: z.string().nullable(),
  plan: z.string(),
  amount: z.string(),
  amountMinor: z.number().int(),
  currency: z.string(),
  status: z.enum(['verified', 'failed', 'pending', 'refunded']),
  date: z.string(),
  paystackRef: z.string(),
  kind: z.string(),
  failureReason: z.string().nullable(),
  verifiedBy: z.string().nullable(),
});

const payStatus = (s: string) => (s === 'SUCCESS' ? ('verified' as const) : s === 'PENDING' ? ('pending' as const) : s === 'REFUNDED' ? ('refunded' as const) : ('failed' as const));

async function customerView(id: string) {
  const u = await db().user.findUniqueOrThrow({ where: { id }, include: { subscription: { include: { plan: true } }, devices: { where: { active: true } } } });
  const usage = await usageFor(id).catch(() => null);
  const s = u.subscription;
  const status = u.status === 'SUSPENDED' ? 'suspended' : s?.state === 'TRIAL' ? 'trial' : s && ['ACTIVE', 'GRACE', 'CANCELLED_PENDING_END'].includes(s.state) ? 'active' : 'expired';
  const avail = await availability(id).catch(() => null);
  return {
    id: u.id,
    name: u.churchName,
    email: u.email,
    location: `${u.city}, ${u.country}`,
    plan: s?.state === 'TRIAL' ? 'Trial' : (s?.plan?.name ?? 'None'),
    status: status as 'trial' | 'active' | 'expired' | 'suspended',
    state: s?.state ?? 'NONE',
    hoursUsed: usage?.hoursUsed ?? 0,
    hoursIncluded: usage?.hoursIncluded ?? 0,
    lastActive: relTime(u.lastActiveAt),
    renews: (s?.state === 'TRIAL' ? s.trialEndsAt : s?.currentPeriodEnd)?.toISOString().slice(0, 10) ?? '—',
    device: u.devices[0]?.label ?? 'No active device',
    switchesLastYear: avail?.switchesUsed ?? 0,
    reference: u.reference,
    createdAt: u.createdAt.toISOString(),
  };
}

function customerWhere(q: z.infer<typeof ListQuery>): Prisma.UserWhereInput {
  const where: Prisma.UserWhereInput = { status: { not: 'DELETED' } };
  if (q.q) where.OR = [{ churchName: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q, mode: 'insensitive' } }, { city: { contains: q.q, mode: 'insensitive' } }, { reference: { contains: q.q, mode: 'insensitive' } }];
  if (q.status === 'suspended') where.status = 'SUSPENDED';
  else if (q.status === 'trial') where.subscription = { state: 'TRIAL' };
  else if (q.status === 'active') where.subscription = { state: { in: ['ACTIVE', 'GRACE', 'CANCELLED_PENDING_END'] } };
  else if (q.status === 'expired') where.subscription = { state: { in: ['EXPIRED', 'PAUSED'] } };
  return where;
}

const CustomerAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('reset-device') }),
  z.object({ type: z.literal('extend'), days: z.number().int().min(1).max(365), reason: z.string().max(300).optional() }),
  z.object({ type: z.literal('grant-hours'), hours: z.number().min(0.5).max(500), reason: z.string().max(300).optional() }),
  z.object({ type: z.literal('grant-trial'), days: z.number().int().min(1).max(60) }),
  z.object({ type: z.literal('end-trial') }),
  z.object({ type: z.literal('suspend'), reason: z.string().trim().min(5, 'Give a reason (5 characters or more)').max(300) }),
  z.object({ type: z.literal('unsuspend') }),
]);

export function adminCustomerRoutes(app: FastifyInstance) {
  route(
    app,
    {
      method: 'GET',
      url: '/v1/admin/overview',
      auth: { admin: 'customers.view' },
      tags: ['admin'],
      summary: 'Subscriptions, verified revenue, trials, conversion, expiring, recent payments',
      response: z.object({
        kpis: z.array(Kpi),
        revenueWeekly: z.array(z.number()),
        tiers: z.array(z.object({ name: z.string(), count: z.number(), label: z.string() })),
        attention: z.array(z.object({ tone: z.enum(['warn', 'bad']), text: z.string(), href: z.string(), action: z.string() })),
        recentPayments: z.array(AdminPayment),
      }),
    },
    async () => {
      const now = new Date();
      const monthAgo = new Date(now.getTime() - 30 * 86_400_000);
      const [active, trials, expiringSoon, paid30, trialsEnded30, converted30, plans, failed, webhookErrors, pending, recent] = await Promise.all([
        db().subscription.count({ where: { state: { in: ['ACTIVE', 'GRACE', 'CANCELLED_PENDING_END'] } } }),
        db().subscription.count({ where: { state: 'TRIAL' } }),
        db().subscription.count({ where: { OR: [{ state: 'TRIAL', trialEndsAt: { lte: new Date(now.getTime() + 3 * 86_400_000) } }, { state: 'ACTIVE', currentPeriodEnd: { lte: new Date(now.getTime() + 7 * 86_400_000) } }] } }),
        db().payment.findMany({ where: { status: 'SUCCESS', paidAt: { gte: new Date(now.getTime() - 84 * 86_400_000) }, kind: { not: 'UPDATE_PAYMENT' } }, select: { amountMinor: true, currency: true, paidAt: true } }),
        db().subscription.count({ where: { trialEndsAt: { gte: monthAgo, lte: now } } }),
        db().payment.count({ where: { status: 'SUCCESS', kind: 'CHECKOUT', paidAt: { gte: monthAgo } } }),
        db().plan.findMany({ orderBy: { sortOrder: 'asc' }, include: { _count: { select: { subscriptions: { where: { state: { in: ['ACTIVE', 'GRACE', 'CANCELLED_PENDING_END'] } } } } } } }),
        db().payment.count({ where: { status: 'FAILED', createdAt: { gte: monthAgo } } }),
        db().webhookEvent.count({ where: { error: { not: null }, processedAt: null } }),
        db().takedownRequest.count({ where: { status: 'OPEN' } }),
        db().payment.findMany({ orderBy: { createdAt: 'desc' }, take: 8, include: { user: true } }),
      ]);
      const currency = paid30[0]?.currency ?? 'USD';
      const weekly = Array.from({ length: 12 }, (_, i) => {
        const end = now.getTime() - (11 - i) * 7 * 86_400_000;
        const start = end - 7 * 86_400_000;
        return paid30.filter((p) => p.paidAt && p.paidAt.getTime() > start && p.paidAt.getTime() <= end && p.currency === currency).reduce((n, p) => n + p.amountMinor, 0) / 100;
      });
      const revenue30 = paid30.filter((p) => p.paidAt && p.paidAt >= monthAgo && p.currency === currency).reduce((n, p) => n + p.amountMinor, 0);
      const conversion = trialsEnded30 ? Math.round((converted30 / trialsEnded30) * 100) : 0;
      const attention: Array<{ tone: 'warn' | 'bad'; text: string; href: string; action: string }> = [];
      if (failed) attention.push({ tone: 'bad', text: `${failed} failed payment${failed === 1 ? '' : 's'} in the last 30 days`, href: '/payments?status=failed', action: 'Review' });
      if (webhookErrors) attention.push({ tone: 'bad', text: `${webhookErrors} Paystack webhook${webhookErrors === 1 ? '' : 's'} failed to process`, href: '/health', action: 'Open health' });
      if (pending) attention.push({ tone: 'warn', text: `${pending} open takedown request${pending === 1 ? '' : 's'}`, href: '/takedowns', action: 'Review' });
      if (expiringSoon) attention.push({ tone: 'warn', text: `${expiringSoon} subscription${expiringSoon === 1 ? '' : 's'} or trial${expiringSoon === 1 ? '' : 's'} ending this week`, href: '/users?status=trial', action: 'View' });
      const recentPayments = recent.map((p) => ({
        reference: p.reference,
        customer: p.user?.churchName ?? 'Deleted account',
        customerId: p.userId,
        plan: `${(p.priceSnapshot as unknown as PriceSnapshot).planName ?? p.planCode} ${p.interval === 'ANNUAL' ? '(annual)' : '(monthly)'}`,
        amount: formatMoney(p.amountMinor, p.currency),
        amountMinor: p.amountMinor,
        currency: p.currency,
        status: payStatus(p.status),
        date: p.createdAt.toISOString(),
        paystackRef: p.providerRef ?? '—',
        kind: p.kind,
        failureReason: p.failureReason,
        verifiedBy: p.verifiedBy,
      }));
      return {
        kpis: [
          { label: 'Active subscriptions', value: String(active), note: 'paid plans', tone: 'neutral' as const },
          { label: 'Revenue (30 days)', value: formatMoney(revenue30, currency), note: 'verified with Paystack', tone: 'good' as const },
          { label: 'Trials running', value: String(trials), note: `${conversion}% trial conversion (30 days)`, tone: 'neutral' as const },
          { label: 'Ending this week', value: String(expiringSoon), note: 'trials and renewals', tone: expiringSoon ? ('warn' as const) : ('neutral' as const) },
        ],
        revenueWeekly: weekly,
        tiers: plans.map((p) => ({ name: p.name, count: p._count.subscriptions, label: `${p._count.subscriptions} church${p._count.subscriptions === 1 ? '' : 'es'}` })),
        attention,
        recentPayments,
      };
    },
  );

  route(app, { method: 'GET', url: '/v1/admin/customers', auth: { admin: 'customers.view' }, tags: ['admin'], summary: 'Customers: search, filter, sort, paginate', query: ListQuery, response: z.object({ items: z.array(Customer), total: z.number().int(), page: z.number().int(), pageSize: z.number().int() }) }, async ({ query }) => {
    const where = customerWhere(query);
    const orderBy: Prisma.UserOrderByWithRelationInput = query.sort === 'name' ? { churchName: query.dir } : query.sort === 'lastActive' ? { lastActiveAt: query.dir } : { createdAt: query.dir };
    const [rows, total] = await Promise.all([db().user.findMany({ where, orderBy, skip: (query.page - 1) * query.pageSize, take: query.pageSize, select: { id: true } }), db().user.count({ where })]);
    return { items: await Promise.all(rows.map((r) => customerView(r.id))), total, page: query.page, pageSize: query.pageSize };
  });

  route(app, { method: 'GET', url: '/v1/admin/customers/export', auth: { admin: 'customers.view' }, tags: ['admin'], summary: 'Customers CSV export', query: ListQuery }, async ({ query, reply, admin, req }) => {
    const users = await db().user.findMany({ where: customerWhere(query), orderBy: { createdAt: 'desc' }, take: 10_000, include: { subscription: { include: { plan: true } } } });
    await adminAudit(admin, req, 'customers.exported', 'User', null, undefined, { count: users.length });
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="versefloo-customers.csv"');
    return reply.send(
      toCsv(
        ['reference', 'church', 'email', 'city', 'country', 'status', 'subscription', 'plan', 'created', 'last_active'],
        users.map((u) => [u.reference, u.churchName, u.email, u.city, u.country, u.status, u.subscription?.state ?? '', u.subscription?.plan?.name ?? '', u.createdAt.toISOString(), u.lastActiveAt?.toISOString() ?? '']),
      ),
    );
  });

  route(
    app,
    {
      method: 'GET',
      url: '/v1/admin/customers/:id',
      auth: { admin: 'customers.view' },
      tags: ['admin'],
      summary: 'Customer details: account, subscription, devices, payments, usage',
      params: z.object({ id: z.string() }),
      response: Customer.extend({
        devices: z.array(z.object({ label: z.string(), active: z.boolean(), lastSeen: z.string() })),
        payments: z.array(AdminPayment),
        sessions: z.number().int(),
        licenceNumber: z.string().nullable(),
        suspendedReason: z.string().nullable(),
      }),
    },
    async ({ params }) => {
      const base = await customerView(params.id).catch(() => {
        throw errors.notFound('Customer');
      });
      const [devices, pays, sessions, u] = await Promise.all([
        db().device.findMany({ where: { userId: params.id }, orderBy: { lastSeenAt: 'desc' } }),
        db().payment.findMany({ where: { userId: params.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
        db().serviceSession.count({ where: { userId: params.id } }),
        db().user.findUniqueOrThrow({ where: { id: params.id } }),
      ]);
      return {
        ...base,
        devices: devices.map((d) => ({ label: d.label, active: d.active, lastSeen: d.lastSeenAt.toISOString() })),
        payments: pays.map((p) => ({ reference: p.reference, customer: base.name, customerId: p.userId, plan: p.planCode, amount: formatMoney(p.amountMinor, p.currency), amountMinor: p.amountMinor, currency: p.currency, status: payStatus(p.status), date: p.createdAt.toISOString(), paystackRef: p.providerRef ?? '—', kind: p.kind, failureReason: p.failureReason, verifiedBy: p.verifiedBy })),
        sessions,
        licenceNumber: u.musicLicenceNo,
        suspendedReason: u.suspendedReason,
      };
    },
  );

  route(app, { method: 'POST', url: '/v1/admin/customers/:id/actions', auth: { admin: 'customers.act' }, tags: ['admin'], summary: 'Reset device, extend, grant hours, grant/end trial, suspend/unsuspend', params: z.object({ id: z.string() }), body: CustomerAction, response: Customer }, async ({ admin, params, body, req }) => {
    if (!can(admin.role, permissionForCustomerAction(body.type))) throw errors.forbidden();
    const u = await db().user.findUnique({ where: { id: params.id }, include: { subscription: true } });
    if (!u || u.status === 'DELETED' || !u.subscription) throw errors.notFound('Customer');
    const sub = u.subscription;
    const actor = { actorType: 'ADMIN' as const, actorId: admin.id, actorLabel: admin.email };
    switch (body.type) {
      case 'reset-device':
        await resetDevices(u.id);
        break;
      case 'extend': {
        const ms = body.days * 86_400_000;
        await db().$transaction(async (tx) => {
          if (sub.state === 'TRIAL') await tx.subscription.update({ where: { id: sub.id }, data: { trialEndsAt: new Date((sub.trialEndsAt ?? new Date()).getTime() + ms) } });
          else if (sub.state === 'EXPIRED' || sub.state === 'GRACE') {
            const start = new Date();
            await applyTransition(tx, sub, 'ADMIN_EXTEND', { currentPeriodStart: sub.currentPeriodStart ?? start, currentPeriodEnd: new Date(start.getTime() + ms), graceUntil: null }, actor);
          } else await tx.subscription.update({ where: { id: sub.id }, data: { currentPeriodEnd: new Date((sub.currentPeriodEnd ?? new Date()).getTime() + ms) } });
        });
        break;
      }
      case 'grant-hours': {
        const { start } = cycleBounds(sub, new Date());
        await db().usageAdjustment.create({ data: { userId: u.id, seconds: Math.round(body.hours * 3600), reason: body.reason ?? 'admin grant', adminId: admin.id, cycleStart: start } });
        break;
      }
      case 'grant-trial': {
        if (!canTransition(sub.state, 'ADMIN_GRANT_TRIAL')) throw errors.conflict('A trial can only be granted to an expired or trial account.');
        await db().$transaction((tx) => applyTransition(tx, sub, 'ADMIN_GRANT_TRIAL', { trialStartedAt: new Date(), trialEndsAt: new Date(Date.now() + body.days * 86_400_000) }, actor));
        break;
      }
      case 'end-trial':
        if (sub.state !== 'TRIAL') throw errors.conflict('This account is not on a trial.');
        await db().$transaction((tx) => applyTransition(tx, sub, 'ADMIN_END_TRIAL', { trialEndsAt: new Date() }, actor));
        break;
      case 'suspend':
        await db().user.update({ where: { id: u.id }, data: { status: 'SUSPENDED', suspendedReason: body.reason } });
        await revokeUserSessions(u.id, 'suspended');
        await publish(channels.control(u.id), { type: 'force_logout', deviceId: null, reason: 'suspended' });
        await revokeConnections({ userId: u.id }, 'account-suspended', { actorType: 'ADMIN', actorId: admin.id, actorLabel: admin.email });
        break;
      case 'unsuspend':
        if (u.status !== 'SUSPENDED') throw errors.conflict('This account is not suspended.');
        await db().user.update({ where: { id: u.id }, data: { status: 'ACTIVE', suspendedReason: null } });
        break;
    }
    await adminAudit(admin, req, `customer.${body.type}`, 'User', u.id, { state: sub.state, status: u.status }, body);
    return customerView(u.id);
  });

  /* ───────────── payments ───────────── */

  const PaymentQuery = ListQuery.extend({ kind: z.string().optional() });
  const paymentWhere = (q: z.infer<typeof PaymentQuery>): Prisma.PaymentWhereInput => ({
    kind: { not: 'UPDATE_PAYMENT' },
    ...(q.status === 'failed' ? { status: { in: ['FAILED', 'ABANDONED'] } } : q.status === 'verified' ? { status: 'SUCCESS' } : q.status === 'pending' ? { status: 'PENDING' } : q.status === 'refunded' ? { status: 'REFUNDED' } : {}),
    ...(q.q ? { OR: [{ reference: { contains: q.q, mode: 'insensitive' } }, { user: { churchName: { contains: q.q, mode: 'insensitive' } } }, { user: { email: { contains: q.q, mode: 'insensitive' } } }] } : {}),
    ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
  });

  route(app, { method: 'GET', url: '/v1/admin/payments', auth: { admin: 'payments.view' }, tags: ['admin'], summary: 'Payments with verified totals, failures, refunds, webhook errors', query: PaymentQuery, response: z.object({ items: z.array(AdminPayment), kpis: z.array(Kpi), total: z.number().int(), webhookErrors: z.array(z.object({ id: z.string(), event: z.string(), reference: z.string().nullable(), error: z.string().nullable(), at: z.string() })) }) }, async ({ query }) => {
    const where = paymentWhere(query);
    const [rows, total, verified, failed, refunded, hooks] = await Promise.all([
      db().payment.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize, include: { user: true } }),
      db().payment.count({ where }),
      db().payment.groupBy({ by: ['currency'], where: { status: 'SUCCESS', kind: { not: 'UPDATE_PAYMENT' } }, _sum: { amountMinor: true }, _count: true }),
      db().payment.count({ where: { status: { in: ['FAILED', 'ABANDONED'] } } }),
      db().payment.count({ where: { status: 'REFUNDED', kind: { not: 'UPDATE_PAYMENT' } } }),
      db().webhookEvent.findMany({ where: { error: { not: null } }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    return {
      items: rows.map((p) => ({ reference: p.reference, customer: p.user?.churchName ?? 'Deleted account', customerId: p.userId, plan: `${(p.priceSnapshot as unknown as PriceSnapshot).planName ?? p.planCode} ${p.interval === 'ANNUAL' ? '(annual)' : '(monthly)'}`, amount: formatMoney(p.amountMinor, p.currency), amountMinor: p.amountMinor, currency: p.currency, status: payStatus(p.status), date: p.createdAt.toISOString(), paystackRef: p.providerRef ?? '—', kind: p.kind, failureReason: p.failureReason, verifiedBy: p.verifiedBy })),
      kpis: [
        { label: 'Verified total', value: verified.map((v) => formatMoney(v._sum.amountMinor ?? 0, v.currency)).join(' · ') || '0', note: `${verified.reduce((n, v) => n + v._count, 0)} payments verified with Paystack`, tone: 'good' as const },
        { label: 'Failed', value: String(failed), note: 'failed or abandoned', tone: failed ? ('warn' as const) : ('neutral' as const) },
        { label: 'Refunded', value: String(refunded), note: 'refunds', tone: 'neutral' as const },
        { label: 'Webhook errors', value: String(hooks.length), note: 'unprocessed Paystack events', tone: hooks.length ? ('bad' as const) : ('good' as const) },
      ],
      total,
      webhookErrors: hooks.map((h) => ({ id: h.id, event: h.event, reference: h.reference, error: h.error, at: h.createdAt.toISOString() })),
    };
  });

  route(app, { method: 'GET', url: '/v1/admin/payments/export', auth: { admin: 'payments.view' }, tags: ['admin'], summary: 'Payments CSV export', query: PaymentQuery }, async ({ query, reply, admin, req }) => {
    const rows = await db().payment.findMany({ where: paymentWhere(query), orderBy: { createdAt: 'desc' }, take: 20_000, include: { user: true } });
    await adminAudit(admin, req, 'payments.exported', 'Payment', null, undefined, { count: rows.length });
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="versefloo-payments.csv"');
    return reply.send(toCsv(['reference', 'church', 'plan', 'interval', 'amount_minor', 'currency', 'status', 'paystack_ref', 'created', 'paid'], rows.map((p) => [p.reference, p.user?.churchName ?? '', p.planCode, p.interval, p.amountMinor, p.currency, p.status, p.providerRef ?? '', p.createdAt.toISOString(), p.paidAt?.toISOString() ?? ''])));
  });

  route(app, { method: 'POST', url: '/v1/admin/payments/:reference/reverify', auth: { admin: 'payments.reverify' }, tags: ['admin'], summary: 'Re-verify a payment with Paystack', params: z.object({ reference: z.string().max(40) }), response: AdminPayment }, async ({ admin, params, req }) => {
    const p = await db().payment.findUnique({ where: { reference: params.reference } });
    if (!p) throw errors.notFound('Payment');
    await verifyAndApply(p.reference, 'reconcile');
    const fresh = await db().payment.findUniqueOrThrow({ where: { id: p.id }, include: { user: true } });
    await adminAudit(admin, req, 'payment.reverified', 'Payment', p.id, { status: p.status }, { status: fresh.status });
    return { reference: fresh.reference, customer: fresh.user?.churchName ?? '', customerId: fresh.userId, plan: fresh.planCode, amount: formatMoney(fresh.amountMinor, fresh.currency), amountMinor: fresh.amountMinor, currency: fresh.currency, status: payStatus(fresh.status), date: fresh.createdAt.toISOString(), paystackRef: fresh.providerRef ?? '—', kind: fresh.kind, failureReason: fresh.failureReason, verifiedBy: fresh.verifiedBy };
  });

  /**
   * Manual override (SUPER only, reason required). It can only mark an existing PENDING/FAILED payment
   * as verified at its original snapshot amount: the amount can never be changed here.
   */
  route(
    app,
    {
      method: 'POST',
      url: '/v1/admin/payments/:reference/override',
      auth: { admin: 'payments.override' },
      tags: ['admin'],
      summary: 'Manual verification override (reason required, amount unchanged)',
      params: z.object({ reference: z.string().max(40) }),
      body: z.object({ reason: z.string().trim().min(10, 'Write a reason of at least 10 characters').max(500), checkedInPaystack: z.literal(true, { error: 'Confirm you checked the payment in Paystack' }) }),
      response: AdminPayment,
    },
    async ({ admin, params, body, req }) => {
      const p = await db().payment.findUnique({ where: { reference: params.reference } });
      if (!p) throw errors.notFound('Payment');
      if (p.status === 'SUCCESS' || p.status === 'REFUNDED') throw errors.conflict('This payment is already settled.');
      // Paystack must agree the money arrived, whatever the override says
      const v = await payments().verify(p.reference).catch(() => null);
      if (!v || v.status !== 'success' || v.amountMinor !== p.amountMinor) throw new AppError('conflict', 'Paystack does not show a successful payment for this amount. An override cannot create money.');
      await db().payment.update({ where: { id: p.id }, data: { status: 'PENDING', overrideReason: body.reason, overrideById: admin.id } });
      await applySuccess({ ...p, status: 'PENDING' }, { paidAt: v.paidAt ?? new Date(), channel: v.channel, providerRef: v.providerRef, authorization: v.authorization, customerCode: v.customerCode }, 'admin-override', { id: admin.id, label: admin.email });
      const fresh = await db().payment.findUniqueOrThrow({ where: { id: p.id }, include: { user: true } });
      await adminAudit(admin, req, 'payment.override', 'Payment', p.id, { status: p.status }, { status: fresh.status, reason: body.reason });
      return { reference: fresh.reference, customer: fresh.user?.churchName ?? '', customerId: fresh.userId, plan: fresh.planCode, amount: formatMoney(fresh.amountMinor, fresh.currency), amountMinor: fresh.amountMinor, currency: fresh.currency, status: payStatus(fresh.status), date: fresh.createdAt.toISOString(), paystackRef: fresh.providerRef ?? '—', kind: fresh.kind, failureReason: fresh.failureReason, verifiedBy: fresh.verifiedBy };
    },
  );
  void addInterval;
}
