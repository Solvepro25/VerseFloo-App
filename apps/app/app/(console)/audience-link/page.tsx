import type { Metadata } from 'next';
import { StandaloneShell } from '@/components/shell/StandaloneShell';
import { AudienceLinkCard } from './AudienceLink';

export const metadata: Metadata = { title: 'Audience screen' };

/** Design 38 / 53. */
export default function AudienceLinkPage() {
  return (
    <StandaloneShell label="Live console">
      <AudienceLinkCard />
    </StandaloneShell>
  );
}
