'use client';

import { useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { errorMessage, isNotConnected } from '@versefloo/api-types';
import { ErrorState, NotConnected, PageSkeleton } from '@versefloo/ui';

/**
 * Several design screens show mutually exclusive states side by side (payment result, account
 * states, microphone first run, switch unavailable). In the product only the live state is shown;
 * `?states=all` renders every state exactly as the design board does, for review and visual tests.
 */
export function useShowAllStates() {
  return useSearchParams()?.get('states') === 'all';
}

/** Standard loading / error / not-connected handling for a query-backed section. */
export function QueryState({
  isLoading,
  error,
  onRetry,
  action = 'This page',
  skeleton,
  children,
}: {
  isLoading: boolean;
  error: unknown;
  onRetry?: () => void;
  action?: string;
  skeleton?: ReactNode;
  children: ReactNode;
}) {
  if (isLoading) return <>{skeleton ?? <PageSkeleton />}</>;
  if (error) {
    if (isNotConnected(error)) return <NotConnected action={action} />;
    return <ErrorState body={errorMessage(error)} onRetry={onRetry} />;
  }
  return <>{children}</>;
}

/** Inline result of a mutation: the not-connected notice or an error line. */
export function MutationError({ error, action }: { error: unknown; action: string }) {
  if (!error) return null;
  if (isNotConnected(error)) return <NotConnected action={action} className="mt-[12px] text-left" />;
  return (
    <div role="alert" className="mt-[12px] text-[13px] text-danger">
      {errorMessage(error)}
    </div>
  );
}
