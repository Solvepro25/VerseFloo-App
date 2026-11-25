import type { Metadata } from 'next';
import { BibleVersions } from '@/components/library/BibleVersions';

export const metadata: Metadata = { title: 'Bible versions' };

/** Design 14 / 15 and trial 50 / 60. */
export default function BibleVersionsPage() {
  return <BibleVersions />;
}
