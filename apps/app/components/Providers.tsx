'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { isNotConnected } from '@versefloo/api-types';
import { ToastProvider } from '@versefloo/ui';
import { isDemo } from '@/services';
import { setDemoSubscription } from '@/services/mock';
import { PwaManager } from './PwaManager';

const DEMO_KEY = 'vf-demo-subscription';
const DEMO_STATES = ['active', 'trialing', 'trial-ended', 'grace', 'expired', 'paused'] as const;
type DemoState = (typeof DEMO_STATES)[number];

/**
 * Demo mode only: `?demo=trialing` (or active, trial-ended, grace, expired, paused) switches the
 * mock subscription so every design state can be reviewed. Persisted for the tab session.
 */
function applyDemoState() {
  if (!isDemo || typeof window === 'undefined') return;
  const fromUrl = new URLSearchParams(window.location.search).get('demo');
  let state: string | null = fromUrl;
  try {
    if (fromUrl) sessionStorage.setItem(DEMO_KEY, fromUrl);
    else state = sessionStorage.getItem(DEMO_KEY);
  } catch {
    /* storage blocked */
  }
  if (state && (DEMO_STATES as readonly string[]).includes(state)) setDemoSubscription(state as DemoState);
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => {
    applyDemoState();
    return new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: 30_000,
          refetchOnWindowFocus: false,
          // never retry calls that can only succeed with the real backend
          retry: (count, e) => !isNotConnected(e) && count < 2,
        },
        mutations: { retry: false },
      },
    });
  });
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        {children}
        {isDemo ? <DemoNotice /> : null}
        <PwaManager />
      </ToastProvider>
    </QueryClientProvider>
  );
}

/** Small persistent notice: demo data, nothing irreversible will happen. */
function DemoNotice() {
  const pathname = usePathname() ?? '';
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    try {
      setHidden(sessionStorage.getItem('vf-demo-notice') === 'hidden');
    } catch {
      /* ignore */
    }
  }, []);
  // never on the projector
  if (hidden || /^\/(present|audience)\//.test(pathname)) return null;
  return (
    <div
      role="note"
      className="fixed bottom-[12px] left-[12px] z-50 max-md:bottom-[calc(76px+env(safe-area-inset-bottom))] flex items-center gap-[8px] rounded-[999px] border border-amber-bg bg-[#FBF4E4] px-[12px] py-[6px] text-[12px] font-semibold text-amber-fg shadow-[0_2px_8px_rgba(27,35,64,.08)] print:hidden"
    >
      Demo data · not connected to backend
      <button
        type="button"
        aria-label="Hide demo notice"
        className="border-0 bg-transparent p-0 text-[14px] leading-none text-amber-fg"
        onClick={() => {
          setHidden(true);
          try {
            sessionStorage.setItem('vf-demo-notice', 'hidden');
          } catch {
            /* ignore */
          }
        }}
      >
        ×
      </button>
    </div>
  );
}
