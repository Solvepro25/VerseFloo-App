import type { Metadata } from 'next';
import { Suspense } from 'react';
import { StandaloneShell } from '@/components/shell/StandaloneShell';
import { SetupForm } from './SetupForm';

export const metadata: Metadata = { title: 'Set up' };

export default function SetupPage() {
  return (
    <StandaloneShell label="Step 1 of 2 · Your details">
      <Suspense>
        <SetupForm />
      </Suspense>
    </StandaloneShell>
  );
}
