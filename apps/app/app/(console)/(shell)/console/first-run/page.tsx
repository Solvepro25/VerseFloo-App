import type { Metadata } from 'next';
import { Suspense } from 'react';
import { FirstRun } from '@/components/console/FirstRun';

export const metadata: Metadata = { title: 'Microphone' };

/** Design 39 / 54. */
export default function FirstRunPage() {
  return (
    <Suspense>
      <FirstRun />
    </Suspense>
  );
}
