'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Coverage, PricingSettings } from '@versefloo/api-types';
import { Button, Dialog, Field, GridTable, Input, PageHeader, PageSkeleton, Pill, Select, Switch, cx, textLinkClass, type Column } from '@versefloo/ui';
import { adminService } from '@/services';
import { ActionError, CardHead, useAdminWrite } from '../common';

function HistoryDialog({ open, onClose, filter }: { open: boolean; onClose: () => void; filter: RegExp }) {
  const { data } = useQuery({ queryKey: ['audit'], queryFn: adminService.audit, enabled: open });
  const rows = (data ?? []).filter((a) => filter.test(a.action));
  return (
    <Dialog open={open} onClose={onClose} title="Change history" description="From the audit log.">
      {rows.length === 0 ? (
        <p className="vf-muted m-0 text-[13px]">No changes yet.</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {rows.map((a) => (
            <li key={a.id} className="border-t border-line py-[8px] text-[13px]">
              <div className="font-semibold">
                {a.action} · {a.target}
              </div>
              <div className="vf-muted">
                {a.change} · {a.admin} · {a.time}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

/* ───────────── Plans and pricing (56) ───────────── */

export function PlansPage() {
  const { data, isLoading } = useQuery({ queryKey: ['pricing'], queryFn: adminService.pricing });
  const [form, setForm] = useState<PricingSettings | null>(null);
  const [history, setHistory] = useState(false);
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  const save = useAdminWrite((v: PricingSettings) => adminService.savePricing(v), { success: 'Pricing saved. New subscriptions and the landing page use it.', invalidate: [['pricing'], ['audit'], ['pricing-history']] });
  const setPlan = (i: number, patch: Partial<PricingSettings['plans'][number]>) => setForm((f) => (f ? { ...f, plans: f.plans.map((p, j) => (j === i ? { ...p, ...patch } : p)) } : f));
  const set = <K extends 'billing' | 'devices' | 'trial'>(k: K, patch: Partial<PricingSettings[K]>) => setForm((f) => (f ? { ...f, [k]: { ...f[k], ...patch } } : f));

  return (
    <>
      <PageHeader
        title="Plans and pricing"
        subtitle="Changes apply to new subscriptions and the landing page"
        actions={
          <>
            <Button onClick={() => setHistory(true)}>View history</Button>
            <Button variant="dark" disabled={!form} loading={save.isPending} onClick={() => form && save.mutate(form)}>
              Save changes
            </Button>
          </>
        }
      />
      <ActionError error={save.error} action="Saving pricing" className="mt-0" />
      {isLoading || !form ? (
        <PageSkeleton cards={3} />
      ) : (
        <>
          <div className="flex flex-col gap-[20px] wide:flex-row">
            {form.plans.map((p, i) => (
              <section key={p.id} className="vf-card wide:min-h-[330px] wide:flex-1" aria-labelledby={`pl-${p.id}`}>
                <div className="mb-[12px] flex items-center justify-between">
                  <h2 id={`pl-${p.id}`} className="m-0 text-[17px] font-bold">
                    {p.name}
                  </h2>
                  <Switch checked={p.active} onChange={(v) => setPlan(i, { active: v })} label={`${p.name} active`} />
                </div>
                <div className="flex gap-[12px]">
                  <Field label="Talk hours / month" className="flex-1">
                    <Input value={p.hours} inputMode="numeric" onChange={(e) => setPlan(i, { hours: e.target.value })} />
                  </Field>
                  <Field label="Bible versions" className="flex-1">
                    <Input value={p.versions} onChange={(e) => setPlan(i, { versions: e.target.value })} />
                  </Field>
                </div>
                <div className="mt-[12px] flex gap-[12px]">
                  <Field label="Monthly price" className="flex-1">
                    <Input value={p.monthly} inputMode="decimal" onChange={(e) => setPlan(i, { monthly: e.target.value })} />
                  </Field>
                  <Field label="Annual price" className="flex-1">
                    <Input value={p.annual} inputMode="decimal" onChange={(e) => setPlan(i, { annual: e.target.value })} />
                  </Field>
                </div>
                <div className="mt-[12px] flex gap-[12px]">
                  <Field label="Currency" className="flex-1">
                    <Select value={p.currency} onChange={(e) => setPlan(i, { currency: e.target.value })}>
                      {CURRENCIES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Effective from" hint="Blank = now" className="flex-1">
                    <Input
                      type="date"
                      min={today()}
                      value={p.effectiveFrom ? p.effectiveFrom.slice(0, 10) : ''}
                      onChange={(e) => setPlan(i, { effectiveFrom: e.target.value && e.target.value > today() ? new Date(`${e.target.value}T00:00:00Z`).toISOString() : undefined })}
                    />
                  </Field>
                </div>
                <div className="mt-[12px] flex items-center justify-between">
                  <span className="vf-muted text-[13px]">{p.published === false ? 'Prices hidden: plan cannot be bought' : 'Prices published to the website and checkout'}</span>
                  <Switch checked={p.published !== false} onChange={(v) => setPlan(i, { published: v })} label={`${p.name} prices published`} />
                </div>
                {p.scheduled?.monthly || p.scheduled?.annual ? (
                  <div className="vf-muted mt-[8px] text-[12px]">
                    Scheduled: {p.scheduled.monthly ? `monthly ${p.scheduled.monthly.amount} from ${p.scheduled.monthly.effectiveFrom.slice(0, 10)}` : ''}
                    {p.scheduled.monthly && p.scheduled.annual ? ' · ' : ''}
                    {p.scheduled.annual ? `annual ${p.scheduled.annual.amount} from ${p.scheduled.annual.effectiveFrom.slice(0, 10)}` : ''}
                  </div>
                ) : null}
                {!p.monthly && !p.annual ? <div className="vf-muted mt-[8px] text-[12px]">No price set: the website shows &quot;Price not available yet&quot; and checkout is refused.</div> : null}
                {p.suggestedAnnual && !p.annual ? <div className="vf-muted mt-[4px] text-[12px]">Suggested annual price: {p.suggestedAnnual}</div> : null}
              </section>
            ))}
          </div>
          <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
            <section className="vf-card wide:min-h-[300px] wide:flex-1">
              <CardHead title="Billing and renewals" />
              <Field label="Annual plan discount (months free)">
                <Input value={form.billing.annualMonthsFree} onChange={(e) => set('billing', { annualMonthsFree: e.target.value })} />
              </Field>
              <Field label="Renewal reminders (days before)" className="mt-[12px]">
                <Input value={form.billing.reminders} onChange={(e) => set('billing', { reminders: e.target.value })} />
              </Field>
              <Field label="Grace period (days)" className="mt-[12px]">
                <Input value={form.billing.graceDays} onChange={(e) => set('billing', { graceDays: e.target.value })} />
              </Field>
            </section>
            <section className="vf-card wide:min-h-[300px] wide:flex-1">
              <CardHead title="Device switching" />
              <Field label="Days between self-service switches">
                <Input value={form.devices.daysBetweenSwitches} onChange={(e) => set('devices', { daysBetweenSwitches: e.target.value })} />
              </Field>
              <Field label="Switches allowed per year" className="mt-[12px]">
                <Input value={form.devices.switchesPerYear} onChange={(e) => set('devices', { switchesPerYear: e.target.value })} />
              </Field>
              <Field label="Emergency switch delay (hours)" className="mt-[12px]">
                <Input value={form.devices.emergencyDelayHours} onChange={(e) => set('devices', { emergencyDelayHours: e.target.value })} />
              </Field>
            </section>
            <section className="vf-card wide:min-h-[300px] wide:flex-1">
              <CardHead title="Free trial" />
              <div className="mb-[12px] flex items-center justify-between">
                <span className="vf-muted text-[13px]">Offer new sign-ups a trial</span>
                <Switch checked={form.trial.enabled} onChange={(v) => set('trial', { enabled: v })} label="Free trial on" />
              </div>
              <div className="flex gap-[12px]">
                <Field label="Days" className="flex-1">
                  <Input value={form.trial.days} onChange={(e) => set('trial', { days: e.target.value })} />
                </Field>
                <Field label="Talk hours" className="flex-1">
                  <Input value={form.trial.hours} onChange={(e) => set('trial', { hours: e.target.value })} />
                </Field>
              </div>
              <div className="mt-[12px] flex gap-[12px]">
                <Field label="Bible versions" className="flex-1">
                  <Input value={form.trial.versions} onChange={(e) => set('trial', { versions: e.target.value })} />
                </Field>
                <Field label="Starts per day" className="flex-1">
                  <Input value={form.trial.startsPerDay} onChange={(e) => set('trial', { startsPerDay: e.target.value })} />
                </Field>
              </div>
            </section>
          </div>
        </>
      )}
      <PriceHistory />
      <HistoryDialog open={history} onClose={() => setHistory(false)} filter={/price|plan|trial/i} />
    </>
  );
}

const CURRENCIES = ['USD', 'NGN', 'GHS', 'KES', 'ZAR'];
const today = () => new Date().toISOString().slice(0, 10);

/** PricingHistory rows: every plan, price and settings change with who made it and when it takes effect. */
function PriceHistory() {
  const { data } = useQuery({ queryKey: ['pricing-history'], queryFn: adminService.pricingHistory });
  const fmt = (v: unknown) => {
    if (!v || typeof v !== 'object') return '-';
    const o = v as Record<string, unknown>;
    if (typeof o.amountMinor === 'number') return `${(o.amountMinor / 100).toFixed(2)} ${String(o.currency ?? '')}`;
    if (o.unpublished) return 'unpublished';
    return Object.entries(o)
      .slice(0, 3)
      .map(([k, x]) => `${k}: ${String(x)}`)
      .join(', ');
  };
  return (
    <section className="vf-card mt-[20px]" aria-label="Price history">
      <CardHead title="Price history" />
      {!data?.length ? (
        <div className="vf-muted text-[13px]">No price changes yet. Past payments always keep the price that was agreed at checkout.</div>
      ) : (
        <ul className="m-0 list-none p-0">
          {data.slice(0, 20).map((h) => (
            <li key={h.id} className="flex flex-wrap gap-x-[12px] border-t border-line py-[8px] text-[13px]">
              <span className="font-semibold">{h.plan ?? 'Settings'}</span>
              <span>{h.change}</span>
              <span className="vf-muted">
                {fmt(h.before)} to {fmt(h.after)}
              </span>
              <span className="vf-muted">{h.effectiveFrom ? `effective ${h.effectiveFrom.slice(0, 10)}` : ''}</span>
              <span className="vf-muted ml-auto">
                {h.admin} · {h.at.slice(0, 16).replace('T', ' ')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ───────────── Coverage (57) ───────────── */

const rightsPill = {
  'public-domain': <Pill tone="green">Public domain</Pill>,
  recorded: <Pill tone="green">Recorded</Pill>,
  missing: <Pill tone="amber">Licence missing</Pill>,
};

export function CoveragePage() {
  const { data, isLoading } = useQuery({ queryKey: ['coverage'], queryFn: adminService.coverage });
  const [form, setForm] = useState<Coverage | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [history, setHistory] = useState(false);
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  const save = useAdminWrite((v: Coverage) => adminService.saveCoverage(v), { success: 'Coverage saved.', invalidate: [['coverage'], ['audit']] });
  if (isLoading || !form) return <PageSkeleton cards={4} />;

  const selected = (tier: string) => form.versions.filter((v) => v.enabled[tier]).length;
  const toggle = (code: string, tier: string, on: boolean) =>
    setForm((f) => (f ? { ...f, versions: f.versions.map((v) => (v.code === code ? { ...v, enabled: { ...v.enabled, [tier]: on } } : v)) } : f));
  const visible = showAll ? form.versions : form.versions.slice(0, 9);
  const hidden = form.versions.length - visible.length;
  const tiers = form.tiers;

  const columns: Column<Coverage['versions'][number]>[] = [
    { key: 'v', header: 'Bible version', cell: (v) => (<><span className="font-bold">{v.code}</span> <span className="vf-muted text-[13px]">{v.name}</span></>) },
    { key: 'r', header: 'Rights', cell: (v) => rightsPill[v.rights] },
    ...tiers.map<Column<Coverage['versions'][number]>>((t) => ({
      key: t.id,
      header: `${t.id === 'trial' ? 'Trial' : t.name} · ${t.hours} h`,
      cell: (v) => (
        <Switch
          checked={!!v.enabled[t.id]}
          disabled={v.rights === 'missing'}
          onChange={(on) => toggle(v.code, t.id, on)}
          label={`${v.code} ${t.id === 'trial' ? 'Trial' : t.name}`}
        />
      ),
    })),
  ];

  return (
    <>
      <PageHeader
        title="Coverage"
        subtitle="Choose the talk hours and Bible versions each plan includes"
        actions={
          <>
            <Button onClick={() => setHistory(true)}>View history</Button>
            <Button variant="dark" loading={save.isPending} onClick={() => save.mutate(form)}>
              Save changes
            </Button>
          </>
        }
      />
      <ActionError error={save.error} action="Saving coverage" className="mt-0" />
      <div className="grid grid-cols-1 gap-[20px] sm:grid-cols-2 wide:flex">
        {tiers.map((t, i) => {
          const n = selected(t.id);
          const all = t.versionsAllowed.toLowerCase() === 'all';
          const full = !all && n >= Number(t.versionsAllowed);
          return (
            <section key={t.id} className="vf-card box-border wide:h-[150px] wide:flex-1">
              <div className="mb-[12px] flex items-center justify-between">
                <h2 className="m-0 text-[16px] font-bold">{t.name}</h2>
                <Pill tone={full ? 'green' : 'blue'}>{all ? `${n} selected` : `${n} of ${t.versionsAllowed} selected`}</Pill>
              </div>
              <div className="flex gap-[12px]">
                <Field label="Hours / month" className="flex-1">
                  <Input value={t.hours} onChange={(e) => setForm((f) => (f ? { ...f, tiers: f.tiers.map((x, j) => (j === i ? { ...x, hours: e.target.value } : x)) } : f))} />
                </Field>
                <Field label="Versions allowed" className="flex-1">
                  <Input value={t.versionsAllowed} onChange={(e) => setForm((f) => (f ? { ...f, tiers: f.tiers.map((x, j) => (j === i ? { ...x, versionsAllowed: e.target.value } : x)) } : f))} />
                </Field>
              </div>
            </section>
          );
        })}
      </div>
      <div className="vf-card min-w-0">
        <GridTable caption="Bible versions per plan" columns={columns} rows={visible} rowKey={(v) => v.code} template="2.4fr 1.3fr .9fr .9fr .9fr .9fr" minWidth={720} />
        <div className="mt-[12px] flex flex-wrap items-center justify-between gap-[8px]">
          <span className="vf-muted">
            Versions without a recorded licence stay locked off in every plan.{hidden > 0 ? ` ${hidden} more versions are hidden.` : ''}
          </span>
          <button type="button" className={cx(textLinkClass, 'border-0 bg-transparent p-0')} onClick={() => setShowAll((s) => !s)}>
            {showAll ? 'Show fewer' : `Show all ${form.versions.length}`}
          </button>
        </div>
      </div>
      <HistoryDialog open={history} onClose={() => setHistory(false)} filter={/version|coverage/i} />
    </>
  );
}
