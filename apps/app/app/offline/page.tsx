import type { Metadata } from 'next';
import { brand } from '@versefloo/config';
import { IconWifi, LogoMark } from '@versefloo/ui';
import { RetryButton } from './RetryButton';

export const metadata: Metadata = { title: 'Offline' };
export const dynamic = 'force-static';

/** Offline fallback served by the service worker when a navigation fails. Copy follows design 46 ("You are offline"). */
export default function OfflinePage() {
  return (
    <main id="main" className="flex min-h-dvh items-center justify-center bg-page p-[24px]">
      <div className="vf-card max-w-[420px] p-[28px] text-center">
        <div className="mx-auto mb-[16px] flex w-fit items-center gap-[10px]">
          <LogoMark />
          <span className="text-[18px] font-bold">{brand.name}</span>
        </div>
        <div className="mx-auto mb-[16px] flex h-[56px] w-[56px] items-center justify-center rounded-full bg-red-bg text-red-fg">
          <IconWifi size={26} />
        </div>
        <h1 className="m-0 text-[18px] font-bold">You are offline</h1>
        <p className="vf-muted mb-[18px] mt-[8px] text-[14px] leading-[22px]">{brand.name} will reconnect by itself.</p>
        <RetryButton />
      </div>
    </main>
  );
}
