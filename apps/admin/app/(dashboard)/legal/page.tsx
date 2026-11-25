import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LegalPagesPage } from '@/components/pages/Site';

export const metadata: Metadata = { title: 'Legal pages' };

/** Design 68. */
export default function Page() {
  return (
    <Suspense>
      <LegalPagesPage />
    </Suspense>
  );
}
