import type { Metadata } from 'next';
import { Suspense } from 'react';
import { TeamPage } from '@/components/pages/Platform';

export const metadata: Metadata = { title: 'Admin team' };

/** Design 66. */
export default function Page() {
  return (
    <Suspense>
      <TeamPage />
    </Suspense>
  );
}
