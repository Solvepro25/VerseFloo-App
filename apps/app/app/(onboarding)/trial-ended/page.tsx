import type { Metadata } from 'next';
import { StandaloneShell } from '@/components/shell/StandaloneShell';
import { TrialEnded } from '../OnboardingCards';

export const metadata: Metadata = { title: 'Trial ended' };

/** Design 6 / 9. */
export default function TrialEndedPage() {
  return (
    <StandaloneShell label="Trial ended">
      <TrialEnded />
    </StandaloneShell>
  );
}
