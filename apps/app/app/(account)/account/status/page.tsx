import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AccountStates } from '@/components/account/AccountStates';
import { StandaloneShell } from '@/components/shell/StandaloneShell';

export const metadata: Metadata = { title: 'Account status' };

/** Design 19 / 33. */
export default function AccountStatusPage() {
  return (
    <StandaloneShell label="Account status">
      <Suspense>
        <AccountStates />
      </Suspense>
    </StandaloneShell>
  );
}
