import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LanguagesPage } from '@/components/pages/Platform';

export const metadata: Metadata = { title: 'Languages' };

/** Design 65. */
export default function Page() {
  return (
    <Suspense>
      <LanguagesPage />
    </Suspense>
  );
}
