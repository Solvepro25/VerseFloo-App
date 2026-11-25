import type { Metadata } from 'next';
import { UsageAndPlan } from '@/components/account/Billing';

export const metadata: Metadata = { title: 'Usage and plan' };

/** Design 13 / 29. */
export default function UsagePage() {
  return <UsageAndPlan />;
}
