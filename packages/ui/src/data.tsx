import type { CSSProperties, ReactNode } from 'react';
import { brand } from '@versefloo/config';
import { Button, cx } from './primitives';
import { IconAlert, IconInbox, IconWifi } from './icons';

/* ───────────── Grid table (design tables are CSS-grid rows inside a card) ───────────── */

export type Column<T> = {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
};

/**
 * Renders the design's table pattern: a header row of 12px muted labels, then rows
 * separated by a 1px #E7E2DA top border, laid out with one shared grid template.
 * Below `minWidth` the table scrolls inside its own container (never the page).
 */
export function GridTable<T>({
  columns,
  rows,
  template,
  rowKey,
  minWidth = 560,
  rowClassName,
  onRowClick,
  selectedKey,
  caption,
  empty,
}: {
  columns: ReadonlyArray<Column<T>>;
  rows: ReadonlyArray<T>;
  template: string;
  rowKey: (row: T) => string;
  minWidth?: number;
  rowClassName?: string;
  onRowClick?: (row: T) => void;
  selectedKey?: string | null;
  caption: string;
  empty?: ReactNode;
}) {
  const grid: CSSProperties = { gridTemplateColumns: template };
  return (
    <div className="relative -mx-[2px] overflow-x-auto px-[2px]" role="region" aria-label={caption} tabIndex={0}>
      <div role="table" aria-label={caption} style={{ minWidth }}>
        <div role="row" className="grid gap-[10px] pb-[10px]" style={grid}>
          {columns.map((c) => (
            <span role="columnheader" key={c.key} className={cx('vf-muted', c.className)}>
              {c.header}
            </span>
          ))}
        </div>
        {rows.length === 0 ? (
          <div className="border-t border-line">{empty ?? <EmptyState title="Nothing here yet" />}</div>
        ) : (
          rows.map((r) => {
            const k = rowKey(r);
            return (
              <div
                role="row"
                key={k}
                aria-selected={selectedKey != null ? selectedKey === k : undefined}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                className={cx(
                  'grid items-center gap-[10px] border-t border-line py-[10px] text-[13px]',
                  onRowClick && 'cursor-pointer hover:bg-page',
                  selectedKey === k && 'bg-page',
                  rowClassName,
                )}
                style={grid}
              >
                {columns.map((c) => (
                  <div role="cell" key={c.key} className={cx('min-w-0', c.className)}>
                    {c.cell(r)}
                  </div>
                ))}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/** Filter chip row ("All / Trial / Active …"). Render inside a client component. */
export function chipClass(active: boolean) {
  return cx(
    'rounded-[999px] px-[14px] py-[8px] text-[13px] font-semibold',
    active ? 'border border-navy bg-navy text-white' : 'border border-input bg-white text-navy',
  );
}

export function Pagination({
  page,
  pageCount,
  onPage,
  total,
  label = 'results',
}: {
  page: number;
  pageCount: number;
  onPage: (p: number) => void;
  total: number;
  label?: string;
}) {
  if (pageCount <= 1) return <div className="vf-muted mt-[10px]">{total} {label}</div>;
  return (
    <nav aria-label="Pagination" className="mt-[12px] flex items-center gap-[8px]">
      <span className="vf-muted flex-1">
        Page {page} of {pageCount} · {total} {label}
      </span>
      <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      <Button size="sm" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </nav>
  );
}

/* ───────────── States ───────────── */

export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <div aria-hidden="true" className={cx('vf-skeleton', className)} style={style} />;
}

/** Generic page-level loading skeleton: header + a few cards. */
export function PageSkeleton({ cards = 3 }: { cards?: number }) {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-[20px]">
      <Skeleton className="h-[32px] w-[240px]" />
      <Skeleton className="h-[16px] w-[180px]" />
      <div className="grid gap-[20px] md:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: cards }, (_, i) => (
          <Skeleton key={i} className="h-[160px] rounded-[16px]" />
        ))}
      </div>
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: ReactNode; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-[8px] px-[16px] py-[32px] text-center">
      <span className="flex h-[44px] w-[44px] items-center justify-center rounded-[12px] bg-active text-muted-2">
        <IconInbox size={22} />
      </span>
      <div className="text-[15px] font-bold">{title}</div>
      {body ? <div className="vf-muted max-w-[360px] text-[13px] leading-[20px]">{body}</div> : null}
      {action}
    </div>
  );
}

export function ErrorState({ title = 'Something went wrong', body, onRetry }: { title?: ReactNode; body?: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-[8px] px-[16px] py-[32px] text-center">
      <span className="flex h-[44px] w-[44px] items-center justify-center rounded-[12px] bg-red-bg text-red-fg">
        <IconAlert size={22} />
      </span>
      <div className="text-[15px] font-bold">{title}</div>
      {body ? <div className="vf-muted max-w-[360px] text-[13px] leading-[20px]">{body}</div> : null}
      {onRetry ? (
        <Button size="sm" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Explicit "Not connected to backend" state. Shown instead of faking success for payments,
 * auth verification, deletion, overrides and other irreversible actions in mock mode.
 */
export function NotConnected({ action, className }: { action: string; className?: string }) {
  return (
    <div
      role="alert"
      className={cx('flex items-start gap-[12px] rounded-[12px] border border-amber-bg bg-[#FBF4E4] p-[12px] text-[13px] leading-[20px] text-amber-fg', className)}
    >
      <IconWifi size={18} style={{ marginTop: 1 }} />
      <div>
        <div className="font-bold">Not connected to backend</div>
        <div>
          {action} needs the {brand.name} API. Set <code>NEXT_PUBLIC_API_URL</code> and turn off mocks to use it.
        </div>
      </div>
    </div>
  );
}
