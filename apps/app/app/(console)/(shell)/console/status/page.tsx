import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Warnings } from '@/components/console/Warnings';

export const metadata: Metadata = { title: 'Warnings' };

/** Design 46 / 58. */
export default function StatusPage() {
  return (
    <Suspense>
      <Warnings />
    </Suspense>
  );
}
