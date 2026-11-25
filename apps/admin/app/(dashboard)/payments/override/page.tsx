import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PaymentOverride } from '@/components/pages/PaymentOverride';

export const metadata: Metadata = { title: 'Payment override' };

/** Design 74: override dialog over the payments page (Super Admin only). */
export default function Page() {
  return (
    <Suspense>
      <PaymentOverride />
    </Suspense>
  );
}
