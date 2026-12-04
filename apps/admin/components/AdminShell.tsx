'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { brand } from '@versefloo/config';
import { errorMessage } from '@versefloo/api-types';
import {
  Avatar,
  EmptyState,
  IconActivity,
  IconBook,
  IconCard,
  IconClose,
  IconFileText,
  IconGauge,
  IconGlobe,
  IconInbox,
  IconList,
  IconMenu,
  IconMonitor,
  IconMusic,
  IconSearch,
  IconCpu,
  IconShield,
  IconTag,
  IconUsers,
  LogoMark,
  PageSkeleton,
  cx,
  useToast,
  type IconProps,
} from '@versefloo/ui';
import { permissionFor, type Permission } from '@/lib/permissions';
import { useSession } from '@/lib/session';
import { adminService, isDemo } from '@/services';

type Item = { href: string; label: string; icon: (p: IconProps) => ReactNode; perm: Permission; match?: RegExp };
const GROUPS: Array<{ title: string | null; items: Item[] }> = [
  { title: null, items: [{ href: '/overview', label: 'Overview', icon: IconGauge, perm: 'customers.view' }] },
  {
    title: 'Customers',
    items: [
      { href: '/users', label: 'Users', icon: IconUsers, perm: 'customers.view' },
      { href: '/payments', label: 'Payments', icon: IconCard, perm: 'payments.view' },
      { href: '/support', label: 'Support inbox', icon: IconInbox, perm: 'support.view' },
    ],
  },
  {
    title: 'Pricing',
    items: [
      { href: '/plans', label: 'Plans and pricing', icon: IconTag, perm: 'pricing.manage' },
      { href: '/coverage', label: 'Coverage', icon: IconGlobe, perm: 'pricing.manage' },
    ],
  },
  {
    title: 'Content',
    items: [
      { href: '/bible-translations', label: 'Bible translations', icon: IconBook, perm: 'content.sources', match: /^\/(bible-translations|bible-source)/ },
      { href: '/songs', label: 'Song catalogue', icon: IconMusic, perm: 'songs.moderate', match: /^\/(songs|takedowns)/ },
      { href: '/seo', label: 'Landing SEO', icon: IconSearch, perm: 'legal.manage' },
      { href: '/legal', label: 'Legal pages', icon: IconFileText, perm: 'legal.manage' },
    ],
  },
  {
    title: 'Platform',
    items: [
      { href: '/ai-providers', label: 'AI providers', icon: IconCpu, perm: 'platform.providers' },
      { href: '/languages', label: 'Languages', icon: IconGlobe, perm: 'platform.providers' },
      { href: '/health', label: 'System health', icon: IconActivity, perm: 'health.view' },
      { href: '/audit-log', label: 'Audit log', icon: IconList, perm: 'audit.view' },
      { href: '/team', label: 'Admin team', icon: IconShield, perm: 'team.manage' },
      { href: '/obs', label: 'OBS Studio', icon: IconMonitor, perm: 'obs.view' },
    ],
  },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const toast = useToast();
  const { staff, can } = useSession();
  const signOut = async () => {
    try {
      await adminService.signOut();
      router.replace('/login');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="box-border flex h-full flex-col overflow-y-auto bg-navy px-[14px] py-[24px]">
      <div className="flex items-center gap-[10px] px-[8px] pb-[8px]">
        <LogoMark />
        <span className="text-[18px] font-bold text-white">{brand.name}</span>
        <span className="rounded-[999px] bg-[rgba(255,255,255,.16)] px-[8px] py-[3px] text-[11px] font-semibold text-white">Admin</span>
      </div>
      <div className="h-[8px]" />
      <nav aria-label="Admin" className="flex flex-col">
        {GROUPS.map((g) => {
          const items = g.items.filter((i) => can(i.perm));
          if (!items.length) return null;
          return (
            <div key={g.title ?? 'top'} className="flex flex-col">
              {g.title ? <div className="px-[12px] pb-[4px] pt-[10px] text-[11px] font-semibold uppercase tracking-[.06em] text-subtle">{g.title}</div> : null}
              {items.map((i) => {
                const active = (i.match ?? new RegExp(`^${i.href}(/|$)`)).test(pathname);
                return (
                  <Link
                    key={i.href}
                    href={i.href}
                    onClick={onNavigate}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'flex h-[32px] flex-none items-center gap-[10px] rounded-[8px] px-[12px] text-[13px] no-underline',
                      active ? 'bg-[rgba(255,255,255,.14)] font-semibold text-white' : 'font-medium text-mist hover:bg-[rgba(255,255,255,.08)] hover:text-white',
                    )}
                  >
                    <i.icon size={17} />
                    {i.label}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </nav>
      <div className="mt-auto flex items-center gap-[10px] border-t border-[rgba(255,255,255,.14)] px-[8px] py-[12px]">
        <Avatar initials={staff?.initials ?? '··'} size={36} bg="#7A1F2B" className="text-[13px]" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-white">{staff?.name ?? '…'}</div>
          <div className="text-[12px] text-mist">{staff ? (staff.role === 'super' ? 'Super Admin' : 'Support Admin') : ''}</div>
        </div>
        <button type="button" onClick={() => void signOut()} className="border-0 bg-transparent p-0 text-[12px] font-semibold text-white">
          Sign out
        </button>
      </div>
    </div>
  );
}

/** Navy sidebar (248px) ≥1000px; off-canvas drawer below (no tablet/phone design: docs/ASSUMPTIONS.md). */
export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '';
  const [open, setOpen] = useState(false);
  const { can, loading, staff } = useSession();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const need = permissionFor(pathname);
  const allowed = !need || can(need);

  return (
    <div className="flex min-h-dvh bg-page">
      <aside className="sticky top-0 hidden h-dvh w-[248px] flex-none nav:block">
        <Sidebar />
      </aside>

      {/* drawer < 1000px */}
      <div className="fixed inset-x-0 top-0 z-30 flex h-[56px] items-center gap-[10px] border-b border-[rgba(255,255,255,.14)] bg-navy px-[16px] nav:hidden">
        <button type="button" aria-label="Open menu" aria-expanded={open} aria-controls="admin-drawer" onClick={() => setOpen(true)} className="flex border-0 bg-transparent p-[4px] text-white">
          <IconMenu size={22} />
        </button>
        <LogoMark size={28} />
        <span className="text-[16px] font-bold text-white">{brand.name}</span>
        <span className="rounded-[999px] bg-[rgba(255,255,255,.16)] px-[8px] py-[3px] text-[11px] font-semibold text-white">Admin</span>
      </div>
      <div className={cx('fixed inset-0 z-40 nav:hidden', open ? '' : 'pointer-events-none')} aria-hidden={!open}>
        <div className={cx('absolute inset-0 bg-[rgba(27,35,64,.58)] transition-opacity', open ? 'opacity-100' : 'opacity-0')} onClick={() => setOpen(false)} />
        <div
          id="admin-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Admin menu"
          className={cx('absolute inset-y-0 left-0 w-[264px] max-w-[85vw] transition-transform', open ? 'translate-x-0' : '-translate-x-full')}
          {...(!open ? { inert: true } : {})}
        >
          <button type="button" aria-label="Close menu" onClick={() => setOpen(false)} className="absolute right-[10px] top-[18px] z-10 flex border-0 bg-transparent p-[4px] text-white">
            <IconClose size={20} />
          </button>
          <Sidebar onNavigate={() => setOpen(false)} />
        </div>
      </div>

      <main id="main" className="box-border flex min-w-0 flex-1 flex-col gap-[20px] p-[16px] pt-[72px] nav:p-[28px]">
        {loading && !staff ? (
          <PageSkeleton />
        ) : allowed ? (
          children
        ) : (
          <div className="vf-card">
            <EmptyState title="You do not have access to this page" body="Ask a Super Admin if you need it." action={<Link href="/overview" className="text-[13px] font-semibold text-maroon">Back to overview</Link>} />
          </div>
        )}
      </main>
      {isDemo ? (
        <div role="note" className="fixed bottom-[12px] right-[12px] z-20 rounded-[999px] border border-amber-bg bg-[#FBF4E4] px-[12px] py-[6px] text-[12px] font-semibold text-amber-fg">
          Demo data · changes need the backend
        </div>
      ) : null}
    </div>
  );
}
