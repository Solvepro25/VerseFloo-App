import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PaymentsPage } from '@/components/pages/Customers';

export const metadata: Metadata = { title: 'Payments' };

/** Design 55. */
export default function Page() {
  return (
    <Suspense>
      <PaymentsPage />
    </Suspense>
  );
}
