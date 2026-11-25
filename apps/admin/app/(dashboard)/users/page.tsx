import type { Metadata } from 'next';
import { Suspense } from 'react';
import { UsersPage } from '@/components/pages/Customers';

export const metadata: Metadata = { title: 'Users' };

/** Design 45. */
export default function Page() {
  return (
    <Suspense>
      <UsersPage />
    </Suspense>
  );
}
