import type { Metadata } from 'next';
import { Suspense } from 'react';
import { HealthPage } from '@/components/pages/Platform';

export const metadata: Metadata = { title: 'System health' };

/** Design 69. */
export default function Page() {
  return (
    <Suspense>
      <HealthPage />
    </Suspense>
  );
}
