'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { errorMessage, isNotConnected } from '@versefloo/api-types';
import { Button, NotConnected, Pill, cx, useToast, type Tone } from '@versefloo/ui';

/* ───────────── CSV export ───────────── */

export function toCsv<T>(rows: readonly T[], columns: Array<[header: string, get: (r: T) => string | number]>): string {
  const esc = (v: string | number) => {
    const s = String(v);
    // neutralise spreadsheet formula injection, then quote
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [columns.map(([h]) => esc(h)).join(','), ...rows.map((r) => columns.map(([, g]) => esc(g(r))).join(','))].join('\r\n');
}

export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExportCsvButton<T>({ rows, columns, filename, label = 'Export CSV' }: { rows: readonly T[] | undefined; columns: Array<[string, (r: T) => string | number]>; filename: string; label?: string }) {
  const toast = useToast();
  return (
    <Button
      disabled={!rows}
      onClick={() => {
        if (!rows) return;
        downloadCsv(filename, toCsv(rows, columns));
        toast.success(`Exported ${rows.length} rows.`);
      }}
    >
      {label}
    </Button>
  );
}

/* ───────────── Table state: search + filter + pagination ───────────── */

export function useTable<T>(rows: readonly T[] | undefined, opts: { search: (r: T) => string; filter?: (r: T) => boolean; pageSize?: number }) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const size = opts.pageSize ?? 8;
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => (!opts.filter || opts.filter(r)) && (!needle || opts.search(r).toLowerCase().includes(needle)));
    // opts functions are inline; rows/q drive recomputation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q, opts.filter]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.min(page, pageCount);
  return {
    q,
    setQ: (v: string) => {
      setQ(v);
      setPage(1);
    },
    page: current,
    setPage,
    pageCount,
    total: filtered.length,
    filtered,
    rows: filtered.slice((current - 1) * size, current * size),
    resetPage: () => setPage(1),
  };
}

/* ───────────── Small pieces ───────────── */

export function KpiCard({ label, value, note, tone = 'neutral' }: { label: string; value: ReactNode; note: ReactNode; tone?: 'good' | 'neutral' | 'warn' | 'bad' }) {
  const color = { good: 'text-success', neutral: 'text-muted', warn: 'text-amber-fg', bad: 'text-red-fg' }[tone];
  return (
    <div className="vf-card min-w-0 flex-1 p-[18px]">
      <div className="vf-muted">{label}</div>
      <div className="mb-[2px] mt-[4px] text-[28px] font-bold">{value}</div>
      <div className={cx('text-[12px] font-semibold', color)}>{note}</div>
    </div>
  );
}

export function KpiRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-[12px] nav:flex nav:gap-[20px]">{children}</div>;
}

/** Underlined tabs that are real links (design: Song catalogue / Legal pages / Support inbox). */
export function LinkTabs({ tabs, label }: { tabs: Array<{ href: string; label: ReactNode; active?: boolean }>; label: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="flex gap-[6px] overflow-x-auto border-b border-line">
      {tabs.map((t) => {
        const active = t.active ?? pathname === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? 'page' : undefined}
            className={cx('-mb-px whitespace-nowrap border-b-[3px] px-[14px] py-[10px] text-[14px] font-semibold no-underline', active ? 'border-maroon text-navy' : 'border-transparent text-muted')}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function ButtonTabs<T extends string>({ value, onChange, tabs, label }: { value: T; onChange: (v: T) => void; tabs: Array<{ value: T; label: ReactNode }>; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-[6px] overflow-x-auto border-b border-line">
      {tabs.map((t) => (
        <button
          key={t.value}
          role="tab"
          type="button"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className={cx('-mb-px whitespace-nowrap border-0 border-b-[3px] bg-transparent px-[14px] py-[10px] font-[inherit] text-[14px] font-semibold', value === t.value ? 'border-maroon text-navy' : 'border-transparent text-muted')}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function StatePill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <Pill tone={tone}>{children}</Pill>;
}

export function CardHead({ title, children, as: Tag = 'h2' }: { title: ReactNode; children?: ReactNode; as?: 'h2' | 'h3' }) {
  return (
    <div className="mb-[14px] flex items-center justify-between gap-[10px]">
      <Tag className="m-0 text-[15px] font-bold">{title}</Tag>
      {children}
    </div>
  );
}

/** Mutation result: explicit not-connected banner or error line. */
export function ActionError({ error, action, className }: { error: unknown; action: string; className?: string }) {
  if (!error) return null;
  if (isNotConnected(error)) return <NotConnected action={action} className={cx('mt-[12px] text-left', className)} />;
  return (
    <div role="alert" className={cx('mt-[12px] text-[13px] text-danger', className)}>
      {errorMessage(error)}
    </div>
  );
}

/**
 * Standard admin write: runs the service call, toasts success, shows "Not connected to backend"
 * when there is no API, and invalidates the given queries.
 */
export function useAdminWrite<A, R>(fn: (a: A) => Promise<R>, opts: { success: string; invalidate?: QueryKey[]; onSuccess?: (r: R) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      toast.success(opts.success);
      opts.invalidate?.forEach((k) => void qc.invalidateQueries({ queryKey: k }));
      opts.onSuccess?.(r);
    },
    onError: (e) => {
      if (isNotConnected(e)) toast.error('Not connected to backend. Nothing was changed.');
      else toast.error(errorMessage(e));
    },
  });
}

export const nf = new Intl.NumberFormat('en');
