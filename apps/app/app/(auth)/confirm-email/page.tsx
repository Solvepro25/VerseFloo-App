import type { Metadata } from 'next';
import { StandaloneShell } from '@/components/shell/StandaloneShell';
import { ConfirmEmail } from './ConfirmEmail';

export const metadata: Metadata = { title: 'Confirm your email' };

export default function ConfirmEmailPage() {
  return (
    <StandaloneShell label="Step 2 of 2 · Confirm your email">
      <ConfirmEmail />
    </StandaloneShell>
  );
}
