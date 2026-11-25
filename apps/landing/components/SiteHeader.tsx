'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { appLinks, brand } from '@versefloo/config';
import { ButtonLink, IconClose, IconMenu, Logo, cx } from '@versefloo/ui';
import { navLinks } from '@/lib/nav';

/**
 * Sticky site header. Desktop (≥1100): inline section links. Tablet: menu button.
 * Mobile (<700): compact "Get started" + menu button (design 77/80/83/86/89).
 */
export function SiteHeader({ onHome = false }: { onHome?: boolean }) {
  const [open, setOpen] = useState(false);
  const href = (hash: string) => (onHome ? hash : `/${hash}`);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className="sticky top-0 z-40 box-border h-[64px] border-b border-line bg-white md:h-[72px]">
      <div className="box-border flex h-full items-center px-[24px] md:px-[40px] lg:px-[80px]">
        <Link href="/" aria-label={`${brand.name} home`} className="text-navy no-underline">
          <Logo />
        </Link>
        <nav aria-label="Main" className="ml-[24px] hidden flex-1 gap-[28px] lg:flex">
          {navLinks.map((l) => (
            <a key={l.hash} href={href(l.hash)} className="text-[14px] font-medium text-muted-2 no-underline hover:text-navy">
              {l.label}
            </a>
          ))}
        </nav>
        <div className="flex-1 lg:hidden" />
        <a href={appLinks.signIn} className="mr-[12px] hidden text-[14px] font-semibold text-navy no-underline md:inline">
          Sign in
        </a>
        <ButtonLink
          href={appLinks.startTrial}
          variant="dark"
          className="h-[36px] rounded-[12px] px-[16px] text-[13px] md:h-[40px] md:px-[24px] md:text-[15px]"
        >
          Get started
        </ButtonLink>
        <button
          type="button"
          aria-label={open ? 'Close menu' : 'Menu'}
          aria-expanded={open}
          aria-controls="mobile-menu"
          onClick={() => setOpen((o) => !o)}
          className="vf-btn ml-[8px] h-[40px] w-[40px] p-0 lg:hidden"
        >
          {open ? <IconClose size={20} /> : <IconMenu size={20} />}
        </button>
      </div>
      <nav
        id="mobile-menu"
        aria-label="Mobile"
        hidden={!open}
        className={cx('absolute inset-x-0 top-full border-b border-line bg-white px-[24px] pb-[16px] shadow-[0_12px_24px_rgba(27,35,64,.08)] md:px-[40px] lg:hidden')}
      >
        <ul className="m-0 flex list-none flex-col p-0">
          {navLinks.map((l) => (
            <li key={l.hash}>
              <a
                href={href(l.hash)}
                onClick={() => setOpen(false)}
                className="block border-b border-line py-[14px] text-[15px] font-medium text-muted-2 no-underline"
              >
                {l.label}
              </a>
            </li>
          ))}
          <li>
            <a href={appLinks.signIn} className="block py-[14px] text-[15px] font-semibold text-navy no-underline">
              Sign in
            </a>
          </li>
        </ul>
      </nav>
    </header>
  );
}
