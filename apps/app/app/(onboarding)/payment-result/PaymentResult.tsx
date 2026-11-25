'use client';

import { useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { isNotConnected } from '@versefloo/api-types';
import { brand } from '@versefloo/config';
import { ButtonLink, IconClose, IconCheck, NotConnected, cx } from '@versefloo/ui';
import { useShowAllStates } from '@/components/common/States';
import { StateCard } from '@/components/shell/StandaloneShell';
import { usePaymentStatus } from '@/lib/queries';

function Confirming({ reference }: { reference: string }) {
  return (
    <StateCard tone="spinner" icon={null} title="Confirming your payment" className="flex-1">
      <p className="vf-muted mb-[14px] mt-[8px] text-[14px]">This usually takes a few seconds. Please keep this page open.</p>
      <div className="vf-muted">Reference {reference}</div>
    </StateCard>
  );
}

function Confirmed({ label, nextRenewal }: { label: string; nextRenewal: string | null }) {
  return (
    <StateCard tone="green" icon={<IconCheck size={26} />} title="Payment confirmed" className="flex-1">
      <p className="vf-muted mb-[18px] mt-[8px] text-[14px]">
        {label}
        {nextRenewal ? (
          <>
            <br />
            Next renewal {nextRenewal}
          </>
        ) : null}
      </p>
      <ButtonLink href="/console" variant="dark" size="lg" block>
        Open the live console
      </ButtonLink>
    </StateCard>
  );
}

function Failed() {
  return (
    <StateCard tone="red" icon={<IconClose size={26} />} title="Your payment did not go through" className="flex-1">
      <p className="vf-muted mb-[18px] mt-[8px] text-[14px]">
        Google Pay may not be available on this device, or the card was declined. You have not been charged.
      </p>
      <ButtonLink href="/plan" variant="dark" size="lg" block>
        Try again
      </ButtonLink>
      <div className="h-[8px]" />
      <ButtonLink href={`mailto:${brand.supportEmail}?subject=${encodeURIComponent('Payment did not go through')}`} size="lg" block>
        Contact support
      </ButtonLink>
    </StateCard>
  );
}

function Row({ children, all }: { children: ReactNode; all: boolean }) {
  return <div className={cx('flex w-full flex-col gap-[20px]', all ? 'lg:flex-row lg:items-start' : 'max-w-[560px]')}>{children}</div>;
}

/** Design 7 (desktop) / 10 (tablet). Reference comes from the Paystack callback (?reference= or ?trxref=). */
export function PaymentResult() {
  const params = useSearchParams();
  const all = useShowAllStates();
  const reference = params?.get('reference') ?? params?.get('trxref') ?? null;
  const { data, error, isLoading } = usePaymentStatus(all ? null : reference);

  if (all)
    return (
      <Row all>
        <Confirming reference="WA-8F2K41" />
        <Confirmed label="Starter, monthly · $29.99" nextRenewal="Dec 7" />
        <Failed />
      </Row>
    );
  if (!reference)
    return (
      <Row all={false}>
        <Failed />
      </Row>
    );
  if (error)
    return (
      <Row all={false}>
        {isNotConnected(error) ? <NotConnected action="Checking your payment" /> : <Failed />}
      </Row>
    );
  return (
    <Row all={false}>
      {isLoading || !data || data.status === 'pending' ? (
        <Confirming reference={reference} />
      ) : data.status === 'success' ? (
        <Confirmed label={`${data.planLabel} · ${data.amount}`} nextRenewal={data.nextRenewal} />
      ) : (
        <Failed />
      )}
    </Row>
  );
}
