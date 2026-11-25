'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Avatar, IconBook, IconGauge, IconMic, IconMusic, IconSettings, LogoMark, Logo, Progress, cx, type IconProps } from '@versefloo/ui';
import { useAccount, useSubscription } from '@/lib/queries';

type NavItem = { href: string; label: string; short: string; icon: (p: IconProps) => ReactNode; match: RegExp };

export const navItems: NavItem[] = [
  { href: '/console', label: 'Live console', short: 'Console', icon: IconMic, match: /^\/(console|audience-link|history|terms-update)/ },
  { href: '/songs', label: 'Song library', short: 'Songs', icon: IconMusic, match: /^\/songs/ },
  { href: '/bible-versions', label: 'Bible versions', short: 'Bibles', icon: IconBook, match: /^\/bible-versions/ },
  { href: '/usage', label: 'Usage and plan', short: 'Usage', icon: IconGauge, match: /^\/(usage|billing)/ },
  { href: '/settings', label: 'Settings', short: 'Settings', icon: IconSettings, match: /^\/settings/ },
];

/** Sidebar plan card (design 0 / 48): plan name, hours left, progress, upgrade link. */
function PlanCard() {
  const { data: s } = useSubscription();
  if (!s) return <div className="vf-card mt-auto h-[118px] bg-page p-[16px]" aria-hidden="true" />;
  const trial = s.status === 'trialing';
  const left = Math.max(0, s.hoursIncluded - s.hoursUsed);
  const pct = s.hoursIncluded ? (left / s.hoursIncluded) * 100 : 0;
  return (
    <div className="vf-card mt-auto bg-page p-[16px]">
      <div className="vf-title text-[13px]">{trial ? 'Free trial' : `${s.plan ? s.plan[0]!.toUpperCase() + s.plan.slice(1) : 'No'} plan`}</div>
      <div className="vf-muted mb-[10px] mt-[2px]">
        {trial ? `${fmt(left)} of ${fmt(s.hoursIncluded)} hour left · ${s.trialDaysLeft} days` : `${fmt(left)} of ${fmt(s.hoursIncluded)} hours left`}
      </div>
      <Progress value={pct} label="Talk hours left" />
      <Link href={trial ? '/plan' : '/usage'} className="mt-[12px] block text-[13px] font-semibold text-maroon no-underline hover:underline">
        {trial ? 'Choose a plan' : 'Upgrade plan'}
      </Link>
    </div>
  );
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '';
  return (
    <div className="flex min-h-dvh bg-page">
      {/* desktop sidebar ≥1100 (design 232px) */}
      <aside className="sticky top-0 hidden h-dvh w-[232px] flex-none flex-col gap-[4px] overflow-y-auto border-r border-line bg-white px-[16px] py-[24px] lg:flex">
        <Link href="/console" className="px-[8px] pb-[24px] text-navy no-underline" aria-label="Live console home">
          <Logo />
        </Link>
        <nav aria-label="Main" className="flex flex-col gap-[4px]">
          {navItems.map((n) => {
            const active = n.match.test(pathname);
            return (
              <Link key={n.href} href={n.href} aria-current={active ? 'page' : undefined} className={cx('vf-nav', active && 'vf-nav-active')}>
                <n.icon size={18} />
                {n.label}
              </Link>
            );
          })}
        </nav>
        <PlanCard />
      </aside>

      {/* tablet rail 700–1099 (design 76px) */}
      <aside className="sticky top-0 hidden h-dvh w-[76px] flex-none flex-col items-center gap-[8px] border-r border-line bg-white py-[24px] md:flex lg:hidden">
        <Link href="/console" className="mb-[20px]" aria-label="Live console home">
          <LogoMark />
        </Link>
        <nav aria-label="Main" className="flex flex-col items-center gap-[8px]">
          {navItems.map((n) => {
            const active = n.match.test(pathname);
            return (
              <Link
                key={n.href}
                href={n.href}
                aria-label={n.label}
                title={n.label}
                aria-current={active ? 'page' : undefined}
                className={cx('vf-nav h-[48px] w-[48px] justify-center p-0', active && 'vf-nav-active')}
              >
                <n.icon size={20} />
              </Link>
            );
          })}
        </nav>
      </aside>

      <main id="main" className="box-border flex min-w-0 flex-1 flex-col gap-[20px] px-[16px] pb-[calc(88px+env(safe-area-inset-bottom))] pt-[16px] md:p-[24px] lg:p-[28px]">
        {children}
      </main>

      {/* phone bottom tab bar < 700 (no phone design: see docs/ASSUMPTIONS.md) */}
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {navItems.map((n) => {
          const active = n.match.test(pathname);
          return (
            <Link
              key={n.href}
              href={n.href}
              aria-current={active ? 'page' : undefined}
              className={cx(
                'flex h-[64px] min-w-0 flex-1 flex-col items-center justify-center gap-[4px] text-[11px] font-semibold no-underline',
                active ? 'text-maroon' : 'text-muted-2',
              )}
            >
              <n.icon size={22} />
              <span className="truncate">{n.short}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

/** "GC" account avatar shown top-right on console, library and Bible versions (links to Settings). */
export function AccountAvatar({ className }: { className?: string }) {
  const { data } = useAccount();
  return (
    <Link href="/settings" aria-label="Account settings" className={cx('flex-none rounded-full no-underline', className)}>
      <Avatar initials={data?.initials ?? '··'} />
    </Link>
  );
}
