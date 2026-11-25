'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, type BibleVersion } from '@versefloo/api-types';
import { Button, ButtonLink, Card, Dialog, GridTable, PageHeader, PageSkeleton, Pill, Switch, cx, textLinkClass, useToast, type Column } from '@versefloo/ui';
import { MutationError, QueryState } from '@/components/common/States';
import { AccountAvatar } from '@/components/shell/AppShell';
import { qk, useSubscription, useVersions } from '@/lib/queries';
import { libraryService } from '@/services';

const SAMPLE_TEXT = 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.';

/** Design 14 / 15, and the trial variant 50 / 60 (subscription.status = trialing). */
export function BibleVersions() {
  const { data: versions, isLoading, error, refetch } = useVersions();
  const { data: sub } = useSubscription();
  const qc = useQueryClient();
  const toast = useToast();
  const [choosing, setChoosing] = useState(false);
  const trial = sub?.status === 'trialing';
  const inUse = versions?.filter((v) => v.state === 'default' || v.state === 'in-use').length ?? 0;
  const included = sub?.versionsIncluded ?? 0;

  const setInUse = useMutation({
    mutationFn: ({ code, on }: { code: string; on: boolean }) => libraryService.setVersionInUse(code, on),
    onSuccess: (list) => qc.setQueryData(qk.versions, list),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const setDefault = useMutation({
    mutationFn: (code: string) => libraryService.setDefaultVersion(code),
    onSuccess: (list) => {
      qc.setQueryData(qk.versions, list);
      void qc.invalidateQueries({ queryKey: qk.account });
      setChoosing(false);
      toast.success('Default version changed.');
    },
  });

  const status = (v: BibleVersion) => {
    if (v.state === 'default') return <Pill tone="rose" className="px-[12px] py-[6px]">Default</Pill>;
    if (trial) return <Pill tone="neutral" className="px-[12px] py-[6px]">Choose a plan</Pill>;
    if (v.state === 'locked') return <Pill tone="neutral" className="px-[12px] py-[6px]">{v.requiredPlan ?? 'Upgrade'}</Pill>;
    const on = v.state === 'in-use';
    return (
      <Switch
        checked={on}
        label={`${v.code} in use`}
        disabled={setInUse.isPending}
        onChange={(next) => {
          if (next && inUse >= included) {
            toast.error(`Your plan includes ${included} versions. Turn one off or upgrade.`);
            return;
          }
          setInUse.mutate({ code: v.code, on: next });
        }}
      />
    );
  };

  const columns: Column<BibleVersion>[] = [
    {
      key: 'code',
      header: 'Version',
      cell: (v) => <div className="flex h-[34px] w-[52px] items-center justify-center rounded-[8px] bg-active text-[13px] font-bold">{v.code}</div>,
    },
    {
      key: 'name',
      header: 'Name',
      cell: (v) => (
        <>
          <div className="text-[14px] font-bold">{v.name}</div>
          <div className="vf-muted">{v.language}</div>
        </>
      ),
    },
    {
      key: 'rights',
      header: 'Rights',
      // the design source swapped text/style on these pills; we render the intended pill (docs/AUDIT.md)
      cell: (v) => (v.rights === 'public-domain' ? <Pill tone="green">Public domain</Pill> : <Pill tone="blue">Licensed</Pill>),
    },
    { key: 'status', header: 'Status', className: 'flex justify-end text-right', cell: status },
  ];

  const def = versions?.find((v) => v.state === 'default');
  return (
    <>
      <PageHeader
        title="Bible versions"
        subtitle={sub ? (trial ? `${inUse} of ${included} version in use during your trial` : `${inUse} of ${included} versions in use on your plan`) : '…'}
        actions={<AccountAvatar />}
      />
      <QueryState isLoading={isLoading} error={error} onRetry={() => void refetch()} action="Loading Bible versions" skeleton={<PageSkeleton cards={2} />}>
        <div className={cx('flex flex-col gap-[20px]', trial ? 'lg:flex-row lg:items-start' : 'lg:flex-row')}>
          <Card className="min-w-0 lg:w-[640px] lg:flex-none">
            <GridTable caption="Bible versions" columns={columns} rows={versions ?? []} rowKey={(v) => v.code} template="64px 2.4fr 1.3fr 1.3fr" minWidth={480} />
          </Card>
          {trial ? (
            <Card className="w-full lg:w-[316px] lg:flex-none">
              <div className="mb-[12px] text-[16px] font-bold">Free trial</div>
              <div className="text-[24px] font-bold">
                {inUse} of {included} version
              </div>
              <div className="mb-[12px] mt-[10px] h-[8px] rounded-[4px] bg-success" />
              <p className="vf-muted m-0 text-[13px] leading-[20px]">Choose a plan to use more Bible versions.</p>
              <ButtonLink href="/plan" variant="dark" block className="mt-[12px] h-[44px] rounded-[12px] px-[24px] text-[15px]">
                Choose a plan
              </ButtonLink>
            </Card>
          ) : (
            <div className="flex flex-col gap-[20px] md:flex-row md:items-start lg:flex-1 lg:flex-col lg:items-stretch">
              <Card className="md:flex-1 lg:flex-none">
                <div className="vf-title">Default version</div>
                <div className="mb-[2px] mt-[8px] text-[30px] font-bold">{def?.code ?? '—'}</div>
                <div className="vf-muted mb-[14px]">{def?.name ?? 'Not set'}</div>
                <div className="box-border flex aspect-[292/168] w-full max-w-[298px] flex-col justify-between rounded-[12px] bg-maroon p-[26px] text-white lg:w-[292px]">
                  <div className="font-serif text-[15px] leading-[1.45]">{SAMPLE_TEXT}</div>
                  <div className="text-[14px] font-semibold">John 3:16 · {def?.code ?? 'KJV'}</div>
                </div>
                <Button block className="mt-[14px]" onClick={() => setChoosing(true)}>
                  Change default
                </Button>
              </Card>
              <Card className="md:flex-1 lg:flex-none">
                <div className="vf-title">Your plan</div>
                <div className="mb-[10px] mt-[6px] text-[24px] font-bold">
                  {inUse} of {included} versions
                </div>
                <div className="h-[8px] rounded-[4px] bg-line">
                  <div className="h-[8px] rounded-[4px] bg-success" style={{ width: `${included ? Math.min(100, (inUse / included) * 100) : 0}%` }} />
                </div>
                <Link href="/usage" className={cx(textLinkClass, 'mt-[12px] block')}>
                  Upgrade for 15 versions
                </Link>
              </Card>
            </div>
          )}
        </div>
      </QueryState>
      <Dialog open={choosing} onClose={() => setChoosing(false)} title="Change default version" description="The default version is used when a verse is said without a version.">
        <ul className="m-0 flex list-none flex-col gap-[8px] p-0">
          {versions
            ?.filter((v) => v.state === 'default' || v.state === 'in-use')
            .map((v) => (
              <li key={v.code}>
                <Button block className="justify-between!" aria-pressed={v.state === 'default'} loading={setDefault.isPending && setDefault.variables === v.code} onClick={() => setDefault.mutate(v.code)}>
                  <span>
                    {v.code} · {v.name}
                  </span>
                  {v.state === 'default' ? <Pill tone="rose">Default</Pill> : null}
                </Button>
              </li>
            ))}
        </ul>
        <MutationError error={setDefault.error} action="Changing the default version" />
      </Dialog>
    </>
  );
}
