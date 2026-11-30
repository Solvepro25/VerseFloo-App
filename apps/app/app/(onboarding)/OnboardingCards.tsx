'use client';

import { useState } from 'react';
import type { Billing, PlanId } from '@versefloo/api-types';
import { pricing } from '@versefloo/config';
import { ButtonLink, Button, IconCheck, IconClock, Skeleton } from '@versefloo/ui';
import { PlanRadios } from '@/components/common/PlanPicker';
import { MutationError } from '@/components/common/States';
import { StatTile } from '@/components/shell/StandaloneShell';
import { useAccount, useContributions, usePlans, useServices, useSubscription, useVersions } from '@/lib/queries';
import { useCheckout } from './plan/PlanCheckout';

const trial = pricing.trial;
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Design 5 (desktop) / 8 (tablet). */
export function TrialStarted() {
  const { data: account } = useAccount();
  const { data: sub } = useSubscription();
  const { data: versions } = useVersions();
  const version = versions?.find((v) => v.state === 'default')?.code ?? account?.defaultVersion;
  return (
    <div className="vf-card w-full max-w-[560px] p-[24px] text-center sm:p-[40px]">
      <div aria-hidden="true" className="mx-auto mb-[16px] flex h-[56px] w-[56px] items-center justify-center rounded-full bg-green-bg text-green-fg">
        <IconCheck size={26} />
      </div>
      <h1 className="m-0 text-center text-[26px] font-bold">Your free trial has started</h1>
      <p className="vf-muted mb-[22px] mt-[8px] text-center text-[14px]">Welcome, {account?.name ?? '…'}. Here is what you get.</p>
      <div className="flex gap-[12px]">
        <StatTile value={`${trial.days} days`} label={sub?.trialEndsAt ? `Ends ${sub.trialEndsAt}` : '…'} />
        <StatTile value={`${trial.hours} hour`} label="Talk time" />
        <StatTile value={`${trial.bibleVersions} version`} label={version ?? '…'} />
      </div>
      <div className="h-[24px]" />
      <ButtonLink href="/console" variant="dark" size="lg" block>
        Open the live console
      </ButtonLink>
      <div className="vf-muted mt-[14px] text-center text-[13px]">No card needed. We will remind you before it ends.</div>
    </div>
  );
}

/** Design 6 (desktop) / 9 (tablet). */
export function TrialEnded() {
  const { data: sub } = useSubscription();
  const { data: history } = useServices();
  const { data: added } = useContributions();
  const { data: plans } = usePlans();
  const [plan, setPlan] = useState<PlanId>('starter');
  const billing: Billing = 'monthly';
  const { start, error, busy } = useCheckout();
  return (
    <div className="vf-card box-border w-full max-w-[724px] p-[24px] sm:p-[36px] lg:max-w-[720px]">
      <div aria-hidden="true" className="mx-auto mb-[16px] flex h-[56px] w-[56px] items-center justify-center rounded-full bg-amber-bg text-amber-fg">
        <IconClock size={26} />
      </div>
      <h1 className="m-0 text-center text-[26px] font-bold">Your free trial has ended</h1>
      <p className="vf-muted mb-[22px] mt-[8px] text-center text-[14px]">Pick a plan to keep going. Your songs and settings are saved.</p>
      <div className="flex gap-[12px]">
        {sub && history && added ? (
          <>
            <StatTile value={`${fmt(sub.hoursUsed)} of ${fmt(sub.hoursIncluded)} hour`} label="used" />
            <StatTile value={`${history.services.length} services`} label="run" />
            <StatTile value={`${added.length} songs`} label="added" />
          </>
        ) : (
          <Skeleton className="h-[68px] w-full rounded-[12px]" />
        )}
      </div>
      <div className="h-[20px]" />
      <PlanRadios plans={plans} value={plan} onChange={setPlan} billing={billing} />
      <div className="h-[20px]" />
      <Button variant="dark" size="lg" block loading={busy} onClick={() => void start(plan, billing)}>
        Continue to payment
      </Button>
      <MutationError error={error} action="Starting payment" />
      <div className="vf-muted mt-[12px] text-center text-[13px]">You will pay securely through Paystack (card, or Google Pay where your device supports it).</div>
    </div>
  );
}
