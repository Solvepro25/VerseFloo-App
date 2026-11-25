import type { Metadata } from 'next';
import { LiveConsole } from '@/components/console/LiveConsole';

export const metadata: Metadata = { title: 'Live console' };

/** Design 0 / 1 (and the trial variant 48 / 59, driven by subscription status). */
export default function ConsolePage() {
  return <LiveConsole />;
}
