'use client';

import { brand } from '@versefloo/config';
import { Button } from '@versefloo/ui';

/** Offline fallback served by the service worker when a navigation fails. */
export default function OfflinePage() {
  return (
    <main id="main" className="flex min-h-dvh items-center justify-center bg-page p-[24px]">
      <div className="vf-card max-w-[420px] p-[28px] text-center">
        <h1 className="m-0 text-[18px] font-bold">You are offline</h1>
        <p className="vf-muted mb-[18px] mt-[8px] text-[14px] leading-[22px]">{brand.name} will be back as soon as your connection returns.</p>
        <Button variant="dark" onClick={() => window.location.reload()}>
          Try again
        </Button>
      </div>
    </main>
  );
}
