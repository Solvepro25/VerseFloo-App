'use client';

import { useSearchParams } from 'next/navigation';
import { PaymentsPage } from './Customers';

export function PaymentOverride() {
  return <PaymentsPage overrideRef={useSearchParams()?.get('ref') ?? null} />;
}
