import type { Metadata } from 'next';
import { BillingAndReceipts } from '@/components/account/Billing';

export const metadata: Metadata = { title: 'Billing and receipts' };

/** Design 21 / 34. */
export default function BillingPage() {
  return <BillingAndReceipts />;
}
