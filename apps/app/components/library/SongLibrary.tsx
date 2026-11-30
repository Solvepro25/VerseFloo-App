'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { SongSubmission, errorMessage, type SongQuery, type SongRights, type SongSummary } from '@versefloo/api-types';
import { brand } from '@versefloo/config';
import { Button, Card, EmptyState, Field, GridTable, IconCheck, Input, PageHeader, Pill, SearchInput, Select, Skeleton, Textarea, chipClass, cx, textLinkClass, useToast, type Column } from '@versefloo/ui';
import { MutationError } from '@/components/common/States';
import { AccountAvatar } from '@/components/shell/AppShell';
import { LANGUAGES } from '@/lib/options';
import { qk, useSongs, useToggleSet } from '@/lib/queries';
import { libraryService } from '@/services';

export function RightsPill({ rights }: { rights: SongRights }) {
  if (rights === 'public-domain') return <Pill tone="green">Public domain</Pill>;
  if (rights === 'licensed') return <Pill tone="blue">Licensed</Pill>;
  if (rights === 'community') return <Pill className="bg-[#F4E7CC] text-amber-fg">Community</Pill>;
  return <Pill tone="neutral">In review</Pill>;
}

const FILTERS: Array<{ value: SongQuery['rights']; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'public-domain', label: 'Public domain' },
  { value: 'licensed', label: 'Licensed' },
  { value: 'community', label: 'Community' },
];

function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Design 11 (desktop) / 17 (tablet). */
export function SongLibrary() {
  const initialQ = useSearchParams()?.get('q') ?? '';
  const [q, setQ] = useState(initialQ);
  const [rights, setRights] = useState<SongQuery['rights']>('all');
  const query: SongQuery = { q: useDebounced(q.trim()) || undefined, rights, page: 1 };
  const { data, isLoading, error, refetch } = useSongs(query);
  const toggle = useToggleSet();
  const toast = useToast();

  const columns: Column<SongSummary>[] = [
    {
      key: 'song',
      header: 'Song',
      cell: (s) => (
        <Link href={`/songs/${s.id}`} className="block text-navy no-underline hover:underline">
          <div className="text-[14px] font-bold">{s.title}</div>
          <div className="vf-muted">{s.author}</div>
        </Link>
      ),
    },
    { key: 'lang', header: 'Language', cell: (s) => <span className="text-[13px]">{s.language}</span> },
    { key: 'rights', header: 'Rights', cell: (s) => <RightsPill rights={s.rights} /> },
    {
      key: 'used',
      header: 'Used by',
      cell: (s) => <span className="text-[13px]">{s.mine && s.usedBy === 0 ? 'Only you' : `${s.usedBy.toLocaleString('en')} churches`}</span>,
    },
    {
      key: 'act',
      header: <span className="sr-only">Action</span>,
      cell: (s) =>
        s.mine && s.rights === 'in-review' ? (
          <Link href="/songs/mine" className={textLinkClass}>
            View
          </Link>
        ) : s.inSet ? (
          <button
            type="button"
            title="Remove from your set"
            onClick={() => toggle.mutate({ id: s.id, inSet: false }, { onSuccess: () => toast.success(`${s.title} removed from your set.`), onError: (e) => toast.error(errorMessage(e)) })}
            className="flex items-center gap-[4px] border-0 bg-transparent p-0 text-[13px] font-semibold text-green-fg"
          >
            <IconCheck size={16} />
            In your set
          </button>
        ) : (
          <Button
            size="sm"
            className="px-[14px]"
            aria-label={`Add ${s.title} to your set`}
            loading={toggle.isPending && toggle.variables?.id === s.id}
            onClick={() => toggle.mutate({ id: s.id, inSet: true }, { onSuccess: () => toast.success(`${s.title} added to your set.`), onError: (e) => toast.error(errorMessage(e)) })}
          >
            Add
          </Button>
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Song library"
        subtitle={data ? `${data.catalogueSize.toLocaleString('en')} songs shared by churches` : '…'}
        actions={
          <>
            <Link href="/songs/mine" className={cx(textLinkClass, 'mr-[4px]')}>
              My songs
            </Link>
            <AccountAvatar />
          </>
        }
      />
      <div className="flex flex-col gap-[10px] lg:flex-row lg:items-center">
        <SearchInput
          label="Search songs"
          placeholder="Search by title or a lyric line"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="w-full lg:w-[420px]"
        />
        <div className="flex flex-wrap gap-[10px]" role="group" aria-label="Filter by rights">
          {FILTERS.map((f) => (
            <button key={f.value} type="button" aria-pressed={rights === f.value} onClick={() => setRights(f.value)} className={chipClass(rights === f.value)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-[20px] lg:flex-row lg:items-start">
        <Card className="min-w-0 lg:min-h-[468px] lg:w-[616px] lg:flex-none">
          {isLoading ? (
            <div className="flex flex-col gap-[12px]" aria-busy="true">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-[44px]" />
              ))}
            </div>
          ) : error ? (
            <div className="py-[20px] text-center">
              <MutationError error={error} action="Searching songs" />
              <Button size="sm" className="mt-[10px]" onClick={() => void refetch()}>
                Try again
              </Button>
            </div>
          ) : (
            <GridTable
              caption="Songs"
              columns={columns}
              rows={data?.items ?? []}
              rowKey={(s) => s.id}
              template="2.2fr 1fr 1.4fr 1.1fr .9fr"
              minWidth={540}
              rowClassName="gap-[8px] py-[11px]"
              empty={<EmptyState title="No songs found" body="Try another title or lyric line, or add the song yourself." />}
            />
          )}
        </Card>
        <AddSongCard />
      </div>
    </>
  );
}

type FormValues = Omit<SongSubmission, 'rightsConfirmed'> & { rightsConfirmed: boolean };

export function AddSongCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const submit = useMutation({
    mutationFn: (v: SongSubmission) => libraryService.submitSong(v),
    onSuccess: () => {
      toast.success('Thanks. We will review the song before others can see it.');
      reset();
      void qc.invalidateQueries({ queryKey: qk.contributions });
    },
  });
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(SongSubmission) as never, defaultValues: { title: '', author: '', language: 'English', lyrics: '', credits: '', permissionSource: '', rightsConfirmed: false } });

  return (
    <form
      id="add-song"
      noValidate
      onSubmit={handleSubmit((v) =>
        submit.mutate({ ...v, rightsConfirmed: true, ...(v.credits?.trim() ? { credits: v.credits.trim() } : { credits: undefined }), ...(v.permissionSource?.trim() ? {} : { permissionSource: undefined }) }),
      )}
      className="vf-card scroll-mt-[24px] lg:flex-1"
      aria-labelledby="add-song-title"
    >
      <h2 id="add-song-title" className="m-0 text-[16px] font-bold">
        Add a song
      </h2>
      <p className="vf-muted m-0 mb-[14px] mt-[2px]">Share a song once. Other churches can find it too.</p>
      <div className="flex flex-col gap-[12px] md:flex-row md:gap-[14px] lg:flex-col lg:gap-[12px]">
        <Field label="Title" error={errors.title?.message} className="md:flex-[1.4]">
          <Input type="text" invalid={!!errors.title} {...register('title')} />
        </Field>
        <Field label="Language" error={errors.language?.message} className="md:flex-1">
          <Select {...register('language')}>
            {LANGUAGES.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Author" error={errors.author?.message} className="mt-[12px]">
        <Input type="text" autoComplete="off" invalid={!!errors.author} {...register('author')} />
      </Field>
      <Field label="Lyrics" error={errors.lyrics?.message} className="mt-[12px]">
        <Textarea className="h-[84px]! lg:h-[104px]!" invalid={!!errors.lyrics} {...register('lyrics')} />
      </Field>
      <div className="vf-muted mb-[12px] mt-[4px] hidden lg:block">Leave a blank line between stanzas.</div>
      <Field
        label="Credits"
        error={errors.credits?.message}
        hint="Enter the name of the songwriter, copyright owner, original lyrics owner or organisation that should receive credit for these lyrics."
        className="mt-[12px] lg:mt-0"
      >
        <Input type="text" maxLength={300} autoComplete="off" placeholder="Enter the name of the songwriter, copyright owner or person/organisation to credit." invalid={!!errors.credits} {...register('credits')} />
      </Field>
      <label className="mt-[12px] flex items-start gap-[10px] rounded-[10px] bg-page p-[10px] text-[13px] leading-[1.5] lg:mt-0">
        <input type="checkbox" className="mt-[3px] h-[14px] w-[14px] flex-none accent-navy" aria-invalid={!!errors.rightsConfirmed || undefined} {...register('rightsConfirmed')} />
        <span>I have the right to share these lyrics with other churches on {brand.name}, or they are in the public domain.</span>
      </label>
      {errors.rightsConfirmed ? (
        <div role="alert" className="vf-field-error">
          {errors.rightsConfirmed.message}
        </div>
      ) : null}
      <Field label="Where does your permission come from? (optional)" error={errors.permissionSource?.message} className="mt-[12px]">
        <Textarea className="h-[56px]!" maxLength={1000} placeholder="For example: we hold a licence, the writer gave us permission, or the song is in the public domain." {...register('permissionSource')} />
      </Field>
      <div className="vf-muted mt-[4px] text-[12px]">Credits say who should be acknowledged. They are not permission to share the lyrics.</div>
      <div className="mt-[12px] flex flex-col gap-[12px] md:flex-row md:items-center md:gap-[16px] lg:flex-col lg:items-stretch lg:gap-0">
        <div className="vf-muted md:flex-1 lg:mb-[12px] lg:mt-[-2px]">We review every song before others can see it. Rights holders can ask us to remove a song.</div>
        <Button type="submit" variant="dark" loading={submit.isPending} className={cx('h-[44px]', 'lg:w-full')}>
          Submit for review
        </Button>
      </div>
      <MutationError error={submit.error} action="Submitting a song" />
    </form>
  );
}
