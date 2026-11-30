'use client';

import { useEffect, useState } from 'react';
import { appLinks, PRICE_UNAVAILABLE } from '@versefloo/config';
import { listPublicPlans, unpricedPlans, type PublicPlan } from '../../services/pricing';
import { ButtonLink, Card, Disclosure, IconCheck, IconChevronDown, Pill, Segmented, cx } from '@versefloo/ui';

/* ───────────── Pricing ───────────── */

type Billing = 'monthly' | 'annual';

export function PricingCards() {
  const [billing, setBilling] = useState<Billing>('monthly');
  const [plans, setPlans] = useState<PublicPlan[]>(unpricedPlans);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const ctrl = new AbortController();
    listPublicPlans(ctrl.signal)
      .then(setPlans)
      .catch(() => setPlans(unpricedPlans))
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, []);
  const monthsFree = plans[0]?.annualMonthsFree ?? 2;
  return (
    <>
      <Segmented<Billing>
        label="Billing period"
        variant="outline"
        value={billing}
        onChange={setBilling}
        options={[
          { value: 'monthly', label: 'Monthly' },
          { value: 'annual', label: monthsFree > 0 ? `Annual · ${monthsFree} months free` : 'Annual' },
        ]}
      />
      <div className="h-[24px]" />
      <ul className="m-0 flex list-none flex-col gap-[16px] p-0 md:flex-row lg:gap-[24px]">
        {plans.map((p) => {
          const price = billing === 'monthly' ? p.monthlyPrice : p.annualPrice;
          const flagged = !price;
          return (
            <li key={p.id} className="md:flex-1">
              <Card
                className={cx(
                  'flex h-full min-h-[420px] w-full flex-col md:min-h-[450px] lg:min-h-[420px]',
                  p.popular && 'border-2! border-maroon!',
                )}
              >
                <div className="flex h-[26px] items-center justify-between">
                  <h3 className="m-0 text-[18px] font-bold">{p.name}</h3>
                  {p.popular ? <Pill tone="rose">Most popular</Pill> : null}
                </div>
                <div className={cx('mt-[12px] font-bold leading-[44px]', flagged ? 'text-[20px] text-muted-2' : 'text-[34px]')} aria-busy={loading}>
                  {loading ? '…' : (price ?? PRICE_UNAVAILABLE)}
                </div>
                <div className="vf-muted mb-[14px]">{flagged ? 'Start a free trial now; pricing is coming soon' : billing === 'monthly' ? 'per month' : 'per year'}</div>
                <ul className="m-0 list-none border-t border-line p-0 pt-[8px]">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-start gap-[10px] py-[6px] text-[14px] leading-[20px]">
                      <span className="mt-[1px] flex flex-none text-success">
                        <IconCheck size={18} />
                      </span>
                      {f}
                    </li>
                  ))}
                </ul>
                <ButtonLink
                  href={appLinks.startTrialWithPlan(p.id)}
                  variant={p.popular ? 'dark' : 'outline'}
                  className="mt-auto h-[48px]"
                  aria-label={`Start free trial on ${p.name}`}
                >
                  Start free trial
                </ButtonLink>
              </Card>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/* ───────────── FAQ ───────────── */

export function FaqList({ items }: { items: ReadonlyArray<{ q: string; a: string }> }) {
  return (
    <div className="flex flex-col gap-[12px]">
      {items.map((it, i) => (
        <Disclosure
          key={it.q}
          defaultOpen={i === 0}
          className="vf-card px-[24px] py-0"
          summaryClassName="min-h-[76px] py-[20px] text-[16px] font-bold md:min-h-[64px]"
          icon={<IconChevronDown size={20} />}
          summary={it.q}
        >
          <p className="m-0 -mt-[8px] pb-[20px] text-[15px] leading-[24px] text-muted-2">{it.a}</p>
        </Disclosure>
      ))}
    </div>
  );
}
