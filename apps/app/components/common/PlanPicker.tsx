'use client';

import type { Billing, Plan, PlanId } from '@versefloo/api-types';
import { isPlaceholder } from '@versefloo/config';
import { Segmented, Skeleton, cx } from '@versefloo/ui';

const summary = (p: Plan) =>
  p.id === 'ministry' ? `${p.hours} talk hours (fair use) · all versions` : `${p.hours} talk hours · ${p.versions} Bible versions`;

export const priceOf = (p: Plan, billing: Billing) => (billing === 'monthly' ? p.monthlyPrice : p.annualPrice);

export function BillingToggle({ value, onChange, className }: { value: Billing; onChange: (b: Billing) => void; className?: string }) {
  return (
    <Segmented<Billing>
      label="Billing period"
      variant="outline"
      value={value}
      onChange={onChange}
      className={cx('h-auto!', className)}
      itemClassName="py-[8px]"
      options={[
        { value: 'monthly', label: 'Monthly' },
        { value: 'annual', label: 'Annual · 2 months free' },
      ]}
    />
  );
}

/** Radio list of plans (design 36 / 6): selected row has a 2px navy border. */
export function PlanRadios({
  plans,
  value,
  onChange,
  billing,
}: {
  plans: Plan[] | undefined;
  value: PlanId;
  onChange: (p: PlanId) => void;
  billing: Billing;
}) {
  if (!plans)
    return (
      <div className="flex flex-col gap-[12px]" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[74px] rounded-[14px]" />
        ))}
      </div>
    );
  return (
    <div role="radiogroup" aria-label="Plan" className="flex flex-col gap-[12px]">
      {plans.map((p) => {
        const checked = p.id === value;
        const price = priceOf(p, billing);
        return (
          <label
            key={p.id}
            className={cx(
              'box-border flex cursor-pointer items-center gap-[14px] rounded-[14px] bg-white',
              checked ? 'border-2 border-navy p-[15px]' : 'border border-input p-[16px]',
            )}
          >
            <input
              type="radio"
              name="plan"
              value={p.id}
              checked={checked}
              onChange={() => onChange(p.id)}
              className="m-0 h-[20px] w-[20px] flex-none accent-navy"
            />
            <div className="min-w-0 flex-1 text-left">
              <div className="text-[15px] font-bold">{p.name}</div>
              <div className="vf-muted">{summary(p)}</div>
            </div>
            <div className="text-right">
              <div className={cx('font-bold', isPlaceholder(price) ? 'text-[15px]' : 'text-[18px]')}>{price}</div>
              <div className="vf-muted">{billing === 'monthly' ? 'per month' : 'per year'}</div>
            </div>
          </label>
        );
      })}
    </div>
  );
}
