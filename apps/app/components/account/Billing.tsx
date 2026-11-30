'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { brand, PRICE_UNAVAILABLE } from '@versefloo/config';
import type { Billing, Plan, PlanId, Receipt } from '@versefloo/api-types';
import { Button, ButtonLink, Card, ConfirmDialog, GridTable, IconCheck, PageHeader, PageSkeleton, Pill, Progress, cx, textLinkClass, useToast, type Column } from '@versefloo/ui';
import { BillingToggle, priceOf } from '@/components/common/PlanPicker';
import { MutationError, QueryState } from '@/components/common/States';
import { qk, usePlans, useReceipts, useSubscription } from '@/lib/queries';
import { billingService, isDemo } from '@/services';

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Design 13 (desktop) / 29 (tablet). */
export function UsageAndPlan() {
  const { data: sub, isLoading, error, refetch } = useSubscription();
  const { data: plans } = usePlans();
  const [billing, setBilling] = useState<Billing>('monthly');
  const [pending, setPending] = useState<PlanId | null>(null);
  const change = useMutation({
    mutationFn: ({ plan, billing: b }: { plan: PlanId; billing: Billing }) => billingService.changePlan(plan, b),
    onSuccess: ({ authorizationUrl }) => window.location.assign(authorizationUrl),
  });

  const left = sub ? Math.max(0, sub.hoursIncluded - sub.hoursUsed) : 0;
  return (
    <>
      <div className="flex flex-col gap-[20px] lg:flex-row lg:items-center lg:gap-[12px]">
        <PageHeader title="Usage and plan" subtitle="Talk hours reset every billing cycle" className="flex-1" />
        <BillingToggle value={billing} onChange={setBilling} className="self-start lg:self-auto" />
      </div>
      <QueryState isLoading={isLoading} error={error} onRetry={() => void refetch()} action="Loading your plan" skeleton={<PageSkeleton />}>
        {sub ? (
          <>
            <div className="flex flex-col gap-[20px] md:flex-row">
              <Card className="md:min-h-[130px] md:flex-[1.4] lg:flex-[1.6]">
                <div className="vf-title">Talk hours this cycle</div>
                <div className="mb-[12px] mt-[8px] flex flex-wrap items-baseline gap-[8px]">
                  <span className="text-[28px] font-bold lg:text-[30px]">{fmt(left)} hours left</span>
                  <span className="vf-muted hidden lg:inline">
                    {fmt(sub.hoursUsed)} of {fmt(sub.hoursIncluded)} hours used
                  </span>
                </div>
                <Progress value={(sub.hoursUsed / Math.max(sub.hoursIncluded, 0.0001)) * 100} height={8} label="Talk hours used" />
              </Card>
              <Card className="md:min-h-[130px] md:flex-1">
                <div className="vf-title">Bible versions</div>
                <div className="mb-[4px] mt-[8px] text-[28px] font-bold lg:text-[30px]">
                  {sub.versionsInUse} of {sub.versionsIncluded}
                </div>
                <div className="vf-muted">
                  in use<span className="hidden lg:inline">. Add more on a bigger plan.</span>
                </div>
              </Card>
            </div>
            <ul className="m-0 flex list-none flex-col gap-[20px] p-0 md:flex-row">
              {(plans ?? []).map((p) => (
                <PlanCard
                  key={p.id}
                  plan={p}
                  billing={billing}
                  current={sub.plan === p.id && sub.status !== 'trialing'}
                  busy={change.isPending && pending === p.id}
                  onChoose={() => {
                    setPending(p.id);
                    change.mutate({ plan: p.id, billing });
                  }}
                />
              ))}
            </ul>
            <MutationError error={change.error} action="Changing plan" />
            <div className="vf-muted">A running service is never cut off. Bible versions depend on the licences {brand.name} holds.</div>
            <nav aria-label="Billing" className="flex flex-wrap gap-[20px]">
              <Link href="/billing" className={textLinkClass}>
                Billing and receipts
              </Link>
              <Link href="/history" className={textLinkClass}>
                Service history
              </Link>
            </nav>
          </>
        ) : null}
      </QueryState>
    </>
  );
}

function PlanCard({ plan: p, billing, current, busy, onChoose }: { plan: Plan; billing: Billing; current: boolean; busy: boolean; onChoose: () => void }) {
  const price = priceOf(p, billing);
  return (
    <li className={cx('vf-card flex flex-col md:min-h-[500px] md:flex-1 lg:min-h-[410px]', p.popular && 'border-2! border-maroon!')}>
      <div className="flex h-[24px] items-center justify-between">
        <h2 className="m-0 text-[17px] font-bold">{p.name}</h2>
        {current ? <Pill tone="neutral" className="text-navy">Current plan</Pill> : p.popular ? <Pill tone="rose">Most popular</Pill> : null}
      </div>
      <div className={cx('mt-[14px] font-bold', !price ? 'text-[18px] text-muted-2 lg:text-[20px]' : 'text-[34px]')}>{price ?? PRICE_UNAVAILABLE}</div>
      <div className="vf-muted mb-[16px]">
        {billing === 'monthly' ? 'per month' : 'per year'}
        <span className="hidden lg:inline">, billed {billing === 'monthly' ? 'monthly' : 'annually'}</span>
      </div>
      <ul className="m-0 mb-[16px] list-none border-t border-line p-0 pt-[10px]">
        {p.features.map((f) => (
          <li key={f} className="flex items-center gap-[10px] py-[7px] text-[14px]">
            <span className="flex text-success">
              <IconCheck size={18} />
            </span>
            {f}
          </li>
        ))}
      </ul>
      {current ? (
        <Button className="mt-auto h-[44px]" disabled aria-disabled="true">
          Your current plan
        </Button>
      ) : (
        <Button variant={p.popular ? 'dark' : 'outline'} className="mt-auto h-[44px]" loading={busy} onClick={onChoose} disabled={!price}>
          {p.popular ? `Upgrade to ${p.name}` : `Choose ${p.name}`}
        </Button>
      )}
    </li>
  );
}

const receiptPill = { paid: <Pill tone="green">Paid</Pill>, refunded: <Pill tone="neutral">Refunded</Pill>, failed: <Pill tone="red">Failed</Pill>, pending: <Pill tone="neutral">Pending</Pill> } as const;

/** Design 21 (desktop) / 34 (tablet). */
export function BillingAndReceipts() {
  const { data: sub, isLoading, error, refetch } = useSubscription();
  const receipts = useReceipts();
  const qc = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const cancel = useMutation({
    mutationFn: billingService.cancelSubscription,
    onSuccess: (s) => {
      qc.setQueryData(qk.subscription, s);
      setConfirm(false);
      toast.success(`Cancelled. You keep access until ${s.renewsAt ?? 'the end of the period'}.`);
    },
  });

  const columns: Column<Receipt>[] = [
    { key: 'date', header: 'Date', cell: (r) => r.date },
    { key: 'plan', header: 'Plan', cell: (r) => r.plan },
    { key: 'amount', header: 'Amount', cell: (r) => r.amount },
    { key: 'status', header: 'Status', cell: (r) => receiptPill[r.status] },
    {
      key: 'dl',
      header: <span className="sr-only">Download</span>,
      cell: (r) =>
        r.downloadUrl ? (
          <a href={r.downloadUrl} className={textLinkClass} download>
            Download
          </a>
        ) : (
          <button type="button" className={cx(textLinkClass, 'border-0 bg-transparent p-0')} onClick={() => toast.error(isDemo ? 'Receipt files need the backend. Not connected.' : 'This receipt is still being prepared. Try again in a minute.')}>
            Download
          </button>
        ),
    },
  ];

  const name = sub?.plan ? sub.plan[0]!.toUpperCase() + sub.plan.slice(1) : 'Free trial';
  return (
    <>
      <PageHeader title="Billing and receipts" subtitle="Manage your plan and payments" />
      <QueryState isLoading={isLoading} error={error} onRetry={() => void refetch()} action="Loading billing" skeleton={<PageSkeleton cards={2} />}>
        {sub ? (
          <div className="flex flex-col gap-[20px] lg:flex-row lg:items-start">
            <Card className="w-full lg:w-[340px] lg:flex-none">
              <div className="flex items-center justify-between">
                <h2 className="m-0 text-[16px] font-bold">Current plan</h2>
                {sub.status === 'active' ? <Pill tone="green">Active</Pill> : <Pill tone="amber">{sub.status}</Pill>}
              </div>
              <div className="mb-[2px] mt-[10px] text-[28px] font-bold">{name}</div>
              <div className="vf-muted">{sub.price ? `${sub.price} per ${sub.billing === 'monthly' ? 'month' : 'year'}` : 'No payment yet'}</div>
              <dl className="my-[16px] border-t border-line pt-[10px] text-[14px] leading-[30px]">
                <div className="flex justify-between">
                  <dt className="vf-muted text-[14px]">Next renewal</dt>
                  <dd className="m-0 font-bold">{sub.renewsAt ?? '—'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="vf-muted text-[14px]">Payment method</dt>
                  <dd className="m-0 font-bold">{sub.paymentMethod ?? '—'}</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="vf-muted text-[14px]">Renewal</dt>
                  <dd className="m-0">{sub.autoRenew ? <Pill tone="green">Automatic</Pill> : <Pill tone="neutral">Off</Pill>}</dd>
                </div>
              </dl>
              <div className="flex gap-[10px]">
                <ButtonLink href="/usage" className="flex-1">
                  Change plan
                </ButtonLink>
                <Button variant="danger" className="flex-1" onClick={() => setConfirm(true)} disabled={!sub.autoRenew}>
                  Cancel
                </Button>
              </div>
              {sub.renewsAt ? <div className="vf-muted mt-[12px] text-[13px]">If you cancel, you keep access until {sub.renewsAt}.</div> : null}
            </Card>
            <Card className="min-w-0 lg:flex-1">
              <h2 className="m-0 mb-[12px] text-[16px] font-bold">Receipts</h2>
              <QueryState isLoading={receipts.isLoading} error={receipts.error} onRetry={() => void receipts.refetch()} action="Loading receipts" skeleton={<PageSkeleton cards={1} />}>
                <GridTable caption="Receipts" columns={columns} rows={receipts.data ?? []} rowKey={(r) => r.id} template="1fr 1fr 1fr 1fr 1fr" minWidth={420} />
              </QueryState>
            </Card>
          </div>
        ) : null}
      </QueryState>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => cancel.mutate()}
        busy={cancel.isPending}
        danger
        title="Cancel your subscription?"
        description={sub?.renewsAt ? `If you cancel, you keep access until ${sub.renewsAt}.` : undefined}
        confirmLabel="Cancel subscription"
      >
        <MutationError error={cancel.error} action="Cancelling your subscription" />
      </ConfirmDialog>
    </>
  );
}
