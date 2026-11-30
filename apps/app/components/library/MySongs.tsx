'use client';

import Link from 'next/link';
import { useState } from 'react';
import { errorMessage, type Contribution, type SongSummary } from '@versefloo/api-types';
import { Button, ButtonLink, Card, EmptyState, GridTable, PageHeader, PageSkeleton, Pill, cx, textLinkClass, useToast, type Column } from '@versefloo/ui';
import { QueryState } from '@/components/common/States';
import { useContributions, useSet, useToggleSet } from '@/lib/queries';

const statusPill = {
  'in-review': <Pill tone="amber">In review</Pill>,
  approved: <Pill tone="green">Approved</Pill>,
  rejected: <Pill tone="red">Rejected</Pill>,
} as const;

/** Design 32 (desktop) / 42 (tablet). */
export function MySongs() {
  const [tab, setTab] = useState<'mine' | 'set'>('mine');
  const contributions = useContributions();
  const set = useSet();
  const toggle = useToggleSet();
  const toast = useToast();

  const mineCols: Column<Contribution>[] = [
    {
      key: 'song',
      header: 'Song',
      cell: (c) => (
        <>
          <div className="text-[14px] font-bold">{c.title}</div>
          <div className="vf-muted">{c.language}</div>
        </>
      ),
    },
    { key: 'credits', header: 'Credits', cell: (c) => <span className="text-[13px]">{c.credits || '—'}</span> },
    { key: 'status', header: 'Status', cell: (c) => statusPill[c.status] },
    { key: 'note', header: 'Note', cell: (c) => <span className="vf-muted text-[13px]">{c.note}</span> },
    {
      key: 'act',
      header: <span className="sr-only">Action</span>,
      cell: (c) =>
        c.status === 'approved' ? (
          <Link href={`/songs?q=${encodeURIComponent(c.title)}`} className={textLinkClass}>
            View
          </Link>
        ) : c.status === 'rejected' ? (
          <Link href="/songs#add-song" className={textLinkClass}>
            Edit
          </Link>
        ) : null,
    },
  ];
  const setCols: Column<SongSummary>[] = [
    {
      key: 'song',
      header: 'Song',
      cell: (s) => (
        <Link href={`/songs/${s.id}`} className="text-navy no-underline hover:underline">
          <div className="text-[14px] font-bold">{s.title}</div>
          <div className="vf-muted">{s.language}</div>
        </Link>
      ),
    },
    { key: 'author', header: 'Author', cell: (s) => s.author },
    { key: 'credits', header: 'Credits', cell: (s) => <span className="text-[13px]">{s.credits || '—'}</span> },
    { key: 'used', header: 'Used by', cell: (s) => `${s.usedBy.toLocaleString('en')} churches` },
    {
      key: 'act',
      header: <span className="sr-only">Action</span>,
      cell: (s) => (
        <Button size="sm" onClick={() => toggle.mutate({ id: s.id, inSet: false }, { onSuccess: () => toast.success(`${s.title} removed.`), onError: (e) => toast.error(errorMessage(e)) })}>
          Remove
        </Button>
      ),
    },
  ];

  const tabCls = (on: boolean) =>
    cx('-mb-px border-0 border-b-[3px] bg-transparent px-[14px] py-[10px] font-[inherit] text-[14px] font-semibold', on ? 'border-maroon text-navy' : 'border-transparent text-muted');

  return (
    <>
      <PageHeader title="My songs" subtitle="Songs you added and songs in your set" actions={<ButtonLink href="/songs#add-song" variant="dark">Add a song</ButtonLink>} />
      <div role="tablist" aria-label="My songs" className="flex gap-[6px] border-b border-line">
        <button role="tab" type="button" aria-selected={tab === 'mine'} aria-controls="tab-mine" className={tabCls(tab === 'mine')} onClick={() => setTab('mine')}>
          My contributions · {contributions.data?.length ?? '…'}
        </button>
        <button role="tab" type="button" aria-selected={tab === 'set'} aria-controls="tab-set" className={tabCls(tab === 'set')} onClick={() => setTab('set')}>
          My set · {set.data?.length ?? '…'}
        </button>
      </div>
      <Card id={tab === 'mine' ? 'tab-mine' : 'tab-set'} role="tabpanel" className="w-full lg:flex-1">
        {tab === 'mine' ? (
          <QueryState isLoading={contributions.isLoading} error={contributions.error} onRetry={() => void contributions.refetch()} skeleton={<PageSkeleton cards={1} />}>
            <GridTable
              caption="My contributions"
              columns={mineCols}
              rows={contributions.data ?? []}
              rowKey={(c) => c.id}
              template="1.8fr 1fr 2.4fr .6fr"
              empty={<EmptyState title="No songs added yet" body="Songs you share with other churches appear here." action={<ButtonLink href="/songs#add-song" size="sm">Add a song</ButtonLink>} />}
            />
          </QueryState>
        ) : (
          <QueryState isLoading={set.isLoading} error={set.error} onRetry={() => void set.refetch()} skeleton={<PageSkeleton cards={1} />}>
            <GridTable
              caption="My set"
              columns={setCols}
              rows={set.data ?? []}
              rowKey={(s) => s.id}
              template="1.8fr 1.4fr 1.2fr .8fr"
              empty={<EmptyState title="Your set is empty" body="Add songs from the library so the console can follow them." action={<ButtonLink href="/songs" size="sm">Open the library</ButtonLink>} />}
            />
          </QueryState>
        )}
      </Card>
    </>
  );
}
