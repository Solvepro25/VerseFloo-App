import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BibleSourcePage } from '@/components/pages/Content';

export const metadata: Metadata = { title: 'Bible source' };

/** Design 71. */
export default function Page() {
  return (
    <Suspense>
      <BibleSourcePage />
    </Suspense>
  );
}
