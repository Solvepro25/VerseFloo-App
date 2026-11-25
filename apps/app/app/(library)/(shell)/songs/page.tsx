import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SongLibrary } from '@/components/library/SongLibrary';

export const metadata: Metadata = { title: 'Song library' };

/** Design 11 / 17. */
export default function SongsPage() {
  return (
    <Suspense>
      <SongLibrary />
    </Suspense>
  );
}
