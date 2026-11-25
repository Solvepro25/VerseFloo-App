'use client';

import { useEffect, useState } from 'react';
import type { ServiceSummary } from '@versefloo/api-types';
import { brand } from '@versefloo/config';
import { Card, EmptyState, GridTable, PageHeader, PageSkeleton, Skeleton, cx, textLinkClass, type Column } from '@versefloo/ui';
import { QueryState } from '@/components/common/States';
import { useServiceItems, useServices } from '@/lib/queries';

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Design 37 (desktop) / 52 (tablet). */
export function ServiceHistory() {
  const { data, isLoading, error, refetch } = useServices();
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    if (!selected && data?.services[0]) setSelected(data.services[0].id);
  }, [data, selected]);
  const items = useServiceItems(selected);
  const current = data?.services.find((s) => s.id === selected);

  const columns: Column<ServiceSummary>[] = [
    {
      key: 'service',
      header: 'Service',
      cell: (s) => (
        <>
          <div className="text-[14px] font-bold">{s.day}</div>
          <div className="vf-muted">{s.time}</div>
        </>
      ),
    },
    { key: 'length', header: 'Length', cell: (s) => s.length },
    { key: 'hours', header: 'Hours', cell: (s) => `${fmt(s.hours)} h` },
    { key: 'scr', header: 'Scriptures', cell: (s) => s.scriptures },
    { key: 'songs', header: 'Songs', cell: (s) => s.songs },
    {
      key: 'act',
      header: <span className="sr-only">Action</span>,
      cell: (s) => (
        <button type="button" onClick={() => setSelected(s.id)} aria-pressed={selected === s.id} className={cx(textLinkClass, 'border-0 bg-transparent p-0')}>
          View
        </button>
      ),
    },
  ];

  const stats = data?.stats;
  return (
    <>
      <PageHeader title="Service history" subtitle={`Every service you ran with ${brand.name}`} />
      <QueryState isLoading={isLoading} error={error} onRetry={() => void refetch()} action="Loading service history" skeleton={<PageSkeleton />}>
        {stats ? (
          <>
            <div className="flex flex-col gap-[20px] sm:flex-row">
              {[
                ['Hours this cycle', `${fmt(stats.hoursUsed)} of ${fmt(stats.hoursIncluded)}`, `Resets ${stats.resetsAt}`],
                ['Services', String(stats.services), 'This cycle'],
                ['Items shown', String(stats.itemsShown), 'Scriptures and songs'],
              ].map(([label, value, note]) => (
                <Card key={label} className="flex-1 p-[18px]">
                  <div className="vf-muted">{label}</div>
                  <div className="mb-[2px] mt-[4px] text-[28px] font-bold">{value}</div>
                  <div className="text-[12px] font-semibold text-muted">{note}</div>
                </Card>
              ))}
            </div>
            <div className="flex flex-col gap-[20px] lg:flex-row lg:items-start">
              <Card className="min-w-0 lg:w-[640px] lg:flex-none">
                <GridTable
                  caption="Services"
                  columns={columns}
                  rows={data.services}
                  rowKey={(s) => s.id}
                  template="1.6fr 1fr .8fr 1fr .8fr .6fr"
                  selectedKey={selected}
                  minWidth={520}
                  empty={<EmptyState title="No services yet" body="Services appear here after you go live." />}
                />
              </Card>
              <Card className="w-full lg:w-[316px] lg:flex-none" aria-live="polite">
                <h2 className="m-0 mb-[12px] text-[16px] font-bold">{current?.day ?? 'Service'}</h2>
                {items.isLoading ? (
                  <Skeleton className="h-[140px]" />
                ) : (
                  <ul className="m-0 list-none p-0">
                    {(items.data ?? []).map((it) => (
                      <li key={`${it.label}-${it.time}`} className="flex justify-between border-t border-line py-[9px] text-[13px]">
                        <span className="font-semibold">{it.label}</span>
                        <span className="vf-muted">{it.time}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </>
        ) : null}
      </QueryState>
    </>
  );
}
