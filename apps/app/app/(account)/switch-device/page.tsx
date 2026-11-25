import type { Metadata } from 'next';
import { SwitchDevice } from '@/components/account/AccountStates';
import { StandaloneShell } from '@/components/shell/StandaloneShell';

export const metadata: Metadata = { title: 'Switch device' };

/** Design 20 / 25. */
export default function SwitchDevicePage() {
  return (
    <StandaloneShell label="Switch device">
      <SwitchDevice />
    </StandaloneShell>
  );
}
