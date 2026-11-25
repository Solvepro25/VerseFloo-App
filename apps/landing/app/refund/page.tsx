import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getLegalDoc } from '@/lib/legal';

export const metadata: Metadata = { title: 'Refund policy', alternates: { canonical: '/refund' } };

/** Design 84 · 85 · 86. Copy lives in content/legal/refund.md. */
export default async function RefundPage() {
  return <LegalPage doc={await getLegalDoc('refund')} />;
}
