'use client';

import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { brand } from '@versefloo/config';
import { Button, IconClock, IconClose, IconLock, PageHeader, cx, useToast } from '@versefloo/ui';
import { useShowAllStates } from '@/components/common/States';
import { useMicPermission, useMicrophone } from '@/lib/use-microphone';

const TIP_KEY = 'vf-tab-tip-seen';

function Tile({ tone, icon, title, body, left, children }: { tone: 'blue' | 'red' | 'amber'; icon: ReactNode; title: string; body: ReactNode; left?: boolean; children: ReactNode }) {
  const t = { blue: 'bg-blue-bg text-blue-fg', red: 'bg-red-bg text-red-fg', amber: 'bg-amber-bg text-amber-fg' }[tone];
  return (
    <section className="vf-card box-border p-[28px] text-center lg:flex-1" aria-labelledby={`${tone}-t`}>
      <div aria-hidden="true" className={cx('mx-auto mb-[16px] flex h-[56px] w-[56px] items-center justify-center rounded-full', t)}>
        {icon}
      </div>
      <h2 id={`${tone}-t`} className="m-0 text-[18px] font-bold">
        {title}
      </h2>
      <div className={cx('vf-muted mb-[18px] mt-[8px] text-[14px] leading-[22px]', left && 'text-left')}>{body}</div>
      {children}
    </section>
  );
}

/** Design 39 (desktop) / 54 (tablet): microphone permission and the keep-tab-open tip. */
export function FirstRun() {
  const router = useRouter();
  const toast = useToast();
  const all = useShowAllStates();
  const [permission, setPermission] = useMicPermission();
  const mic = useMicrophone();

  const request = async () => {
    const ok = await mic.start();
    mic.stop();
    if (ok) {
      setPermission('granted');
      toast.success('Microphone allowed.');
      router.push('/console');
    } else {
      setPermission('denied');
      toast.error('The microphone is still blocked.');
    }
  };

  const allow = (
    <Tile key="allow" tone="blue" icon={<IconLock size={26} />} title="Allow the microphone" body={`${brand.name} listens only after you tap Speak now. We do not keep recordings.`}>
      <Button variant="dark" size="lg" block onClick={() => void request()}>
        Allow microphone
      </Button>
    </Tile>
  );
  const blocked = (
    <Tile
      key="blocked"
      tone="red"
      icon={<IconClose size={26} />}
      title="Microphone is blocked"
      left
      body={
        <ol className="m-0 list-none p-0">
          <li>1. Click the lock icon in the address bar.</li>
          <li>2. Set Microphone to Allow.</li>
          <li>3. Reload this page.</li>
        </ol>
      }
    >
      <Button size="lg" block onClick={() => void request()}>
        Try again
      </Button>
    </Tile>
  );
  const tip = (
    <Tile key="tip" tone="amber" icon={<IconClock size={26} />} title="Keep this tab open" body={`${brand.name} stops listening if the tab sleeps or the device locks. We keep the screen awake while you listen.`}>
      <Button
        size="lg"
        block
        onClick={() => {
          try {
            localStorage.setItem(TIP_KEY, '1');
          } catch {
            /* ignore */
          }
          router.push('/console');
        }}
      >
        Got it
      </Button>
    </Tile>
  );

  const cards = all ? [allow, blocked, tip] : permission === 'denied' ? [blocked, tip] : permission === 'granted' ? [tip] : [allow, tip];

  return (
    <>
      <PageHeader title="Live console" subtitle="First run and microphone" />
      <div className="flex w-full flex-col gap-[20px] lg:flex-row lg:items-start">{cards}</div>
      {permission === 'unsupported' ? (
        <p role="alert" className="m-0 text-[13px] text-danger">
          This browser cannot use a microphone. Try the latest Chrome, Edge or Safari.
        </p>
      ) : null}
    </>
  );
}
