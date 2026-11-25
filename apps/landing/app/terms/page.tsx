import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getLegalDoc } from '@/lib/legal';

export const metadata: Metadata = { title: 'Terms of Service', alternates: { canonical: '/terms' } };

/** Design 81 · 82 · 83. Copy lives in content/legal/terms.md. */
export default async function TermsPage() {
  return <LegalPage doc={await getLegalDoc('terms')} />;
}
