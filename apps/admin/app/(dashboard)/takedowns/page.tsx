import type { Metadata } from 'next';
import { Suspense } from 'react';
import { TakedownsPage } from '@/components/pages/Content';

export const metadata: Metadata = { title: 'Takedown requests' };

/** Design 70. */
export default function Page() {
  return (
    <Suspense>
      <TakedownsPage />
    </Suspense>
  );
}
