import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OverviewPage } from '@/components/pages/Customers';

export const metadata: Metadata = { title: 'Overview' };

/** Design 44. */
export default function Page() {
  return (
    <Suspense>
      <OverviewPage />
    </Suspense>
  );
}
