import type { Metadata } from 'next';
import { TermsUpdate } from '@/components/account/AccountStates';

export const metadata: Metadata = { title: 'Terms update' };

/** Design 23 / 35. */
export default function TermsUpdatePage() {
  return <TermsUpdate />;
}
