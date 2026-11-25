import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo, cx } from '@versefloo/ui';

/**
 * Full-page layout for sign-in, onboarding, payment, device and account-state screens
 * (design 18, 28, 12, 36, 5, 6, 7, 19, 20, 22, 38): brand bar with a right-hand label,
 * content centred. Padding 28/56 (1280) · 28/48 (820) · 20/16 (phone).
 */
export function StandaloneShell({ label, children, align = 'center', className }: { label: ReactNode; children: ReactNode; align?: 'center' | 'top'; className?: string }) {
  return (
    <div className="box-border flex min-h-dvh flex-col bg-page px-[16px] py-[20px] md:px-[48px] md:py-[28px] lg:px-[56px]">
      <header className="flex items-center gap-[10px]">
        <Link href="/console" className="flex-1 text-navy no-underline">
          <Logo />
        </Link>
        <span className="vf-muted text-right">{label}</span>
      </header>
      <main
        id="main"
        className={cx(
          'flex flex-1 flex-col items-center gap-[28px] py-[24px]',
          align === 'center' ? 'justify-center' : 'justify-start md:pt-[24px]',
          className,
        )}
      >
        {children}
      </main>
    </div>
  );
}

/** Centred status card used across onboarding/payment/device states (56px icon circle, title, body, actions). */
export function StateCard({
  icon,
  tone,
  title,
  titleAs: TitleTag = 'div',
  pill,
  children,
  className,
}: {
  icon: ReactNode;
  tone: 'green' | 'amber' | 'red' | 'blue' | 'rose' | 'spinner';
  title: ReactNode;
  titleAs?: 'div' | 'h1' | 'h2';
  pill?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const toneCls = {
    green: 'bg-green-bg text-green-fg',
    amber: 'bg-amber-bg text-amber-fg',
    red: 'bg-red-bg text-red-fg',
    blue: 'bg-blue-bg text-blue-fg',
    rose: 'bg-rose-bg text-maroon',
    spinner: '',
  }[tone];
  return (
    <div className={cx('vf-card box-border p-[28px] text-center', className)}>
      {tone === 'spinner' ? (
        <div aria-hidden="true" className="mx-auto mb-[16px] h-[56px] w-[56px] animate-spin rounded-full border-[5px] border-line border-t-success motion-reduce:animate-none" />
      ) : (
        <div aria-hidden="true" className={cx('mx-auto mb-[16px] flex h-[56px] w-[56px] items-center justify-center rounded-full', toneCls)}>
          {icon}
        </div>
      )}
      {pill}
      <TitleTag className={cx('m-0 text-[18px] font-bold', pill ? 'mt-[10px]' : '')}>{title}</TitleTag>
      {children}
    </div>
  );
}

/** Grey stat tile used in trial screens ("7 days / Ends Nov 14"). */
export function StatTile({ value, label }: { value: ReactNode; label: ReactNode }) {
  return (
    <div className="flex-1 rounded-[12px] bg-page px-[10px] py-[14px] text-center">
      <div className="text-[20px] font-bold">{value}</div>
      <div className="vf-muted">{label}</div>
    </div>
  );
}
