import type { Metadata } from 'next';
import { Suspense } from 'react';
import { StandaloneShell } from '@/components/shell/StandaloneShell';
import { PlanCheckout } from './PlanCheckout';

export const metadata: Metadata = { title: 'Choose your plan' };

/** Design 36 / 4. */
export default function PlanPage() {
  return (
    <StandaloneShell label="Choose your plan" className="md:justify-start lg:justify-center">
      <Suspense>
        <PlanCheckout />
      </Suspense>
    </StandaloneShell>
  );
}
