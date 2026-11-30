'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { SongReport, errorMessage } from '@versefloo/api-types';
import { Button, ButtonLink, Card, Field, PageHeader, PageSkeleton, Textarea, useToast } from '@versefloo/ui';
import { MutationError, QueryState } from '@/components/common/States';
import { useConsole } from '@/lib/console-store';
import { useSong, useToggleSet } from '@/lib/queries';
import { libraryService } from '@/services';
import { RightsPill } from './SongLibrary';

const rightsLabel = { 'public-domain': 'Public domain', licensed: 'Licensed', community: 'Community', 'in-review': 'In review' } as const;
const REASONS: Array<{ value: SongReport['reason']; label: string }> = [
  { value: 'wrong-lyrics', label: 'Wrong lyrics' },
  { value: 'rights-removal', label: 'I own the rights and want it removed' },
  { value: 'inappropriate', label: 'Not appropriate' },
];

/** Design 31 (desktop) / 41 (tablet). */
export function SongDetail({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  const { data: song, isLoading, error, refetch } = useSong(id);
  const toggle = useToggleSet();
  const show = useConsole((s) => s.show);
  const [reason, setReason] = useState<SongReport['reason']>('wrong-lyrics');
  const [details, setDetails] = useState('');
  const report = useMutation({
    mutationFn: () => libraryService.reportSong(id, SongReport.parse({ reason, details: details || undefined })),
    onSuccess: () => {
      setDetails('');
      toast.success('Thanks. We will look into it.');
    },
  });

  return (
    <>
      <PageHeader
        title={song?.title ?? 'Song'}
        subtitle={song ? `${song.author} · ${song.language}` : '…'}
        actions={<ButtonLink href="/songs">Back to library</ButtonLink>}
      />
      <QueryState isLoading={isLoading} error={error} onRetry={() => void refetch()} action="Loading the song" skeleton={<PageSkeleton cards={2} />}>
        {song ? (
          <div className="flex flex-col gap-[20px] lg:flex-row lg:items-start">
            <Card as="article" className="w-full lg:w-[560px] lg:flex-none" aria-labelledby="lyrics-h">
              <div className="mb-[16px] flex justify-between">
                <h2 id="lyrics-h" className="m-0 text-[16px] font-bold">
                  Lyrics
                </h2>
                <RightsPill rights={song.rights} />
              </div>
              {song.stanzas.length === 0 ? <p className="vf-muted m-0 text-[14px]">Lyrics are not available for this song yet.</p> : null}
              {song.stanzas.map((st, i) => (
                <div key={i} className="mb-[18px]">
                  <div className="vf-muted mb-[4px] text-[12px]">Stanza {i + 1}</div>
                  <p className="m-0 whitespace-pre-line font-serif text-[18px] leading-[1.55]">{st}</p>
                </div>
              ))}
            </Card>
            <Card className="w-full lg:flex-1">
              <dl className="m-0 text-[14px] leading-[30px]">
                {[
                  ['Author', song.author],
                  // credits are plain text (React escapes them); attribution only, not permission
                  ...(song.credits ? [['Credits', song.credits]] : []),
                  ['Language', song.language],
                  ['Source', rightsLabel[song.rights]],
                  ['Used by', `${song.usedBy.toLocaleString('en')} churches`],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between">
                    <dt className="vf-muted text-[14px]">{k}</dt>
                    <dd className="m-0 font-bold">{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-[14px] flex gap-[10px]">
                <Button
                  className="flex-1"
                  aria-pressed={song.inSet}
                  loading={toggle.isPending}
                  onClick={() =>
                    toggle.mutate(
                      { id, inSet: !song.inSet },
                      { onSuccess: () => toast.success(song.inSet ? 'Removed from your set.' : 'Added to your set.'), onError: (e) => toast.error(errorMessage(e)) },
                    )
                  }
                >
                  {song.inSet ? 'In your set' : 'Add to your set'}
                </Button>
                <Button
                  variant="dark"
                  className="flex-1"
                  disabled={song.stanzas.length === 0}
                  onClick={() => {
                    show({ kind: 'lyrics', song: song.title, stanzaIndex: 0, stanzaLabel: 'Stanza 1', lines: (song.stanzas[0] ?? '').split('\n') });
                    toast.success(`${song.title} is on screen.`);
                    router.push('/console');
                  }}
                >
                  Show on screen
                </Button>
              </div>
              <form
                className="mt-[16px] border-t border-line pt-[14px]"
                onSubmit={(e) => {
                  e.preventDefault();
                  report.mutate();
                }}
              >
                <fieldset className="m-0 border-0 p-0">
                  <legend className="mb-[8px] p-0 text-[14px] font-bold">Report a problem</legend>
                  {REASONS.map((r) => (
                    <label key={r.value} className="block text-[13px] leading-[28px]">
                      <input type="radio" name="reason" value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} className="accent-navy" /> {r.label}
                    </label>
                  ))}
                </fieldset>
                <Field label="Details" className="mt-[8px]">
                  <Textarea className="h-[64px]! py-[8px]!" value={details} onChange={(e) => setDetails(e.target.value)} maxLength={2000} />
                </Field>
                <Button type="submit" className="mt-[10px]" loading={report.isPending}>
                  Send report
                </Button>
                <MutationError error={report.error} action="Sending a report" />
              </form>
            </Card>
          </div>
        ) : null}
      </QueryState>
    </>
  );
}
