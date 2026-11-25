'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AdminPayment, Customer, CustomerAction } from '@versefloo/api-types';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  GridTable,
  Input,
  PageHeader,
  PageSkeleton,
  Pagination,
  Pill,
  Progress,
  SearchInput,
  Select,
  Skeleton,
  Textarea,
  chipClass,
  cx,
  textLinkClass,
  type Column,
  type Tone,
} from '@versefloo/ui';
import { useSession } from '@/lib/session';
import { adminService } from '@/services';
import { ActionError, CardHead, ExportCsvButton, KpiCard, KpiRow, useAdminWrite, useTable } from '../common';

/* ───────────── Overview (44) ───────────── */

export function OverviewPage() {
  const { data, isLoading } = useQuery({ queryKey: ['overview'], queryFn: adminService.overview });
  const payments = useQuery({ queryKey: ['payments'], queryFn: adminService.payments });
  const [range, setRange] = useState('30');
  const max = Math.max(...(data?.tiers.map((t) => t.count) ?? [1]));
  const total = data?.tiers.reduce((a, t) => a + t.count, 0) ?? 1;
  const tierColor: Record<string, string> = { Starter: '#1B2340', Growth: '#7A1F2B', Ministry: '#14284B', 'Free trial': '#9AA1BA' };

  return (
    <>
      <PageHeader
        title="Overview"
        subtitle="Platform health at a glance"
        actions={
          <label className="vf-field m-0">
            <span className="sr-only">Period</span>
            <Select value={range} onChange={(e) => setRange(e.target.value)} className="m-0! w-auto! font-semibold!">
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
            </Select>
          </label>
        }
      />
      {isLoading || !data ? (
        <PageSkeleton cards={4} />
      ) : (
        <>
          <KpiRow>
            {data.kpis.map((k) => (
              <KpiCard key={k.label} {...k} />
            ))}
          </KpiRow>
          <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
            <section className="vf-card min-w-0 wide:h-[270px] wide:w-[620px] wide:flex-none" aria-labelledby="rev-h">
              <CardHead title={<span id="rev-h">Verified revenue, weekly</span>} />
              <RevenueChart values={data.revenueWeekly} />
            </section>
            <section className="vf-card min-w-0 wide:h-[270px] wide:flex-1" aria-labelledby="tier-h">
              <CardHead title={<span id="tier-h">Subscriptions by tier</span>} />
              {data.tiers.map((t) => (
                <div key={t.name} className="mb-[14px]">
                  <div className="mb-[6px] flex justify-between text-[13px]">
                    <span className="font-semibold">{t.name}</span>
                    <span className="vf-muted text-[13px]">{t.label}</span>
                  </div>
                  <Progress value={t.name === 'Free trial' ? (t.count / total) * 100 : (t.count / (max / 0.66)) * 100} height={8} color={tierColor[t.name] ?? '#1B2340'} label={`${t.name}: ${t.label}`} />
                </div>
              ))}
            </section>
          </div>
          <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
            <section className="vf-card min-w-0 wide:h-[250px] wide:w-[620px] wide:flex-none" aria-labelledby="pay-h">
              <CardHead title={<span id="pay-h">Recent payments</span>}>
                <Link href="/payments" className={textLinkClass}>
                  View all
                </Link>
              </CardHead>
              {payments.data ? (
                <GridTable
                  caption="Recent payments"
                  template="2fr 1fr 1fr 1fr"
                  minWidth={420}
                  rows={payments.data.items.filter((p) => p.status !== 'pending' && p.status !== 'refunded').slice(0, 3)}
                  rowKey={(p) => p.reference}
                  columns={[
                    { key: 'c', header: 'Customer', cell: (p) => (<><div className="text-[14px] font-bold">{p.customer}</div><div className="vf-muted">{p.date.split(',')[0]}</div></>) },
                    { key: 'plan', header: 'Plan', cell: (p) => p.plan },
                    { key: 'amt', header: 'Amount', cell: (p) => p.amount },
                    { key: 'st', header: 'Status', cell: (p) => <PaymentPill status={p.status} /> },
                  ]}
                />
              ) : (
                <Skeleton className="h-[150px]" />
              )}
            </section>
            <section className="vf-card min-w-0 wide:h-[250px] wide:flex-1" aria-labelledby="att-h">
              <CardHead title={<span id="att-h">Needs attention</span>} />
              <ul className="m-0 list-none p-0">
                {data.attention.map((a) => (
                  <li key={a.text} className="flex items-center gap-[10px] border-t border-line py-[9px]">
                    <span aria-hidden="true" className="h-[8px] w-[8px] flex-none rounded-full" style={{ background: a.tone === 'bad' ? '#C23B2E' : '#D9A21B' }} />
                    <span className="flex-1 text-[13px]">{a.text}</span>
                    <Link href={a.href} className={textLinkClass}>
                      {a.action}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </>
  );
}

/** Weekly revenue bars rendered from data (design: 12 bars, last two highlighted). */
function RevenueChart({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  const w = 556;
  const h = 150;
  const step = w / values.length;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} role="img" aria-label={`Weekly verified revenue over ${values.length} weeks`}>
      {values.map((v, i) => {
        const bh = Math.round((v / max) * 130);
        return <rect key={i} x={Math.round(4 + i * step)} y={h - bh} width={30} height={bh} rx={6} fill={i >= values.length - 2 ? '#1B2340' : '#D9D3CA'} />;
      })}
    </svg>
  );
}

const payTone: Record<AdminPayment['status'], [Tone, string]> = {
  verified: ['green', 'Verified'],
  failed: ['red', 'Failed'],
  pending: ['amber', 'Pending'],
  refunded: ['neutral', 'Refunded'],
};
export function PaymentPill({ status }: { status: AdminPayment['status'] }) {
  const [tone, label] = payTone[status];
  return <Pill tone={tone}>{label}</Pill>;
}

/* ───────────── Users (45) ───────────── */

const statusTone: Record<Customer['status'], [Tone, string]> = {
  active: ['green', 'Active'],
  trial: ['blue', 'Trial'],
  expired: ['neutral', 'Expired'],
  suspended: ['red', 'Suspended'],
};
const FILTERS: Array<[Customer['status'] | 'all', string]> = [
  ['all', 'All'],
  ['trial', 'Trial'],
  ['active', 'Active'],
  ['expired', 'Expired'],
  ['suspended', 'Suspended'],
];
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

type Pending = { action: CustomerAction['type']; customer: Customer } | null;

export function UsersPage() {
  const params = useSearchParams();
  const initial = (params?.get('status') as Customer['status'] | null) ?? 'all';
  const { data: list, isLoading, error } = useQuery({ queryKey: ['customers'], queryFn: adminService.customers });
  const data = list?.items;
  const [status, setStatus] = useState<Customer['status'] | 'all'>(initial);
  const [selected, setSelected] = useState<string | null>(null);
  const t = useTable(data, { search: (c) => `${c.name} ${c.email}`, filter: status === 'all' ? undefined : (c) => c.status === status, pageSize: 7 });
  useEffect(() => {
    if (!selected && data?.[0]) setSelected(data[0].id);
  }, [data, selected]);
  const current = data?.find((c) => c.id === selected) ?? null;

  const columns: Column<Customer>[] = [
    { key: 'u', header: 'User', cell: (c) => (<><div className="text-[14px] font-bold">{c.name}</div><div className="vf-muted truncate">{c.email}</div></>) },
    { key: 'p', header: 'Plan', cell: (c) => c.plan },
    { key: 's', header: 'Status', cell: (c) => <Pill tone={statusTone[c.status][0]}>{statusTone[c.status][1]}</Pill> },
    { key: 'h', header: 'Hours', cell: (c) => `${fmt(c.hoursUsed)} / ${fmt(c.hoursIncluded)}` },
    { key: 'a', header: 'Last active', cell: (c) => c.lastActive },
    {
      key: 'v',
      header: <span className="sr-only">Action</span>,
      cell: (c) => (
        <button type="button" onClick={(e) => { e.stopPropagation(); setSelected(c.id); }} className={cx(textLinkClass, 'border-0 bg-transparent p-0')}>
          View
        </button>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Users"
        subtitle={list ? `${list.total.toLocaleString('en')} registered churches and individuals` : '…'}
        actions={
          <ExportCsvButton
            rows={t.filtered}
            filename="users.csv"
            columns={[
              ['Name', (c) => c.name],
              ['Email', (c) => c.email],
              ['Plan', (c) => c.plan],
              ['Status', (c) => c.status],
              ['Hours used', (c) => c.hoursUsed],
              ['Hours included', (c) => c.hoursIncluded],
              ['Last active', (c) => c.lastActive],
            ]}
          />
        }
      />
      <div className="flex flex-col gap-[10px] wide:flex-row wide:items-center">
        <SearchInput label="Search users" placeholder="Search name or email" value={t.q} onChange={(e) => t.setQ(e.target.value)} className="w-full wide:w-[300px]" />
        <div className="flex flex-wrap gap-[10px]" role="group" aria-label="Filter by status">
          {FILTERS.map(([v, l]) => (
            <button key={v} type="button" aria-pressed={status === v} className={chipClass(status === v)} onClick={() => { setStatus(v); t.resetPage(); }}>
              {l}
            </button>
          ))}
        </div>
      </div>
      {isLoading ? (
        <PageSkeleton cards={2} />
      ) : error ? (
        <ActionError error={error} action="Loading users" />
      ) : (
        <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
          <div className="vf-card min-w-0 wide:w-[640px] wide:flex-none">
            <GridTable
              caption="Users"
              columns={columns}
              rows={t.rows}
              rowKey={(c) => c.id}
              template="2.3fr .9fr 1fr .9fr 1fr .6fr"
              minWidth={560}
              selectedKey={selected}
              onRowClick={(c) => setSelected(c.id)}
              empty={<EmptyState title="No users match" body="Try another name, email or status." />}
            />
            <Pagination page={t.page} pageCount={t.pageCount} onPage={t.setPage} total={t.total} label="users" />
          </div>
          {current ? <CustomerPanel c={current} /> : null}
        </div>
      )}
    </>
  );
}

function CustomerPanel({ c }: { c: Customer }) {
  const { can } = useSession();
  const [pending, setPending] = useState<Pending>(null);
  const [days, setDays] = useState('14');
  const [hours, setHours] = useState('5');
  const [reason, setReason] = useState('');
  const act = useAdminWrite((a: CustomerAction) => adminService.customerAction(c.id, a), { success: 'Customer updated.', invalidate: [['customers']], onSuccess: () => setPending(null) });
  const buttons: Array<[CustomerAction['type'], string, boolean]> = [
    ['reset-device', 'Reset device', can('customers.act')],
    ['extend', 'Extend', can('customers.act')],
    ['grant-hours', 'Grant hours', can('customers.act')],
    ['suspend', 'Suspend', can('customers.suspend')],
    ['grant-trial', 'Grant trial', can('customers.suspend')],
    ['end-trial', 'End trial', can('customers.suspend')],
  ];
  const labels: Record<CustomerAction['type'], string> = {
    'reset-device': `Reset ${c.name}'s device?`,
    extend: `Extend ${c.name}'s subscription`,
    'grant-hours': `Grant talk hours to ${c.name}`,
    suspend: `Suspend ${c.name}?`,
    'grant-trial': `Grant a trial to ${c.name}`,
    'end-trial': `End ${c.name}'s trial?`,
  };
  const payload = (): CustomerAction | null => {
    if (!pending) return null;
    switch (pending.action) {
      case 'extend':
        return { type: 'extend', days: Number(days) };
      case 'grant-hours':
        return { type: 'grant-hours', hours: Number(hours) };
      case 'grant-trial':
        return { type: 'grant-trial', days: Number(days) };
      case 'suspend':
        return { type: 'suspend', reason };
      default:
        return { type: pending.action } as CustomerAction;
    }
  };
  const invalid = pending?.action === 'suspend' ? reason.trim().length < 5 : pending?.action === 'grant-hours' ? !(Number(hours) > 0) : pending?.action === 'extend' || pending?.action === 'grant-trial' ? !(Number(days) > 0) : false;
  return (
    <section className="vf-card w-full wide:w-[316px] wide:flex-none" aria-labelledby="cust-h" aria-live="polite">
      <h2 id="cust-h" className="m-0 mb-[14px] text-[15px] font-bold">
        {c.name}
      </h2>
      <div className="vf-muted -mt-[8px] mb-[12px]">
        {c.email} · {c.location}
      </div>
      <div className="mb-[14px] flex gap-[8px]">
        <Pill tone="blue">{c.plan}</Pill>
        <Pill tone={statusTone[c.status][0]}>{statusTone[c.status][1]}</Pill>
      </div>
      <div className="vf-muted">Talk hours this cycle</div>
      <Progress value={(c.hoursUsed / c.hoursIncluded) * 100} height={8} className="mb-[4px] mt-[6px]" label="Talk hours used" />
      <div className="vf-muted mb-[14px]">
        {fmt(c.hoursUsed)} of {fmt(c.hoursIncluded)} hours used
      </div>
      <div className="vf-muted">Renews</div>
      <div className="mb-[12px] text-[14px] font-semibold">{c.renews}</div>
      <div className="vf-muted">Device</div>
      <div className="text-[14px] font-semibold">{c.device}</div>
      <div className="vf-muted mb-[12px]">
        {c.switchesLastYear} switch{c.switchesLastYear === 1 ? '' : 'es'} in the last year
      </div>
      <div className="grid grid-cols-2 gap-[8px]">
        {buttons.map(([type, label, allowed]) => (
          <Button key={type} className={cx('px-[8px]', type === 'suspend' && 'text-danger!')} disabled={!allowed} title={allowed ? undefined : 'Super Admin only'} onClick={() => setPending({ action: type, customer: c })}>
            {label}
          </Button>
        ))}
      </div>
      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        onConfirm={() => {
          const p = payload();
          if (p) act.mutate(p);
        }}
        busy={act.isPending}
        confirmDisabled={invalid}
        danger={pending?.action === 'suspend' || pending?.action === 'end-trial'}
        title={pending ? labels[pending.action] : ''}
        description="This change is recorded in the audit log."
        confirmLabel={pending ? buttons.find((b) => b[0] === pending.action)?.[1] : 'Confirm'}
      >
        {pending?.action === 'extend' || pending?.action === 'grant-trial' ? (
          <Field label="Days">
            <Input type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} />
          </Field>
        ) : pending?.action === 'grant-hours' ? (
          <Field label="Hours">
            <Input type="number" min={0.5} step={0.5} value={hours} onChange={(e) => setHours(e.target.value)} />
          </Field>
        ) : pending?.action === 'suspend' ? (
          <Field label="Reason (required)" error={reason && reason.trim().length < 5 ? 'Write a short reason' : undefined}>
            <Textarea className="h-[74px]!" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        ) : null}
        <ActionError error={act.error} action="Updating the customer" />
      </ConfirmDialog>
    </section>
  );
}

/* ───────────── Payments (55) + override (74) ───────────── */

const STATUSES: Array<[AdminPayment['status'] | 'all', string]> = [
  ['all', 'All statuses'],
  ['verified', 'Verified'],
  ['pending', 'Pending'],
  ['failed', 'Failed'],
  ['refunded', 'Refunded'],
];

export function PaymentsPage({ overrideRef }: { overrideRef?: string | null }) {
  const router = useRouter();
  const { can } = useSession();
  const { data: list, isLoading, error } = useQuery({ queryKey: ['payments'], queryFn: adminService.payments });
  const data = list?.items;
  const [status, setStatus] = useState<AdminPayment['status'] | 'all'>('all');
  const [period, setPeriod] = useState('30');
  const t = useTable(data, { search: (p) => `${p.reference} ${p.customer} ${p.paystackRef}`, filter: status === 'all' ? undefined : (p) => p.status === status, pageSize: 7 });
  const count = (s: AdminPayment['status']) => data?.filter((p) => p.status === s).length ?? 0;

  const columns: Column<AdminPayment>[] = [
    { key: 'r', header: 'Reference', cell: (p) => p.reference },
    { key: 'c', header: 'Customer', cell: (p) => p.customer },
    { key: 'p', header: 'Plan', cell: (p) => p.plan },
    { key: 'a', header: 'Amount', cell: (p) => p.amount },
    {
      key: 's',
      header: 'Status',
      cell: (p) =>
        p.status === 'pending' && can('payments.override') ? (
          <button type="button" title="Review and override" onClick={() => router.push(`/payments/override?ref=${encodeURIComponent(p.reference)}`)} className="border-0 bg-transparent p-0">
            <PaymentPill status={p.status} />
          </button>
        ) : (
          <PaymentPill status={p.status} />
        ),
    },
    { key: 'd', header: 'Date', cell: (p) => p.date },
    { key: 'k', header: 'Paystack ref', cell: (p) => p.paystackRef },
  ];

  return (
    <>
      <PageHeader
        title="Payments"
        subtitle="Every payment is verified with Paystack before it counts"
        actions={
          <ExportCsvButton
            rows={t.filtered}
            filename="payments.csv"
            columns={[
              ['Reference', (p) => p.reference],
              ['Customer', (p) => p.customer],
              ['Plan', (p) => p.plan],
              ['Amount', (p) => p.amount],
              ['Status', (p) => p.status],
              ['Date', (p) => p.date],
              ['Paystack ref', (p) => p.paystackRef],
            ]}
          />
        }
      />
      <KpiRow>
        {(list?.kpis ?? []).map((k) => (
          <KpiCard key={k.label} {...k} />
        ))}
      </KpiRow>
      <div className="flex flex-col gap-[10px] wide:flex-row wide:items-center">
        <SearchInput label="Search payments" placeholder="Search reference or email" value={t.q} onChange={(e) => t.setQ(e.target.value)} className="w-full wide:w-[300px]" />
        <div className="flex gap-[10px]">
          <label className="vf-field m-0">
            <span className="sr-only">Status</span>
            <Select value={status} onChange={(e) => { setStatus(e.target.value as typeof status); t.resetPage(); }} className="m-0! w-auto! font-semibold!">
              {STATUSES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l} {v !== 'all' && data ? `(${count(v)})` : ''}
                </option>
              ))}
            </Select>
          </label>
          <label className="vf-field m-0">
            <span className="sr-only">Period</span>
            <Select value={period} onChange={(e) => setPeriod(e.target.value)} className="m-0! w-auto! font-semibold!">
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
            </Select>
          </label>
        </div>
      </div>
      <div className="vf-card min-w-0">
        {isLoading ? (
          <Skeleton className="h-[300px]" />
        ) : error ? (
          <ActionError error={error} action="Loading payments" />
        ) : (
          <>
            <GridTable caption="Payments" columns={columns} rows={t.rows} rowKey={(p) => p.reference} template="1.1fr 1.6fr .9fr .9fr 1fr 1.2fr 1fr" minWidth={760} empty={<EmptyState title="No payments match" />} />
            <Pagination page={t.page} pageCount={t.pageCount} onPage={t.setPage} total={t.total} label="payments" />
          </>
        )}
      </div>
      <div className="vf-card flex flex-col gap-[12px] bg-page px-[20px] py-[14px] sm:flex-row sm:items-center">
        <span className="flex-1 text-[13px]">Unverified payments can be marked successful only by a Super Admin, with a written reason. Every override is added to the audit log.</span>
        <Link href="/payments/override" className={textLinkClass}>
          View override rules
        </Link>
      </div>
      {overrideRef !== undefined ? <OverrideDialog reference={overrideRef} payments={data} /> : null}
    </>
  );
}

function OverrideDialog({ reference, payments }: { reference: string | null; payments: AdminPayment[] | undefined }) {
  const router = useRouter();
  const pending = useMemo(() => payments?.filter((p) => p.status === 'pending') ?? [], [payments]);
  const [ref, setRef] = useState(reference ?? '');
  useEffect(() => {
    if (!ref && pending[0]) setRef(pending[0].reference);
  }, [pending, ref]);
  const p = payments?.find((x) => x.reference === ref);
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  const [touched, setTouched] = useState(false);
  const write = useAdminWrite(() => adminService.overridePayment({ reference: ref, reason: reason.trim(), checkedInPaystack: true }), {
    success: 'Payment marked as verified. Recorded in the audit log.',
    invalidate: [['payments'], ['audit']],
    onSuccess: () => router.push('/payments'),
  });
  const reasonError = touched && reason.trim().length < 10 ? 'Write a reason of at least 10 characters' : undefined;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[rgba(27,35,64,.58)] p-[16px]">
      <section role="dialog" aria-modal="true" aria-labelledby="ovr-h" className="vf-card box-border w-full max-w-[480px] p-[28px]">
        <h1 id="ovr-h" className="m-0 text-[20px] font-bold">
          Mark payment as verified
        </h1>
        <div className="mb-[16px] mt-[12px] rounded-[12px] bg-red-bg p-[12px] text-[13px] leading-[20px] text-red-fg">Paystack has not confirmed this payment. Only continue if you have checked it yourself.</div>
        {pending.length > 1 && !reference ? (
          <Field label="Payment" className="mb-[12px]">
            <Select value={ref} onChange={(e) => setRef(e.target.value)}>
              {pending.map((x) => (
                <option key={x.reference} value={x.reference}>
                  {x.reference} · {x.customer}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <dl className="m-0 mb-[12px] text-[14px] leading-[28px]">
          {[
            ['Reference', p?.reference ?? (pending.length ? '…' : 'No pending payments')],
            ['Customer', p?.customer ?? '—'],
            ['Amount', p?.amount ?? '—'],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between">
              <dt className="vf-muted text-[14px]">{k}</dt>
              <dd className="m-0 font-bold">{v}</dd>
            </div>
          ))}
        </dl>
        <Field label="Reason (required)" error={reasonError}>
          <Textarea className="h-[74px]! py-[8px]!" value={reason} onChange={(e) => setReason(e.target.value)} onBlur={() => setTouched(true)} invalid={!!reasonError} />
        </Field>
        <label className="my-[12px] flex items-center gap-[10px] text-[13px]">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="h-[16px] w-[16px] accent-navy" />I checked this payment in the Paystack dashboard.
        </label>
        <div className="flex gap-[10px]">
          <Button className="flex-1" onClick={() => router.push('/payments')}>
            Cancel
          </Button>
          <Button
            className="flex-1 border-danger! bg-danger! text-white!"
            disabled={!p || !checked}
            loading={write.isPending}
            onClick={() => {
              setTouched(true);
              if (reason.trim().length >= 10) write.mutate(undefined);
            }}
          >
            Mark as verified
          </Button>
        </div>
        <ActionError error={write.error} action="Overriding the payment" />
        <div className="vf-muted mt-[10px] text-[12px]">This action is recorded in the audit log.</div>
      </section>
    </div>
  );
}
