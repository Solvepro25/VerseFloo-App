import type { Metadata } from 'next';
import { StandaloneShell } from '@/components/shell/StandaloneShell';
import { TrialStarted } from '../OnboardingCards';

export const metadata: Metadata = { title: 'Free trial started' };

/** Design 5 / 8. */
export default function TrialStartedPage() {
  return (
    <StandaloneShell label="Welcome">
      <TrialStarted />
    </StandaloneShell>
  );
}
