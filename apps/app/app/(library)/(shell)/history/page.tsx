import type { Metadata } from 'next';
import { ServiceHistory } from '@/components/library/ServiceHistory';

export const metadata: Metadata = { title: 'Service history' };

/** Design 37 / 52. */
export default function HistoryPage() {
  return <ServiceHistory />;
}
