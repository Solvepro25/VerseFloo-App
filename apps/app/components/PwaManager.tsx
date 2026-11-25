'use client';

import { useEffect, useRef } from 'react';
import { brand } from '@versefloo/config';
import { useToast } from '@versefloo/ui';

type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

/**
 * Registers /sw.js (production builds only), shows an "update available" toast when a new
 * worker is waiting, and offers installation when the browser fires beforeinstallprompt.
 */
export function PwaManager() {
  const toast = useToast();
  const shown = useRef(false);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    if (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_SW_DEV !== 'true') return;

    // reload only after the user accepted an update; the first install also fires
    // controllerchange (clients.claim) and must not reload the page
    let userAccepted = false;
    let refreshing = false;
    const onController = () => {
      if (!userAccepted || refreshing) return;
      refreshing = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onController);

    const offerUpdate = (worker: ServiceWorker) => {
      if (shown.current) return;
      shown.current = true;
      toast.show('A new version is available.', {
        action: {
          label: 'Refresh',
          onClick: () => {
            userAccepted = true;
            worker.postMessage({ type: 'SKIP_WAITING' });
          },
        },
      });
    };

    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          w?.addEventListener('statechange', () => {
            if (w.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(w);
          });
        });
        // check for updates when the app regains focus
        const onVisible = () => document.visibilityState === 'visible' && void reg.update();
        document.addEventListener('visibilitychange', onVisible);
      })
      .catch(() => {
        /* registration failure is non-fatal: the app works without offline support */
      });

    const onInstallable = (e: Event) => {
      e.preventDefault();
      const evt = e as InstallPromptEvent;
      toast.show(`Install ${brand.name} as an app on this device.`, {
        action: { label: 'Install', onClick: () => void evt.prompt() },
        durationMs: 12000,
      });
    };
    window.addEventListener('beforeinstallprompt', onInstallable);
    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onController);
      window.removeEventListener('beforeinstallprompt', onInstallable);
    };
  }, [toast]);

  return null;
}
