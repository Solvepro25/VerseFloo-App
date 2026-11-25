import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SwitchUnavailable } from '@/components/account/AccountStates';
import { StandaloneShell } from '@/components/shell/StandaloneShell';

export const metadata: Metadata = { title: 'Switch not available' };

/** Design 22 / 26. */
export default function SwitchUnavailablePage() {
  return (
    <StandaloneShell label="Switch device">
      <Suspense>
        <SwitchUnavailable />
      </Suspense>
    </StandaloneShell>
  );
}
