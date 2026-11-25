import type { Metadata } from 'next';
import { YourData } from '@/components/account/YourData';

export const metadata: Metadata = { title: 'Your data' };

/** Design 30 / 40. */
export default function DataPage() {
  return <YourData />;
}
