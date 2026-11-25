import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProvidersPage } from '@/components/pages/Platform';

export const metadata: Metadata = { title: 'AI providers' };

/** Design 63. */
export default function Page() {
  return (
    <Suspense>
      <ProvidersPage />
    </Suspense>
  );
}
