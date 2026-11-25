import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SeoPage } from '@/components/pages/Site';

export const metadata: Metadata = { title: 'Landing SEO' };

/** Design 67. */
export default function Page() {
  return (
    <Suspense>
      <SeoPage />
    </Suspense>
  );
}
