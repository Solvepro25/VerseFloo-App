import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SongCataloguePage } from '@/components/pages/Content';

export const metadata: Metadata = { title: 'Song catalogue' };

/** Design 62. */
export default function Page() {
  return (
    <Suspense>
      <SongCataloguePage />
    </Suspense>
  );
}
