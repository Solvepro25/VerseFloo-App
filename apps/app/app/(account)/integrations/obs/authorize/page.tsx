import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ObsAuthorize } from '@/components/integrations/ObsAuthorize';
import { StandaloneShell } from '@/components/shell/StandaloneShell';

/** The address contains a one-time code, so it must not be sent to other sites or indexed. */
export const metadata: Metadata = { title: 'Connect OBS Studio', referrer: 'no-referrer', robots: { index: false, follow: false } };

export default function ObsAuthorizePage() {
  return (
    <StandaloneShell label="Connect OBS Studio">
      <Suspense>
        <ObsAuthorize />
      </Suspense>
    </StandaloneShell>
  );
}
