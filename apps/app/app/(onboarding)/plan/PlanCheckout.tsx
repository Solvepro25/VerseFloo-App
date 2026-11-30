'use client';

import { PRICE_UNAVAILABLE } from '@versefloo/config';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { PlanId, type Billing } from '@versefloo/api-types';
import { IconCard } from '@versefloo/ui';
import { BillingToggle, PlanRadios, priceOf } from '@/components/common/PlanPicker';
import { MutationError } from '@/components/common/States';
import { usePlans } from '@/lib/queries';
import { billingService } from '@/services';

/** Redirects to the Paystack checkout (Google Pay). Never marks anything paid client-side. */
export function useCheckout() {
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const start = async (plan: PlanId, billing: Billing) => {
    setError(null);
    setBusy(true);
    try {
      const { authorizationUrl } = await billingService.checkout({ plan, billing });
      window.location.assign(authorizationUrl);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return { start, error, busy };
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between py-[6px] text-[14px]">
      <span className="vf-muted text-[14px]">{label}</span>
      <span className="font-semibold">{value}</span>
    </div>
  );
}

/** Design 36 (desktop) / 4 (tablet): plan choice + order summary + Google Pay via Paystack. */
export function PlanCheckout() {
  const initial = PlanId.safeParse(useSearchParams()?.get('plan'));
  const [plan, setPlan] = useState<PlanId>(initial.success ? initial.data : 'starter');
  const [billing, setBilling] = useState<Billing>('monthly');
  const { data: plans } = usePlans();
  const { start, error, busy } = useCheckout();
  const p = plans?.find((x) => x.id === plan);
  const price = p ? priceOf(p, billing) : '…';
  const unavailable = Boolean(p) && !price;

  return (
    <div className="flex w-full flex-col gap-[24px] lg:-mt-[20px] lg:w-auto lg:flex-row lg:items-start lg:gap-[48px]">
      <div className="flex w-full flex-col gap-[12px] lg:w-[560px]">
        <h1 className="m-0 text-[28px] font-bold">Choose your plan</h1>
        <div className="vf-muted text-[14px]">Talk hours reset every billing cycle. Change plan anytime.</div>
        <div>
          <BillingToggle value={billing} onChange={setBilling} />
        </div>
        <PlanRadios plans={plans} value={plan} onChange={setPlan} billing={billing} />
      </div>
      <section aria-labelledby="summary-title" className="vf-card w-full p-[28px] lg:w-[400px]">
        <h2 id="summary-title" className="m-0 mb-[10px] text-[16px] font-bold">
          Order summary
        </h2>
        <Row label="Plan" value={p ? `${p.name}, ${billing}` : '…'} />
        <Row label="Talk hours" value={p ? `${p.hours} each month` : '…'} />
        <Row label="Bible versions" value={p ? (p.versions === 'all' ? 'All available' : String(p.versions)) : '…'} />
        <Row label="Songs" value="Shared library" />
        <div className="mt-[10px] flex items-baseline justify-between border-t border-line pt-[14px]">
          <span className="text-[15px] font-semibold">Total today</span>
          <span className={unavailable ? 'text-[15px] font-semibold text-muted-2' : 'text-[28px] font-bold'}>{price ?? PRICE_UNAVAILABLE}</span>
        </div>
        <button
          type="button"
          onClick={() => void start(plan, billing)}
          disabled={busy || !p || unavailable}
          aria-busy={busy || undefined}
          className="mt-[18px] flex h-[52px] w-full items-center justify-center gap-[10px] rounded-[26px] border-0 bg-black font-[inherit] text-[16px] font-medium text-white"
        >
          <IconCard size={20} />
          {busy ? 'Opening secure checkout…' : unavailable ? 'Not available yet' : 'Continue to secure payment'}
        </button>
        <MutationError error={error} action="Starting payment" />
        <div className="vf-muted mt-[14px] text-center">Secured by Paystack. Pay by card; Google Pay is offered at checkout when your device and card support it.</div>
        <div className="vf-muted mt-[8px] text-center">
          Google Pay appears when your device and card support it. Renews every {billing === 'monthly' ? 'month' : 'year'}. Cancel anytime.
        </div>
      </section>
    </div>
  );
}
