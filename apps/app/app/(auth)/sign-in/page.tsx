import type { Metadata } from 'next';
import { Suspense } from 'react';
import { StandaloneShell } from '@/components/shell/StandaloneShell';
import { SignInForm } from './SignInForm';

export const metadata: Metadata = { title: 'Sign in' };

export default function SignInPage() {
  return (
    <StandaloneShell label="Sign in">
      <Suspense>
        <SignInForm />
      </Suspense>
    </StandaloneShell>
  );
}
