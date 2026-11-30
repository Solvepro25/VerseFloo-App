'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BibleSource, SongReview, Takedown, Translation } from '@versefloo/api-types';
import { IconCheck, IconClose, Button, ConfirmDialog, EmptyState, Field, GridTable, Input, PageHeader, PageSkeleton, Pill, Progress, Select, Switch, Textarea, cx, textLinkClass, type Column } from '@versefloo/ui';
import { useSession } from '@/lib/session';
import { adminService } from '@/services';
import { ActionError, CardHead, ExportCsvButton, LinkTabs, useAdminWrite } from '../common';

const rightsPill = {
  'public-domain': <Pill tone="green">Public domain</Pill>,
  recorded: <Pill tone="green">Recorded</Pill>,
  missing: <Pill tone="amber">Licence missing</Pill>,
};
const sourceLabel = { local: 'Local import', api: 'Fallback API', none: 'Not set up' } as const;

function Check({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-[8px] py-[4px] text-[13px]">
      <span className={cx('flex', ok ? 'text-success' : 'text-muted')}>{ok ? <IconCheck size={16} /> : <IconClose size={16} />}</span>
      {children}
    </li>
  );
}

/* ───────────── Bible translations (61) ───────────── */

export function TranslationsPage() {
  const { data, isLoading } = useQuery({ queryKey: ['translations'], queryFn: adminService.translations });
  const toggle = useAdminWrite(({ code, on }: { code: string; on: boolean }) => adminService.setTranslation(code, on), { success: 'Version updated.', invalidate: [['translations']] });
  const [version, setVersion] = useState('NASB');
  const [file, setFile] = useState<File | null>(null);
  const [licence, setLicence] = useState<File | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const licRef = useRef<HTMLInputElement>(null);
  const run = useAdminWrite(() => adminService.importTranslation(version, file!, licence), { success: 'Import started. The report appears when it finishes.', invalidate: [['translations']] });
  const accept = (f: File | undefined) => {
    if (!f) return;
    if (!/\.(usfm|sfm|xml|osis|usx|zip)$/i.test(f.name)) return setFile(null);
    setFile(f);
  };

  const columns: Column<Translation>[] = [
    { key: 'v', header: 'Version', cell: (t) => (<><div className="text-[14px] font-bold">{t.code}</div><div className="vf-muted">{t.name}</div></>) },
    {
      key: 's',
      header: 'Source',
      cell: (t) => (t.source === 'api' ? <Link href={`/bible-source?code=${t.code}`} className="text-navy">{sourceLabel[t.source]}</Link> : sourceLabel[t.source]),
    },
    { key: 'r', header: 'Rights', cell: (t) => rightsPill[t.rights] },
    { key: 'i', header: 'Imported', cell: (t) => t.imported },
    {
      key: 'st',
      header: 'Status',
      cell: (t) =>
        t.state === 'default' ? (
          <Pill tone="rose">Default</Pill>
        ) : (
          <Switch checked={t.state === 'on'} disabled={t.rights === 'missing'} label={t.code} onChange={(on) => toggle.mutate({ code: t.code, on })} />
        ),
    },
  ];

  return (
    <>
      <PageHeader title="Bible translations" subtitle="A version goes live only with a recorded licence" />
      {isLoading ? (
        <PageSkeleton cards={2} />
      ) : (
        <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
          <div className="vf-card min-w-0 wide:w-[640px] wide:flex-none">
            <GridTable caption="Bible translations" columns={columns} rows={data ?? []} rowKey={(t) => t.code} template="2.2fr 1.1fr 1.3fr 1fr .9fr" minWidth={560} />
          </div>
          <form
            className="vf-card w-full wide:w-[316px] wide:flex-none"
            aria-labelledby="imp-h"
            onSubmit={(e) => {
              e.preventDefault();
              if (file) run.mutate(undefined);
            }}
          >
            <h2 id="imp-h" className="m-0 mb-[14px] text-[15px] font-bold">
              Import a version
            </h2>
            <Field label="Version">
              <Select value={version} onChange={(e) => setVersion(e.target.value)}>
                {(data ?? []).filter((t) => t.state !== 'default').map((t) => (
                  <option key={t.code}>{t.code}</option>
                ))}
              </Select>
            </Field>
            <div
              role="button"
              tabIndex={0}
              aria-label="Choose a USFM, OSIS or USX file"
              onClick={() => fileRef.current?.click()}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                accept(e.dataTransfer.files[0]);
              }}
              className={cx('my-[12px] cursor-pointer rounded-[12px] border-[1.5px] border-dashed px-[12px] py-[22px] text-center text-[13px]', drag ? 'border-navy bg-active' : 'border-[#B9B3A9]')}
            >
              <div className="font-semibold">{file ? file.name : 'Drop a USFM, OSIS or USX file'}</div>
              <div className="vf-muted">{file ? `${Math.round(file.size / 1024)} KB` : 'or choose a file'}</div>
            </div>
            <input ref={fileRef} type="file" accept=".usfm,.sfm,.xml,.osis,.usx,.zip" className="sr-only" tabIndex={-1} aria-label="Bible text file" onChange={(e) => accept(e.target.files?.[0])} />
            <div className="mb-[14px] flex items-center gap-[8px] text-[13px]">
              <span className="flex-1">Licence document</span>
              {licence ? (
                <Pill tone="green">{licence.name.length > 18 ? `${licence.name.slice(0, 16)}…` : licence.name}</Pill>
              ) : (
                <button type="button" className="border-0 bg-transparent p-0" onClick={() => licRef.current?.click()}>
                  <Pill tone="amber">Required</Pill>
                </button>
              )}
              <input ref={licRef} type="file" accept=".pdf,.png,.jpg,.jpeg" className="sr-only" tabIndex={-1} onChange={(e) => setLicence(e.target.files?.[0] ?? null)} aria-label="Licence document" />
            </div>
            <Button type="submit" variant="dark" block disabled={!file || !licence} loading={run.isPending}>
              Run import
            </Button>
            <ActionError error={run.error} action="Importing a version" />
            <div className="mt-[16px] border-t border-line pt-[12px]">
              <div className="text-[13px] font-semibold">Last import: KJV v1</div>
              <div className="vf-muted mb-[6px] mt-[2px]">Passed · 66 books · 31,102 verses</div>
              <Link href="/audit-log?q=import" className={textLinkClass}>
                View report
              </Link>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

/* ───────────── Bible source (API) (71) ───────────── */

export function BibleSourcePage() {
  const code = useSearchParams()?.get('code') ?? 'NIV';
  const { data, isLoading } = useQuery({ queryKey: ['bible-source', code], queryFn: () => adminService.bibleSource(code) });
  const [form, setForm] = useState<BibleSource | null>(null);
  const [key, setKey] = useState('');
  const [replacing, setReplacing] = useState(false);
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  const save = useAdminWrite((v: BibleSource) => adminService.saveBibleSource(v), { success: 'Bible source saved.', invalidate: [['bible-source', code]] });
  const test = useAdminWrite(() => adminService.testBibleSource(code), { success: 'Tests finished.', onSuccess: (r) => setForm(r) });
  const conn = useAdminWrite(() => adminService.testBibleSource(code), { success: 'Connection works.' });
  const replace = useAdminWrite(() => adminService.replaceKey('bible', key), { success: 'Key replaced.', onSuccess: () => { setReplacing(false); setKey(''); } });
  if (isLoading || !form) return <PageSkeleton cards={3} />;
  const pct = (form.usage.calls / form.usage.limit) * 100;

  return (
    <>
      <PageHeader
        title={form.code}
        subtitle={`Served from ${form.provider} · not stored in our database`}
        actions={
          <>
            <Button loading={conn.isPending} onClick={() => conn.mutate(undefined)}>
              Test connection
            </Button>
            <Button variant="dark" loading={save.isPending} onClick={() => save.mutate(form)}>
              Save changes
            </Button>
          </>
        }
      />
      <ActionError error={save.error ?? conn.error} action="Bible source" className="mt-0" />
      <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
        <div className="flex flex-col gap-[20px] wide:w-[600px] wide:flex-none">
          <section className="vf-card">
            <CardHead title="Connection" />
            <div className="flex flex-col gap-[12px] sm:flex-row">
              <Field label="Provider" className="flex-1">
                <Select value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
                  <option>API.Bible</option>
                </Select>
              </Field>
              <Field label="Translation ID" className="flex-1">
                <Input value={form.translationId} onChange={(e) => setForm({ ...form, translationId: e.target.value })} />
              </Field>
            </div>
            <label className="vf-field mt-[12px]" htmlFor="bible-key">
              API key
            </label>
            <div className="mt-[4px] flex gap-[10px]">
              <input id="bible-key" type="password" value={replacing ? key : '••••••••••••••••'} readOnly={!replacing} onChange={(e) => setKey(e.target.value)} autoComplete="off" className="box-border h-[40px] min-w-0 flex-1 rounded-[10px] border border-input px-[12px] font-[inherit] text-[14px]" />
              {replacing ? (
                <Button variant="dark" disabled={key.length < 8} loading={replace.isPending} onClick={() => replace.mutate(undefined)}>
                  Save key
                </Button>
              ) : (
                <Button onClick={() => setReplacing(true)}>Replace key</Button>
              )}
            </div>
            <ActionError error={replace.error} action="Replacing the key" />
          </section>
          <section className="vf-card">
            <CardHead title="Storage and attribution" />
            <div className="flex flex-col gap-[12px] sm:flex-row">
              <Field label="Cache policy" className="flex-1">
                <Select value={form.cachePolicy} onChange={(e) => setForm({ ...form, cachePolicy: e.target.value })}>
                  <option>Cache up to 7 days</option>
                </Select>
              </Field>
              <Field label="Refresh limit" className="flex-1">
                <Input value={form.refreshLimit} readOnly />
              </Field>
            </div>
            <Field label="Attribution text" className="mt-[12px]">
              <Textarea className="h-[64px]! py-[8px]!" value={form.attribution} onChange={(e) => setForm({ ...form, attribution: e.target.value })} />
            </Field>
          </section>
          <section className="vf-card min-w-0">
            <CardHead title="Test passages">
              <Button size="sm" loading={test.isPending} onClick={() => test.mutate(undefined)}>
                Run tests
              </Button>
            </CardHead>
            <GridTable
              caption="Test passages"
              template="2.4fr 1fr 1fr"
              minWidth={360}
              rows={form.tests}
              rowKey={(t) => t.passage}
              columns={[
                { key: 'p', header: 'Passage', cell: (t) => t.passage },
                { key: 'r', header: 'Result', cell: (t) => <Pill tone={t.result === 'passed' ? 'green' : 'red'}>{t.result === 'passed' ? 'Passed' : 'Failed'}</Pill> },
                { key: 't', header: 'Time', cell: (t) => `${t.ms} ms` },
              ]}
            />
            <ActionError error={test.error} action="Running tests" />
          </section>
        </div>
        <div className="flex min-w-0 flex-col gap-[20px] wide:flex-1">
          <section className="vf-card">
            <CardHead title="Usage this month" />
            <div className="text-[26px] font-bold">
              {form.usage.calls.toLocaleString('en')} <span className="vf-muted text-[14px] font-medium">of {form.usage.limit.toLocaleString('en')} daily calls at peak</span>
            </div>
            <Progress value={pct} height={8} color={pct >= 80 ? '#C23B2E' : '#D9A21B'} className="mb-[6px] mt-[10px]" label="API usage" />
            <div className="vf-muted text-[13px]">Alert at 80% of the limit.</div>
          </section>
          <section className="vf-card">
            <CardHead title="Ready to go live" />
            <ul className="m-0 list-none p-0">
              {form.checklist.map((c) => (
                <Check key={c.label} ok={c.ok}>
                  {c.label}
                </Check>
              ))}
            </ul>
            <div className="mt-[12px]">{form.checklist.every((c) => c.ok) ? <Pill tone="green">Eligible in Coverage</Pill> : <Pill tone="amber">Not eligible yet</Pill>}</div>
          </section>
        </div>
      </div>
    </>
  );
}

/* ───────────── Song catalogue (62) + Takedown requests (70) ───────────── */

function SongTabs({ active, reviews, takedowns }: { active: 'review' | 'takedowns' | 'all'; reviews?: number; takedowns?: number }) {
  return (
    <LinkTabs
      label="Song catalogue"
      tabs={[
        { href: '/songs', label: `Review queue · ${reviews ?? '…'}`, active: active === 'review' },
        { href: '/takedowns', label: `Takedown requests · ${takedowns ?? '…'}`, active: active === 'takedowns' },
        { href: '/songs?tab=all', label: 'All songs', active: active === 'all' },
      ]}
    />
  );
}

export function SongCataloguePage() {
  const tab = useSearchParams()?.get('tab') === 'all' ? 'all' : 'review';
  const reviews = useQuery({ queryKey: ['song-reviews'], queryFn: adminService.songReviews });
  const takedowns = useQuery({ queryKey: ['takedowns'], queryFn: adminService.takedowns });
  const [selected, setSelected] = useState<string | null>(null);
  const { can } = useSession();
  const [confirm, setConfirm] = useState<null | 'reject' | 'remove'>(null);
  const list = useMemo(() => reviews.data ?? [], [reviews.data]);
  useEffect(() => {
    if (!selected && list[0]) setSelected(list[0].id);
  }, [list, selected]);
  const cur = list.find((s) => s.id === selected);
  const [reason, setReason] = useState('');
  const decide = useAdminWrite((d: 'approve' | 'reject' | 'remove') => adminService.reviewSong(selected ?? '', d, reason.trim() || undefined), {
    success: 'Decision saved.',
    invalidate: [['song-reviews'], ['audit']],
    onSuccess: () => {
      setConfirm(null);
      setReason('');
    },
  });

  const columns: Column<SongReview>[] = [
    { key: 's', header: 'Song', cell: (s) => (<><div className="text-[14px] font-bold">{s.title}</div><div className="vf-muted">{s.language}</div></>) },
    { key: 'b', header: 'Submitted by', cell: (s) => s.submittedBy },
    { key: 'r', header: 'Reports', cell: (s) => s.reports },
    { key: 'st', header: 'Status', cell: (s) => (s.status === 'reported' ? <Pill tone="red">Reported</Pill> : <Pill tone="amber">Pending</Pill>) },
  ];

  return (
    <>
      <PageHeader
        title="Song catalogue"
        subtitle="48,200 songs shared by churches"
        actions={<ExportCsvButton label="Export list" rows={list} filename="song-review-queue.csv" columns={[['Song', (s) => s.title], ['Author', (s) => s.author ?? ''], ['Credits', (s) => s.credits ?? ''], ['Rights declared', (s) => (s.rightsDeclared ? 'yes' : 'no')], ['Language', (s) => s.language], ['Submitted by', (s) => s.submittedBy], ['Reports', (s) => s.reports], ['Status', (s) => s.status]]} />}
      />
      <SongTabs active={tab} reviews={reviews.data?.length} takedowns={takedowns.data?.filter((t) => t.status === 'open').length} />
      {tab === 'all' ? (
        <div className="vf-card">
          <EmptyState title="All songs" body="The design has no screen for the full catalogue yet. Use the review queue and takedown requests to moderate songs." />
        </div>
      ) : reviews.isLoading ? (
        <PageSkeleton cards={2} />
      ) : (
        <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
          <div className="vf-card min-w-0 wide:w-[640px] wide:flex-none">
            <GridTable caption="Review queue" columns={columns} rows={list} rowKey={(s) => s.id} template="2.2fr 1.6fr .8fr 1fr" minWidth={480} selectedKey={selected} onRowClick={(s) => setSelected(s.id)} empty={<EmptyState title="Nothing waiting for review" />} />
          </div>
          {cur ? (
            <section className="vf-card w-full wide:w-[316px] wide:flex-none" aria-labelledby="rev-h" aria-live="polite">
              <h2 id="rev-h" className="m-0 mb-[14px] text-[15px] font-bold">
                Review: {cur.title}
              </h2>
              <div className="vf-muted -mt-[8px] mb-[10px]">
                {cur.language} · from {cur.submittedBy} · {cur.submittedAt.slice(0, 10)}
              </div>
              {/* everything a moderator must see before approving; values render as plain text */}
              <dl className="m-0 mb-[12px] grid grid-cols-[auto_1fr] gap-x-[10px] gap-y-[4px] text-[13px]">
                <dt className="vf-muted">Author</dt>
                <dd className="m-0">{cur.author ?? '-'}</dd>
                <dt className="vf-muted">Credits</dt>
                <dd className="m-0 break-words">{cur.credits || '-'}</dd>
                <dt className="vf-muted">Contributor</dt>
                <dd className="m-0 break-words">
                  {cur.submittedBy}
                  {cur.contributorEmail ? ` (${cur.contributorEmail})` : ''}
                </dd>
                <dt className="vf-muted">Rights declaration</dt>
                <dd className="m-0">{cur.rightsDeclared ? 'Made by the contributor' : 'Not made: cannot be approved'}</dd>
                {cur.permissionSource ? (
                  <>
                    <dt className="vf-muted">Permission source</dt>
                    <dd className="m-0 break-words">{cur.permissionSource}</dd>
                  </>
                ) : null}
                <dt className="vf-muted">Status</dt>
                <dd className="m-0">
                  {cur.status}
                  {cur.revision && cur.revision > 1 ? ` · revision ${cur.revision}` : ''}
                </dd>
                <dt className="vf-muted">Reports</dt>
                <dd className="m-0">
                  {cur.reports}
                  {cur.takedowns ? ` · ${cur.takedowns} takedown request${cur.takedowns === 1 ? '' : 's'}` : ''}
                </dd>
              </dl>
              <div className="vf-muted mb-[10px] text-[12px]">Credits are attribution only. They are not permission to share the lyrics.</div>
              <p className="m-0 whitespace-pre-line rounded-[12px] bg-page p-[14px] font-serif text-[14px] leading-[1.6]">{cur.lyrics || 'Lyrics load from the submission.'}</p>
              <ul className="m-0 my-[14px] list-none p-0">
                {cur.checks.map((c) => (
                  <Check key={c.label} ok={c.ok}>
                    {c.label}
                  </Check>
                ))}
              </ul>
              <div className="grid grid-cols-2 gap-[8px]">
                <Button
                  variant="dark"
                  className="px-0"
                  disabled={!can('songs.moderate') || cur.canApprove === false}
                  title={cur.canApprove === false ? 'Needs the rights declaration and no open takedown' : undefined}
                  loading={decide.isPending && decide.variables === 'approve'}
                  onClick={() => decide.mutate('approve')}
                >
                  Approve
                </Button>
                <Button className="px-0" disabled={!can('songs.moderate')} onClick={() => setConfirm('reject')}>
                  Reject
                </Button>
              </div>
              <Button block variant="danger" className="mt-[8px]" disabled={!can('songs.moderate')} onClick={() => setConfirm('remove')}>
                Remove from library
              </Button>
              <ActionError error={decide.error} action="Reviewing the song" />
            </section>
          ) : null}
        </div>
      )}
      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm && decide.mutate(confirm)}
        busy={decide.isPending}
        danger
        title={confirm === 'remove' ? `Remove ${cur?.title ?? 'this song'} from the library?` : `Reject ${cur?.title ?? 'this song'}?`}
        description="The uploader sees the reason. This is recorded in the audit log."
        confirmLabel={confirm === 'remove' ? 'Remove from library' : 'Reject'}
      >
        <Field label="Reason for the contributor">
          <Textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ActionError error={decide.error} action="Reviewing the song" />
      </ConfirmDialog>
    </>
  );
}

export function TakedownsPage() {
  const reviews = useQuery({ queryKey: ['song-reviews'], queryFn: adminService.songReviews });
  const { data, isLoading } = useQuery({ queryKey: ['takedowns'], queryFn: adminService.takedowns });
  const [selected, setSelected] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [confirm, setConfirm] = useState<null | 'remove' | 'reject'>(null);
  const list = useMemo(() => data ?? [], [data]);
  useEffect(() => {
    if (!selected && list[0]) setSelected(list[0].id);
  }, [list, selected]);
  const cur = list.find((t) => t.id === selected);
  const decide = useAdminWrite((d: 'remove' | 'reject') => adminService.decideTakedown(selected ?? '', d, notes), { success: 'Decision saved to the audit log.', invalidate: [['takedowns'], ['audit']], onSuccess: () => { setConfirm(null); setNotes(''); } });

  const columns: Column<Takedown>[] = [
    { key: 's', header: 'Song', cell: (t) => (<><div className="text-[14px] font-bold">{t.song}</div><div className="vf-muted">{t.language}</div></>) },
    { key: 'r', header: 'Requested by', cell: (t) => (<><div className="text-[14px] font-bold">{t.requester}</div><div className="vf-muted">{t.requesterEmail}</div></>) },
    { key: 'st', header: 'Status', cell: (t) => <Pill tone={t.status === 'open' ? 'amber' : t.status === 'removed' ? 'red' : 'neutral'}>{t.status === 'open' ? 'Open' : t.status === 'removed' ? 'Removed' : 'Rejected'}</Pill> },
    { key: 'd', header: 'Received', cell: (t) => t.received },
  ];

  return (
    <>
      <PageHeader
        title="Song catalogue"
        subtitle="Takedown requests from rights holders"
        actions={<ExportCsvButton label="Export list" rows={list} filename="takedown-requests.csv" columns={[['Song', (t) => t.song], ['Requested by', (t) => t.requester], ['Email', (t) => t.requesterEmail], ['Status', (t) => t.status], ['Received', (t) => t.received]]} />}
      />
      <LinkTabs
        label="Song catalogue"
        tabs={[
          { href: '/takedowns', label: `Takedown requests · ${list.filter((t) => t.status === 'open').length}`, active: true },
          { href: '/songs', label: `Review queue · ${reviews.data?.length ?? '…'}`, active: false },
          { href: '/songs?tab=all', label: 'All songs', active: false },
        ]}
      />
      {isLoading ? (
        <PageSkeleton cards={2} />
      ) : (
        <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
          <div className="vf-card min-w-0 wide:w-[640px] wide:flex-none">
            <GridTable caption="Takedown requests" columns={columns} rows={list} rowKey={(t) => t.id} template="2fr 2fr .9fr .8fr" minWidth={520} selectedKey={selected} onRowClick={(t) => setSelected(t.id)} empty={<EmptyState title="No takedown requests" />} />
          </div>
          {cur ? (
            <section className="vf-card w-full wide:w-[316px] wide:flex-none" aria-labelledby="td-h">
              <h2 id="td-h" className="m-0 mb-[14px] text-[15px] font-bold">
                {cur.song}
              </h2>
              <div className="vf-muted -mt-[8px] mb-[12px]">{cur.summary}</div>
              <p className="m-0 mb-[12px] rounded-[12px] bg-page p-[12px] text-[13px] leading-[20px]">{cur.request}</p>
              <ul className="m-0 mb-[12px] list-none p-0">
                {cur.checks.map((c) => (
                  <Check key={c.label} ok={c.ok}>
                    {c.label}
                  </Check>
                ))}
              </ul>
              <Field label="Notes (saved to the audit log)">
                <Textarea className="h-[64px]! py-[8px]!" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>
              <div className="mt-[12px] flex gap-[8px]">
                <Button variant="dark" className="flex-1 px-0" disabled={cur.status !== 'open'} onClick={() => setConfirm('remove')}>
                  Remove song
                </Button>
                <Button className="flex-1 px-0" disabled={cur.status !== 'open'} onClick={() => setConfirm('reject')}>
                  Reject
                </Button>
              </div>
            </section>
          ) : null}
        </div>
      )}
      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm && decide.mutate(confirm)}
        busy={decide.isPending}
        danger={confirm === 'remove'}
        title={confirm === 'remove' ? `Remove ${cur?.song ?? 'this song'}?` : 'Reject this takedown request?'}
        description={confirm === 'remove' ? 'The song is removed from the shared library for every church.' : 'The requester is told by email.'}
        confirmLabel={confirm === 'remove' ? 'Remove song' : 'Reject request'}
      >
        <ActionError error={decide.error} action="Deciding the takedown" />
      </ConfirmDialog>
    </>
  );
}
