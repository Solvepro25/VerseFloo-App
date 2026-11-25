'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { brand } from '@versefloo/config';
import { EmptyState, IconAlert, IconBook, IconClock, IconCpu, IconGlobe, IconWifi, PageHeader, PageSkeleton, cx, textLinkClass } from '@versefloo/ui';
import { useShowAllStates } from '@/components/common/States';
import { useAccount, useConsoleStatus, useSubscription } from '@/lib/queries';

type Tone = 'amber' | 'red' | 'blue';
export type Warning = { id: string; tone: Tone; icon: ReactNode; title: string; body: string; action?: { label: string; href: string } };

export function WarningCard({ w }: { w: Warning }) {
  const t = { amber: 'bg-amber-bg text-amber-fg', red: 'bg-red-bg text-red-fg', blue: 'bg-blue-bg text-blue-fg' }[w.tone];
  return (
    <div role={w.tone === 'red' ? 'alert' : 'status'} className="vf-card box-border flex w-full items-start gap-[14px] p-[16px] lg:flex-1">
      <div aria-hidden="true" className={cx('flex h-[40px] w-[40px] flex-none items-center justify-center rounded-[12px]', t)}>
        {w.icon}
      </div>
      <div className="flex-1">
        <div className="text-[14px] font-bold">{w.title}</div>
        <div className="vf-muted mt-[2px] text-[13px] leading-[20px]">{w.body}</div>
      </div>
      {w.action ? (
        <Link href={w.action.href} className={cx(textLinkClass, 'whitespace-nowrap')}>
          {w.action.label}
        </Link>
      ) : null}
    </div>
  );
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Builds the active warnings from subscription, pipeline status, language and connectivity. */
export function useWarnings(all: boolean) {
  const { data: sub } = useSubscription();
  const { data: status } = useConsoleStatus();
  const { data: account } = useAccount();
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const u = () => setOnline(navigator.onLine);
    u();
    window.addEventListener('online', u);
    window.addEventListener('offline', u);
    return () => {
      window.removeEventListener('online', u);
      window.removeEventListener('offline', u);
    };
  }, []);

  const used = sub ? sub.hoursUsed / Math.max(sub.hoursIncluded, 0.0001) : 0;
  const lang = account?.language ?? 'Yoruba';
  const left: Warning[] = [];
  const right: Warning[] = [];
  if (all || (used >= 0.8 && used < 1))
    left.push({ id: 'hours80', tone: 'amber', icon: <IconClock size={20} />, title: '80% of your talk hours used', body: all ? '2.4 of 3 hours used this cycle.' : `${fmt(sub?.hoursUsed ?? 0)} of ${fmt(sub?.hoursIncluded ?? 0)} hours used this cycle.`, action: { label: 'Upgrade', href: '/usage' } });
  if (all || used >= 1)
    left.push({ id: 'hours100', tone: 'red', icon: <IconAlert size={20} />, title: 'Talk hours used up', body: 'Your service keeps running. The next session needs an upgrade or the next cycle.', action: { label: 'Upgrade', href: '/usage' } });
  if (all || status?.usingBackupSpeech)
    left.push({ id: 'backup', tone: 'amber', icon: <IconWifi size={20} />, title: 'Using the backup speech service', body: 'The main service is slow. Listening continues.' });
  if (all || status?.speechSupportedForLanguage === false)
    left.push({ id: 'lang', tone: 'blue', icon: <IconGlobe size={20} />, title: `Speech is not available for ${all ? 'Yoruba' : lang} yet`, body: 'Manual controls still work. Tap a verse or song to show it.' });
  if (all || status?.bibleSourceUnavailable)
    right.push({ id: 'bible', tone: 'amber', icon: <IconBook size={20} />, title: 'Bible source is unavailable', body: 'Showing the last verse. You can show it in KJV instead.', action: { label: 'Show in KJV', href: '/console?version=KJV' } });
  if (all || !online)
    right.push({ id: 'offline', tone: 'red', icon: <IconWifi size={20} />, title: 'You are offline', body: `Showing the last content. ${brand.name} will reconnect by itself.` });
  if (all || status?.paraphrasePaused)
    right.push({ id: 'paraphrase', tone: 'blue', icon: <IconCpu size={20} />, title: 'Paraphrase suggestions are paused', body: 'References and voice commands still work.' });
  return { left, right, ready: !!sub && !!status };
}

/** Design 46 (desktop) / 58 (tablet). */
export function Warnings() {
  const all = useShowAllStates();
  const { left, right, ready } = useWarnings(all);
  return (
    <>
      <PageHeader title="Live console" subtitle="Warnings and degraded modes" />
      {!ready && !all ? (
        <PageSkeleton cards={2} />
      ) : left.length + right.length === 0 ? (
        <div className="vf-card">
          <EmptyState title="Everything is working" body="No warnings right now. Speech, Bible text and your connection are all fine." />
        </div>
      ) : (
        <div className="flex flex-col gap-[14px] lg:flex-row lg:items-start lg:gap-[20px]">
          <div className="flex flex-col gap-[14px] lg:flex-1">{left.map((w) => <WarningCard key={w.id} w={w} />)}</div>
          <div className="flex flex-col gap-[14px] lg:flex-1">{right.map((w) => <WarningCard key={w.id} w={w} />)}</div>
        </div>
      )}
    </>
  );
}
