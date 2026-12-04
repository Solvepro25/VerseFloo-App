'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { obsOsName, OBS_OS_NAMES, ObsArtifact, ObsVersion, type ObsAdminConnection, type ObsAdminEvent, type ObsAdminRelease, type ObsCount, type ObsOs, type ObsPolicy, type ObsReleaseInput, type ObsSupport } from '@versefloo/api-types';
import { Button, Checkbox, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, GridTable, Input, PageHeader, PageSkeleton, Pill, Select, Textarea, textLinkClass, type Column, type Tone } from '@versefloo/ui';
import { errorMessage } from '@versefloo/api-types';
import { useSession } from '@/lib/session';
import { adminService } from '@/services';
import { ActionError, CardHead, KpiCard, KpiRow, nf, useAdminWrite } from '../common';

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const KEY = { all: ['obs'], overview: ['obs', 'overview'], connections: ['obs', 'connections'], events: ['obs', 'events'], releases: ['obs', 'releases'] } as const;
const BAD_VERSION = 'Use a version such as 1.2.3';
const linkButton = `${textLinkClass} border-0 bg-transparent p-0`;

function Counts({ title, rows }: { title: string; rows: ObsCount[] }) {
  return (
    <section className="vf-card min-w-0 flex-1">
      <CardHead title={title} />
      {rows.length === 0 ? (
        <p className="vf-muted m-0 text-[13px]">Nothing connected yet</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {rows.map((r) => (
            <li key={r.label} className="flex justify-between gap-[12px] border-t border-line py-[8px] text-[13px] first:border-t-0">
              <span className="min-w-0 break-words">{title === 'Systems' ? obsOsName(r.label) : r.label}</span>
              <strong>{nf.format(r.count)}</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ───────────── connections and events ───────────── */

function Connections({ canRevoke }: { canRevoke: boolean }) {
  const { data, error, refetch } = useQuery({ queryKey: KEY.connections, queryFn: adminService.obsConnections, refetchInterval: 30_000 });
  const [target, setTarget] = useState<ObsAdminConnection | null>(null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | undefined>();
  const revoke = useAdminWrite((c: ObsAdminConnection) => adminService.revokeObsConnection(c.id, reason.trim()), { success: 'Connection revoked.', invalidate: [KEY.all], onSuccess: () => close() });
  const close = () => {
    setTarget(null);
    setReason('');
    setProblem(undefined);
    revoke.reset();
  };
  const columns: Column<ObsAdminConnection>[] = [
    { key: 'church', header: 'Church', cell: (c) => <span className="break-words font-semibold">{c.church}</span> },
    { key: 'client', header: 'Computer', cell: (c) => <span className="break-words">{c.clientName}</span> },
    { key: 'state', header: 'Status', cell: (c) => <Pill tone={c.online ? 'green' : 'neutral'}>{c.online ? 'Online' : 'Offline'}</Pill> },
    { key: 'versions', header: 'System and versions', cell: (c) => `${obsOsName(c.os)} · OBS ${c.obsVersion} · Plugin ${c.pluginVersion}` },
    { key: 'latency', header: 'Latency', cell: (c) => (c.latencyMs === null ? 'Unknown' : `${c.latencyMs} ms`) },
    { key: 'last', header: 'Last active', cell: (c) => when(c.lastActiveAt) },
    ...(canRevoke
      ? [
          {
            key: 'act',
            header: <span className="sr-only">Actions</span>,
            cell: (c: ObsAdminConnection) => (
              <button type="button" aria-label={`Revoke ${c.clientName}`} className={linkButton} onClick={() => setTarget(c)}>
                Revoke
              </button>
            ),
          },
        ]
      : []),
  ];
  return (
    <section className="vf-card min-w-0">
      <CardHead title="Connections">{data ? <span className="vf-muted text-[13px]">{nf.format(data.items.length)} of {nf.format(data.total)}, most recent first</span> : null}</CardHead>
      {error ? (
        <ErrorState body={errorMessage(error)} onRetry={() => void refetch()} />
      ) : !data ? (
        <PageSkeleton cards={1} />
      ) : (
        <GridTable caption="Connections" columns={columns} rows={data.items} rowKey={(c) => c.id} minWidth={980} template={`1.1fr 1fr .7fr 1.7fr .7fr 1.1fr${canRevoke ? ' .6fr' : ''}`} empty={<EmptyState title="No OBS connections yet" />} />
      )}
      <ConfirmDialog
        open={target !== null}
        onClose={close}
        onConfirm={() => {
          if (reason.trim().length < 5) return setProblem('Give a reason (5 characters or more)');
          if (target) revoke.mutate(target);
        }}
        danger
        busy={revoke.isPending}
        title="Revoke this connection?"
        description={target ? `${target.clientName} (${target.church}) is signed out at once. The church must approve it again to reconnect. This is recorded in the audit log.` : ''}
        confirmLabel="Revoke connection"
      >
        <Field label="Reason" error={problem}>
          <Input
            type="text"
            maxLength={200}
            invalid={!!problem}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setProblem(undefined);
            }}
          />
        </Field>
        <ActionError error={revoke.error} action="Revoking the connection" />
      </ConfirmDialog>
    </section>
  );
}

const ERROR_KINDS = ['auth_failed', 'connect_failed', 'version_refused'];
const eventColumns: Column<ObsAdminEvent>[] = [
  { key: 'at', header: 'Time', cell: (e) => when(e.at) },
  { key: 'kind', header: 'Event', cell: (e) => <Pill tone={ERROR_KINDS.includes(e.kind) ? 'red' : 'neutral'}>{e.kind.replaceAll('_', ' ')}</Pill> },
  { key: 'code', header: 'Code', cell: (e) => <span className="break-words">{e.code ?? 'None'}</span> },
  { key: 'plugin', header: 'Plugin', cell: (e) => e.pluginVersion ?? 'Unknown' },
  { key: 'obs', header: 'OBS', cell: (e) => e.obsVersion ?? 'Unknown' },
  { key: 'os', header: 'System', cell: (e) => (e.os ? obsOsName(e.os) : 'Unknown') },
];

function Events() {
  const { data, error, refetch } = useQuery({ queryKey: KEY.events, queryFn: adminService.obsEvents, refetchInterval: 30_000 });
  return (
    <section className="vf-card min-w-0">
      <CardHead title="Recent events" />
      {error ? (
        <ErrorState body={errorMessage(error)} onRetry={() => void refetch()} />
      ) : !data ? (
        <PageSkeleton cards={1} />
      ) : (
        <GridTable caption="Recent events" columns={eventColumns} rows={data} rowKey={(e) => e.id} minWidth={760} template="1.2fr 1.1fr 1.4fr .8fr .8fr .8fr" empty={<EmptyState title="No events yet" />} />
      )}
    </section>
  );
}

/* ───────────── version rules ───────────── */

function VersionRules({ policy, canManage }: { policy: ObsPolicy; canManage: boolean }) {
  const [min, setMin] = useState(policy.minimumPluginVersion ?? '');
  const [notice, setNotice] = useState(policy.notice ?? '');
  const [problem, setProblem] = useState<string | undefined>();
  const [confirm, setConfirm] = useState(false);
  const save = useAdminWrite((p: ObsPolicy) => adminService.saveObsPolicy(p), { success: 'Version rules saved.', invalidate: [KEY.all], onSuccess: () => setConfirm(false) });

  if (!canManage) {
    return (
      <section className="vf-card min-w-0">
        <CardHead title="Version rules" />
        <dl className="m-0 text-[13px] leading-[22px]">
          <dt className="vf-muted">Minimum plugin version</dt>
          <dd className="m-0 mb-[8px] font-semibold">{policy.minimumPluginVersion ?? 'Not set'}</dd>
          <dt className="vf-muted">Compatibility notice</dt>
          <dd className="m-0 break-words">{policy.notice ?? 'None'}</dd>
        </dl>
      </section>
    );
  }
  return (
    <section className="vf-card min-w-0">
      <CardHead title="Version rules" />
      <form
        noValidate
        className="flex flex-col gap-[12px]"
        onSubmit={(e) => {
          e.preventDefault();
          if (min.trim() && !ObsVersion.safeParse(min.trim()).success) return setProblem(BAD_VERSION);
          setProblem(undefined);
          save.reset();
          setConfirm(true);
        }}
      >
        <Field label="Minimum plugin version" error={problem} hint="Leave empty for no minimum.">
          <Input type="text" invalid={!!problem} value={min} onChange={(e) => { setMin(e.target.value); setProblem(undefined); }} />
        </Field>
        <Field label="Compatibility notice" hint="The plugin shows this when it checks for updates.">
          <Textarea rows={3} maxLength={500} value={notice} onChange={(e) => setNotice(e.target.value)} />
        </Field>
        <Button type="submit" variant="dark" className="self-start">
          Save version rules
        </Button>
      </form>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => save.mutate({ minimumPluginVersion: min.trim() || null, notice: notice.trim() || null })}
        busy={save.isPending}
        danger={Boolean(min.trim())}
        title="Save the version rules?"
        description={min.trim() ? `Plugins older than ${min.trim()} will not be able to connect or renew their sign-in until they are updated. This is recorded in the audit log.` : 'There will be no minimum plugin version. This is recorded in the audit log.'}
        confirmLabel="Save rules"
      >
        <ActionError error={save.error} action="Saving the version rules" />
      </ConfirmDialog>
    </section>
  );
}

/* ───────────── releases ───────────── */

type FileDraft = { os: ObsOs; arch: 'x64' | 'arm64'; variant: string; url: string; sha256: string; size: string; signed: boolean };
const emptyFile = (): FileDraft => ({ os: 'windows', arch: 'x64', variant: '', url: '', sha256: '', size: '', signed: false });

function ReleaseForm({ release, onClose }: { release: ObsAdminRelease | null; onClose: () => void }) {
  const [version, setVersion] = useState(release?.version ?? '');
  const [minObs, setMinObs] = useState(release?.minObsVersion ?? '32.0.0');
  const [maxObs, setMaxObs] = useState(release?.maxObsVersion ?? '');
  const [notes, setNotes] = useState(release?.notes ?? '');
  const [issues, setIssues] = useState(release?.knownIssues ?? '');
  const [files, setFiles] = useState<FileDraft[]>(() => (release ? release.artifacts.map((a) => ({ ...a, variant: a.variant ?? '', size: String(a.sizeBytes) })) : [emptyFile()]));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useAdminWrite((input: ObsReleaseInput) => (release ? adminService.updateObsRelease(release.id, input) : adminService.createObsRelease({ ...input, published: false })), {
    success: release ? 'Release updated.' : 'Draft saved. It is not public yet.',
    invalidate: [KEY.all],
    onSuccess: onClose,
  });
  const setFile = (i: number, patch: Partial<FileDraft>) => setFiles((all) => all.map((f, n) => (n === i ? { ...f, ...patch } : f)));

  const submit = () => {
    const found: Record<string, string> = {};
    const isVersion = (v: string) => ObsVersion.safeParse(v.trim()).success;
    if (!isVersion(version)) found.version = BAD_VERSION;
    if (!isVersion(minObs)) found.minObs = BAD_VERSION;
    if (maxObs.trim() && !isVersion(maxObs)) found.maxObs = BAD_VERSION;
    const artifacts: ObsArtifact[] = [];
    files.forEach((f, i) => {
      const parsed = ObsArtifact.safeParse({ os: f.os, arch: f.arch, ...(f.variant.trim() ? { variant: f.variant.trim() } : {}), url: f.url.trim(), sha256: f.sha256.trim(), sizeBytes: Number(f.size), signed: f.signed });
      if (parsed.success) artifacts.push(parsed.data);
      else for (const issue of parsed.error.issues) found[`${i}.${String(issue.path[0])}`] ??= issue.message;
    });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    save.mutate({ ...(release ? {} : { version: version.trim() }), minObsVersion: minObs.trim(), maxObsVersion: maxObs.trim() || null, notes: notes.trim(), knownIssues: issues.trim(), artifacts });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={release ? `Edit ${release.version}` : 'Add release'}
      description={release?.published ? 'This release is public, so changes appear on the website within a few minutes.' : 'This is a draft. Nothing is public until you publish it.'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="dark" loading={save.isPending} onClick={submit}>
            {release ? 'Save changes' : 'Save as draft'}
          </Button>
        </>
      }
    >
      <div className="flex max-h-[60vh] flex-col gap-[12px] overflow-y-auto p-[2px]">
        <Field label="Version" error={errors.version}>
          <Input type="text" value={version} readOnly={release !== null} invalid={!!errors.version} onChange={(e) => setVersion(e.target.value)} />
        </Field>
        <Field label="Oldest OBS version" error={errors.minObs}>
          <Input type="text" value={minObs} invalid={!!errors.minObs} onChange={(e) => setMinObs(e.target.value)} />
        </Field>
        <Field label="First OBS version that does not work" error={errors.maxObs} hint="Leave empty if there is no known limit.">
          <Input type="text" value={maxObs} invalid={!!errors.maxObs} onChange={(e) => setMaxObs(e.target.value)} />
        </Field>
        <Field label="Release notes">
          <Textarea rows={3} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Field label="Known issues">
          <Textarea rows={2} maxLength={5000} value={issues} onChange={(e) => setIssues(e.target.value)} />
        </Field>
        {files.map((f, i) => (
          <fieldset key={i} className="m-0 flex min-w-0 flex-col gap-[10px] rounded-[12px] border border-line p-[12px]">
            <legend className="px-[4px] text-[13px] font-bold">File {i + 1}</legend>
            <Field label="System">
              <Select value={f.os} onChange={(e) => setFile(i, { os: e.target.value as ObsOs })}>
                {Object.entries(OBS_OS_NAMES).map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Processor">
              <Select value={f.arch} onChange={(e) => setFile(i, { arch: e.target.value as 'x64' | 'arm64' })}>
                <option value="x64">x64</option>
                <option value="arm64">arm64</option>
              </Select>
            </Field>
            <Field label="Linux distribution (optional)" hint="For example, ubuntu-24.04" error={errors[`${i}.variant`]}>
              <Input type="text" maxLength={40} value={f.variant} invalid={!!errors[`${i}.variant`]} onChange={(e) => setFile(i, { variant: e.target.value })} />
            </Field>
            <Field label="Download link" error={errors[`${i}.url`]}>
              <Input type="url" value={f.url} invalid={!!errors[`${i}.url`]} onChange={(e) => setFile(i, { url: e.target.value })} />
            </Field>
            <Field label="SHA-256 checksum" error={errors[`${i}.sha256`]}>
              <Input type="text" spellCheck={false} value={f.sha256} invalid={!!errors[`${i}.sha256`]} onChange={(e) => setFile(i, { sha256: e.target.value })} />
            </Field>
            <Field label="File size in bytes" error={errors[`${i}.sizeBytes`]}>
              <Input type="number" min={1} value={f.size} invalid={!!errors[`${i}.sizeBytes`]} onChange={(e) => setFile(i, { size: e.target.value })} />
            </Field>
            <Checkbox label="This file is signed" checked={f.signed} onChange={(e) => setFile(i, { signed: e.target.checked })} />
            <button
              type="button"
              className={`${linkButton} self-start`}
              onClick={() => {
                setFiles((all) => all.filter((_, n) => n !== i));
                setErrors({});
              }}
            >
              Remove file {i + 1}
            </button>
          </fieldset>
        ))}
        <Button className="self-start" onClick={() => setFiles((all) => [...all, emptyFile()])}>
          Add another file
        </Button>
        <ActionError error={save.error} action="Saving the release" />
      </div>
    </Dialog>
  );
}

const SUPPORT_LABEL: Record<ObsSupport, string> = { SUPPORTED: 'Supported', DEPRECATED: 'Deprecated', DISABLED: 'Disabled' };
const SUPPORT_TONE: Record<ObsSupport, Tone> = { SUPPORTED: 'green', DEPRECATED: 'amber', DISABLED: 'red' };
type Change = { release: ObsAdminRelease; patch: { support: ObsSupport } | { published: boolean } };

function changeText({ release, patch }: Change) {
  const v = release.version;
  if ('published' in patch) {
    return patch.published
      ? { title: `Publish ${v}?`, body: 'Its files appear on the website, and the plugin can offer it as an update. First check each link, checksum and signing status.', label: 'Publish', danger: false }
      : { title: `Unpublish ${v}?`, body: 'It is removed from the website and from update checks. Computers that already use it keep working.', label: 'Unpublish', danger: true };
  }
  if (patch.support === 'DISABLED') return { title: `Disable ${v}?`, body: `Plugins running ${v} can no longer connect or renew their sign-in. One that is already connected can stay connected until its current sign-in expires.`, label: 'Disable version', danger: true };
  if (patch.support === 'DEPRECATED') return { title: `Deprecate ${v}?`, body: `Plugins running ${v} still connect, but users see a warning. It is no longer offered as a download.`, label: 'Deprecate version', danger: false };
  return { title: `Support ${v}?`, body: `Plugins running ${v} can connect without a warning, unless ${v} is below the minimum version.`, label: 'Support version', danger: false };
}

function Releases({ canManage }: { canManage: boolean }) {
  const { data, error, refetch } = useQuery({ queryKey: KEY.releases, queryFn: adminService.obsReleases });
  const [editing, setEditing] = useState<ObsAdminRelease | 'new' | null>(null);
  const [change, setChange] = useState<Change | null>(null);
  const apply = useAdminWrite((c: Change) => adminService.updateObsRelease(c.release.id, c.patch), { success: 'Release updated.', invalidate: [KEY.all], onSuccess: () => setChange(null) });
  const ask = (c: Change) => {
    apply.reset();
    setChange(c);
  };
  const columns: Column<ObsAdminRelease>[] = [
    { key: 'version', header: 'Version', cell: (r) => <strong>{r.version}</strong> },
    { key: 'state', header: 'Visibility', cell: (r) => <Pill tone={r.published ? 'green' : 'neutral'}>{r.published ? 'Published' : 'Draft'}</Pill> },
    {
      key: 'support',
      header: 'Support',
      cell: (r) =>
        canManage ? (
          <Select aria-label={`Support for ${r.version}`} value={r.support} onChange={(e) => ask({ release: r, patch: { support: e.target.value as ObsSupport } })}>
            {Object.entries(SUPPORT_LABEL).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </Select>
        ) : (
          <Pill tone={SUPPORT_TONE[r.support]}>{SUPPORT_LABEL[r.support]}</Pill>
        ),
    },
    { key: 'obs', header: 'OBS versions', cell: (r) => (r.maxObsVersion ? `${r.minObsVersion} up to, but not including, ${r.maxObsVersion}` : `${r.minObsVersion} or newer`) },
    { key: 'files', header: 'Files', cell: (r) => (r.artifacts.length === 0 ? 'None' : r.artifacts.map((a) => `${OBS_OS_NAMES[a.os]} ${a.variant ? `${a.variant} ` : ''}${a.arch}${a.signed ? '' : ' (not signed)'}`).join(', ')) },
    ...(canManage
      ? [
          {
            key: 'act',
            header: <span className="sr-only">Actions</span>,
            cell: (r: ObsAdminRelease) => (
              <span className="flex flex-wrap gap-[10px]">
                <button type="button" aria-label={`Edit ${r.version}`} className={linkButton} onClick={() => setEditing(r)}>
                  Edit
                </button>
                <button type="button" aria-label={`${r.published ? 'Unpublish' : 'Publish'} ${r.version}`} className={linkButton} onClick={() => ask({ release: r, patch: { published: !r.published } })}>
                  {r.published ? 'Unpublish' : 'Publish'}
                </button>
              </span>
            ),
          },
        ]
      : []),
  ];
  const text = change ? changeText(change) : null;
  return (
    <section className="vf-card min-w-0">
      <CardHead title="Releases">{canManage ? <Button onClick={() => setEditing('new')}>Add release</Button> : null}</CardHead>
      {error ? (
        <ErrorState body={errorMessage(error)} onRetry={() => void refetch()} />
      ) : !data ? (
        <PageSkeleton cards={1} />
      ) : (
        <GridTable caption="Releases" columns={columns} rows={data} rowKey={(r) => r.id} minWidth={920} template={`.6fr .8fr 1.1fr 1.4fr 1.6fr${canManage ? ' 1fr' : ''}`} empty={<EmptyState title="No releases yet" body="Downloads show “Not available yet” until you publish a release." />} />
      )}
      {editing ? <ReleaseForm release={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={change !== null}
        onClose={() => setChange(null)}
        onConfirm={() => change && apply.mutate(change)}
        busy={apply.isPending}
        danger={text?.danger ?? false}
        title={text?.title ?? ''}
        description={text ? `${text.body} This is recorded in the audit log.` : ''}
        confirmLabel={text?.label ?? 'Confirm'}
      >
        <ActionError error={apply.error} action="Updating the release" />
      </ConfirmDialog>
    </section>
  );
}

/** OBS Studio: connections, health, versions and releases. The API enforces every permission used here. */
export function ObsAdminPage() {
  const { can } = useSession();
  const { data, error, refetch, isFetching } = useQuery({ queryKey: KEY.overview, queryFn: adminService.obsOverview, refetchInterval: 30_000 });
  const failures = data?.errors24h.reduce((n, e) => n + e.count, 0) ?? 0;
  return (
    <>
      <PageHeader
        title="OBS Studio"
        subtitle="Plugin connections, versions and releases"
        actions={
          <Button loading={isFetching} onClick={() => void refetch()}>
            Refresh
          </Button>
        }
      />
      {error ? (
        <ErrorState body={errorMessage(error)} onRetry={() => void refetch()} />
      ) : !data ? (
        <PageSkeleton cards={4} />
      ) : (
        <>
          <KpiRow>
            <KpiCard label="Connected instances" value={nf.format(data.connections)} note="Authorised by churches" />
            <KpiCard label="Online now" value={nf.format(data.online)} note="Plugin connected" tone="good" />
            <KpiCard label="Average latency" value={data.averageLatencyMs === null ? 'Unknown' : `${data.averageLatencyMs} ms`} note="Reported by plugins" />
            <KpiCard label="Errors, 24 hours" value={nf.format(failures)} note={data.errors24h[0] ? `Most common: ${data.errors24h[0].label.replaceAll('_', ' ')}` : 'None'} tone={failures > 0 ? 'warn' : 'good'} />
          </KpiRow>
          <div className="flex flex-col gap-[20px] md:flex-row">
            <Counts title="Plugin versions" rows={data.pluginVersions} />
            <Counts title="OBS versions" rows={data.obsVersions} />
            <Counts title="Systems" rows={data.systems} />
          </div>
          <VersionRules key={JSON.stringify(data.policy)} policy={data.policy} canManage={can('obs.manage')} />
        </>
      )}
      <Connections canRevoke={can('obs.revoke')} />
      <Releases canManage={can('obs.manage')} />
      <Events />
    </>
  );
}
