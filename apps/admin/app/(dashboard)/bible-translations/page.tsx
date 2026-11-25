import type { Metadata } from 'next';
import { Suspense } from 'react';
import { TranslationsPage } from '@/components/pages/Content';

export const metadata: Metadata = { title: 'Bible translations' };

/** Design 61. */
export default function Page() {
  return (
    <Suspense>
      <TranslationsPage />
    </Suspense>
  );
}
