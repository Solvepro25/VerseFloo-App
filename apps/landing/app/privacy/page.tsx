import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getLegalDoc } from '@/lib/legal';

export const metadata: Metadata = { title: 'Privacy Policy', alternates: { canonical: '/privacy' } };

/** Design 78 · 79 · 80. Copy lives in content/legal/privacy.md. */
export default async function PrivacyPage() {
  return <LegalPage doc={await getLegalDoc('privacy')} />;
}
