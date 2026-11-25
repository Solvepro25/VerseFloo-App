import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PlansPage } from '@/components/pages/Pricing';

export const metadata: Metadata = { title: 'Plans and pricing' };

/** Design 56. */
export default function Page() {
  return (
    <Suspense>
      <PlansPage />
    </Suspense>
  );
}
