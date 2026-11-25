import type { Metadata } from 'next';
import { Suspense } from 'react';
import { StandaloneShell } from '@/components/shell/StandaloneShell';
import { PaymentResult } from './PaymentResult';

export const metadata: Metadata = { title: 'Payment' };

/** Design 7 / 10. */
export default function PaymentResultPage() {
  return (
    <StandaloneShell label="Payment">
      <Suspense>
        <PaymentResult />
      </Suspense>
    </StandaloneShell>
  );
}
