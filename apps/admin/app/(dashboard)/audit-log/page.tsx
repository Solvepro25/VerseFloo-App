import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuditLogPage } from '@/components/pages/Platform';

export const metadata: Metadata = { title: 'Audit log' };

/** Design 73. */
export default function Page() {
  return (
    <Suspense>
      <AuditLogPage />
    </Suspense>
  );
}
