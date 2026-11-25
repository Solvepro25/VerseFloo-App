import type { Metadata } from 'next';
import { Authenticator } from './Authenticator';

export const metadata: Metadata = { title: 'Authenticator' };

/** Design 72. */
export default function AuthenticatorPage() {
  return (
    <main id="main" className="flex min-h-dvh items-center justify-center bg-page">
      <Authenticator />
    </main>
  );
}
