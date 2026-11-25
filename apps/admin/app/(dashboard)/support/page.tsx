import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SupportPage } from '@/components/pages/Site';

export const metadata: Metadata = { title: 'Support inbox' };

/** Design 64. */
export default function Page() {
  return (
    <Suspense>
      <SupportPage />
    </Suspense>
  );
}
