'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { brand } from '@versefloo/config';
import type { AuditEntry, Health, LanguageRow, ProviderSettings, Staff, StaffRole } from '@versefloo/api-types';
import { Button, Dialog, EmptyState, Field, GridTable, IconCheck, Input, PageHeader, PageSkeleton, Pagination, Pill, SearchInput, Select, Switch, cx, textLinkClass, type Column, type Tone } from '@versefloo/ui';
import { adminService } from '@/services';
import { ActionError, CardHead, ExportCsvButton, useAdminWrite, useTable } from '../common';

/* ───────────── AI providers (63) ───────────── */

function KeyField({ slot }: { slot: 'speech' | 'reasoning' }) {
  const [replacing, setReplacing] = useState(false);
  const [key, setKey] = useState('');
  const replace = useAdminWrite(() => adminService.replaceKey(slot, key), { success: 'Key replaced. It is stored encrypted.', invalidate: [['audit']], onSuccess: () => { setReplacing(false); setKey(''); } });
  return (
    <>
      <label className="vf-field mt-[12px]" htmlFor={`${slot}-key`}>
        API key
      </label>
      <div className="mt-[4px] flex gap-[10px]">
        <input id={`${slot}-key`} type="password" autoComplete="off" value={replacing ? key : '••••••••••••••••'} readOnly={!replacing} onChange={(e) => setKey(e.target.value)} className="box-border h-[40px] min-w-0 flex-1 rounded-[10px] border border-input px-[12px] font-[inherit] text-[14px]" />
        {replacing ? (
          <Button variant="dark" disabled={key.length < 8} loading={replace.isPending} onClick={() => replace.mutate(undefined)}>
            Save key
          </Button>
        ) : (
          <Button onClick={() => setReplacing(true)}>Replace key</Button>
        )}
      </div>
      <div className="vf-muted mt-[6px]">Keys are stored encrypted and are never shown again.</div>
      <ActionError error={replace.error} action="Replacing the key" />
    </>
  );
}

const healthPill = { healthy: <Pill tone="green">Healthy</Pill>, degraded: <Pill tone="amber">Slow</Pill>, down: <Pill tone="red">Down</Pill> };

export function ProvidersPage() {
  const { data, isLoading } = useQuery({ queryKey: ['providers'], queryFn: adminService.providers });
  const [form, setForm] = useState<ProviderSettings | null>(null);
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  const save = useAdminWrite((v: ProviderSettings) => adminService.saveProviders(v), { success: 'Providers saved.', invalidate: [['providers'], ['audit']] });
  const test = useAdminWrite(() => adminService.testProviders(), { success: 'Connection test finished.' });
  if (isLoading || !form) return <PageSkeleton cards={4} />;
  const slot = (k: 'speech' | 'reasoning', patch: Partial<ProviderSettings['speech']>) => setForm({ ...form, [k]: { ...form[k], ...patch } });
  const threshold = (k: keyof ProviderSettings['thresholds'], label: string) => (
    <label className="vf-field mb-[14px]">
      <div className="flex justify-between">
        <span>{label}</span>
        <span className="font-bold text-navy">{form.thresholds[k].toFixed(2)}</span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={Math.round(form.thresholds[k] * 100)}
        onChange={(e) => setForm({ ...form, thresholds: { ...form.thresholds, [k]: Number(e.target.value) / 100 } })}
        className="h-[24px]! border-0! p-0!"
      />
    </label>
  );
  const card = (k: 'speech' | 'reasoning', title: string, withKey: boolean) => (
    <section className="vf-card wide:w-[600px]" aria-labelledby={`${k}-h`}>
      <div className="mb-[12px] flex flex-wrap items-center justify-between gap-[10px]">
        <h2 id={`${k}-h`} className="m-0 text-[15px] font-bold">
          {title}
        </h2>
        <span className="flex items-center gap-[10px]">
          {healthPill[form[k].health]}
          <Switch checked={form[k].enabled} onChange={(v) => slot(k, { enabled: v })} label={`${title} enabled`} />
        </span>
      </div>
      <div className="flex flex-col gap-[12px] sm:flex-row">
        <Field label="Primary provider" className="flex-1">
          <Select value={form[k].primary} onChange={(e) => slot(k, { primary: e.target.value })}>
            {form.options[k].filter((o) => o !== 'None').map((o) => (
              <option key={o}>{o}</option>
            ))}
          </Select>
        </Field>
        <Field label="Fallback provider" className="flex-1">
          <Select value={form[k].fallback} onChange={(e) => slot(k, { fallback: e.target.value })}>
            {form.options[k].map((o) => (
              <option key={o}>{o}</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Model ID" className="mt-[12px]">
        <Input value={form[k].modelId} onChange={(e) => slot(k, { modelId: e.target.value })} />
      </Field>
      {withKey ? <KeyField slot={k} /> : null}
    </section>
  );
  return (
    <>
      <PageHeader
        title="AI providers"
        subtitle="Model IDs are configuration, checked against each provider’s docs"
        actions={
          <>
            <Button loading={test.isPending} onClick={() => test.mutate(undefined)}>
              Test connection
            </Button>
            <Button variant="dark" loading={save.isPending} onClick={() => save.mutate(form)}>
              Save changes
            </Button>
          </>
        }
      />
      <ActionError error={save.error ?? test.error} action="AI providers" className="mt-0" />
      <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
        <div className="flex flex-col gap-[20px]">
          {card('speech', 'Speech recognition', true)}
          {card('reasoning', 'Reasoning and extraction', false)}
        </div>
        <div className="flex min-w-0 flex-col gap-[20px] wide:flex-1">
          <section className="vf-card">
            <CardHead title="Confidence thresholds" />
            {threshold('autoShow', 'Show scripture automatically')}
            {threshold('suggest', 'Suggest scripture to the operator')}
            {threshold('songLock', 'Lock onto a song')}
          </section>
          <section className="vf-card min-w-0">
            <CardHead title="Usage this month" />
            <GridTable
              caption="Usage this month"
              template="1.6fr 1fr 1fr"
              minWidth={300}
              rows={form.usage}
              rowKey={(u) => u.service}
              columns={[
                { key: 's', header: 'Service', cell: (u) => u.service },
                { key: 'c', header: 'Calls', cell: (u) => u.calls },
                { key: 'e', header: 'Errors', cell: (u) => u.errors },
              ]}
            />
          </section>
        </div>
      </div>
    </>
  );
}

/* ───────────── Languages (65) ───────────── */

const listing: Record<LanguageRow['gemini'], [Tone, string]> = { listed: ['green', 'Listed'], unverified: ['amber', 'Unverified'], 'not-listed': ['neutral', 'Not listed'] };
const testPill: Record<LanguageRow['test'], [Tone, string]> = { passed: ['green', 'Passed'], failed: ['red', 'Failed'], 'not-run': ['neutral', 'Not run'] };

export function LanguagesPage() {
  const { data, isLoading } = useQuery({ queryKey: ['languages'], queryFn: adminService.languages });
  const [rows, setRows] = useState<LanguageRow[] | null>(null);
  useEffect(() => {
    if (data) setRows(data);
  }, [data]);
  const save = useAdminWrite((v: LanguageRow[]) => adminService.saveLanguages(v), { success: 'Languages saved.', invalidate: [['languages']] });
  const evaluate = useAdminWrite(() => adminService.runLanguageEvaluation(), { success: 'Evaluation started.' });
  const columns: Column<LanguageRow>[] = [
    { key: 'n', header: 'Language', cell: (l) => (<><div className="text-[14px] font-bold">{l.name}</div><div className="vf-muted">{l.isDefault ? 'Default' : ''}</div></>) },
    { key: 'g', header: 'Gemini Live', cell: (l) => <Pill tone={listing[l.gemini][0]}>{listing[l.gemini][1]}</Pill> },
    { key: 'd', header: 'Deepgram', cell: (l) => <Pill tone={listing[l.deepgram][0]}>{listing[l.deepgram][1]}</Pill> },
    { key: 't', header: `${brand.name} test`, cell: (l) => <Pill tone={testPill[l.test][0]}>{testPill[l.test][1]}</Pill> },
    {
      key: 'e',
      header: 'Enabled',
      cell: (l) => (
        <Switch
          checked={l.enabled}
          // a language goes live only when a provider lists it and it passes our test
          disabled={l.isDefault || l.test !== 'passed' || (l.gemini !== 'listed' && l.deepgram !== 'listed')}
          label={`${l.name} enabled`}
          onChange={(v) => setRows((r) => (r ? r.map((x) => (x.name === l.name ? { ...x, enabled: v } : x)) : r))}
        />
      ),
    },
  ];
  return (
    <>
      <PageHeader
        title="Languages"
        subtitle={`A language goes live only when a provider lists it and it passes the ${brand.name} test`}
        actions={
          <>
            <Button loading={evaluate.isPending} onClick={() => evaluate.mutate(undefined)}>
              Run evaluation
            </Button>
            <Button variant="dark" disabled={!rows} loading={save.isPending} onClick={() => rows && save.mutate(rows)}>
              Save changes
            </Button>
          </>
        }
      />
      <ActionError error={save.error ?? evaluate.error} action="Languages" className="mt-0" />
      <div className="vf-card min-w-0">
        {isLoading || !rows ? (
          <PageSkeleton cards={1} />
        ) : (
          <>
            <GridTable caption="Languages" columns={columns} rows={rows} rowKey={(l) => l.name} template="1.6fr 1.2fr 1.2fr 1.2fr .8fr" minWidth={600} />
            <div className="vf-muted mt-[10px] text-[13px]">Listed means the provider documents support. Unverified means it must be confirmed before use.</div>
          </>
        )}
      </div>
    </>
  );
}

/* ───────────── System health (69) ───────────── */

const dot = { healthy: '#0B7A5E', degraded: '#D9A21B', down: '#C23B2E' };
const errTone: Record<Health['errors'][number]['state'], [Tone, string]> = { retried: ['amber', 'Retried'], open: ['red', 'Open'], resolved: ['green', 'Resolved'] };

function LatencyChart({ scripture, lyrics }: Health['latency']) {
  const pts = (ys: number[]) => ys.map((y, i) => `${Math.round((i / (ys.length - 1)) * 556)},${y}`).join(' ');
  return (
    <svg viewBox="0 0 556 170" width="100%" height="170" role="img" aria-label="Pipeline latency, scripture and lyrics, last 24 hours">
      <path d="M0 130H556M0 80H556M0 30H556" stroke="#E7E2DA" />
      <polyline fill="none" stroke="#0B7A5E" strokeWidth="3" points={pts(scripture)} />
      <polyline fill="none" stroke="#14284B" strokeWidth="3" points={pts(lyrics)} />
    </svg>
  );
}

export function HealthPage() {
  const { data, isLoading, refetch, isFetching } = useQuery({ queryKey: ['health'], queryFn: adminService.health, refetchInterval: 30_000 });
  return (
    <>
      <PageHeader
        title="System health"
        subtitle="Live status of every service"
        actions={
          <Button loading={isFetching} onClick={() => void refetch()}>
            Refresh
          </Button>
        }
      />
      {isLoading || !data ? (
        <PageSkeleton cards={4} />
      ) : (
        <>
          <ul className="m-0 grid list-none grid-cols-2 gap-[16px] p-0 sm:grid-cols-4">
            {data.services.map((s) => (
              <li key={s.name} className="vf-card box-border min-h-[84px] p-[16px]">
                <div className="flex items-center gap-[8px]">
                  <span aria-hidden="true" className="h-[9px] w-[9px] flex-none rounded-full" style={{ background: dot[s.state] }} />
                  <span className="text-[14px] font-bold">{s.name}</span>
                  <span className="sr-only">{s.state}</span>
                </div>
                <div className="vf-muted mt-[6px]">{s.detail}</div>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
            <section className="vf-card min-w-0 wide:h-[330px] wide:w-[600px] wide:flex-none">
              <CardHead title="Pipeline latency, 24 hours" />
              <LatencyChart {...data.latency} />
              <div className="mt-[6px] flex gap-[16px] text-[12px]">
                <span className="font-semibold text-success">Scripture</span>
                <span className="font-semibold text-deep">Lyrics</span>
              </div>
            </section>
            <section className="vf-card min-w-0 wide:h-[330px] wide:flex-1">
              <CardHead title="Recent errors" />
              <GridTable
                caption="Recent errors"
                template=".6fr 2fr .9fr"
                minWidth={360}
                rows={data.errors}
                rowKey={(e) => `${e.time}-${e.error}`}
                columns={[
                  { key: 't', header: 'Time', cell: (e) => e.time },
                  { key: 'e', header: 'Error', cell: (e) => e.error },
                  { key: 's', header: 'State', cell: (e) => <Pill tone={errTone[e.state][0]}>{errTone[e.state][1]}</Pill> },
                ]}
              />
            </section>
          </div>
        </>
      )}
    </>
  );
}

/* ───────────── Admin team (66) ───────────── */

const roleMatrix: Array<[string, boolean]> = [
  ['View customers and payments', true],
  ['Reset device, extend, grant hours', true],
  ['Moderate songs', true],
  ['Change pricing and plans', false],
  ['Provider keys and Bible sources', false],
  ['Payment override', false],
  ['Edit legal pages and SEO', false],
  ['Manage admin team', false],
];

export function TeamPage() {
  const { data, isLoading } = useQuery({ queryKey: ['team'], queryFn: adminService.team });
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StaffRole>('support');
  const [touched, setTouched] = useState(false);
  const invite = useAdminWrite(() => adminService.inviteStaff(email.trim(), role), { success: 'Invite sent.', invalidate: [['team']], onSuccess: () => { setInviting(false); setEmail(''); } });
  const reset = useAdminWrite((id: string) => adminService.resetStaff2fa(id), { success: 'Two-step verification reset.', invalidate: [['team'], ['audit']] });
  const resend = useAdminWrite((s: Staff) => adminService.inviteStaff(s.email, s.role), { success: 'Invite sent again.' });
  const emailOk = z.string().email().safeParse(email.trim()).success;

  const columns: Column<Staff>[] = [
    { key: 'a', header: 'Admin', cell: (s) => (<><div className="text-[14px] font-bold">{s.name}</div><div className="vf-muted truncate">{s.email}</div></>) },
    { key: 'r', header: 'Role', cell: (s) => (s.role === 'super' ? <Pill tone="rose">Super Admin</Pill> : <Pill tone="blue">Support Admin</Pill>) },
    { key: 'f', header: 'Authenticator', cell: (s) => (s.twoFactor === 'enabled' ? <Pill tone="green">Enabled</Pill> : <Pill tone="amber">Setup pending</Pill>) },
    { key: 'l', header: 'Last active', cell: (s) => s.lastActive },
    {
      key: 'x',
      header: <span className="sr-only">Action</span>,
      cell: (s) =>
        s.twoFactor === 'pending' ? (
          <button type="button" className={cx(textLinkClass, 'border-0 bg-transparent p-0')} onClick={() => resend.mutate(s)}>
            Resend invite
          </button>
        ) : (
          <button type="button" className={cx(textLinkClass, 'border-0 bg-transparent p-0')} onClick={() => reset.mutate(s.id)}>
            Reset 2FA
          </button>
        ),
    },
  ];
  return (
    <>
      <PageHeader title="Admin team" subtitle="Who can sign in to the admin console" actions={<Button variant="dark" onClick={() => setInviting(true)}>Invite admin</Button>} />
      <ActionError error={reset.error ?? resend.error} action="Admin team" className="mt-0" />
      <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
        <div className="vf-card min-w-0 wide:w-[600px] wide:flex-none">
          {isLoading ? <PageSkeleton cards={1} /> : <GridTable caption="Admins" columns={columns} rows={data ?? []} rowKey={(s) => s.id} template="2fr 1.2fr 1.2fr .9fr 1fr" minWidth={540} />}
        </div>
        <section className="vf-card min-w-0 wide:flex-1">
          <h2 className="m-0 mb-[12px] text-[16px] font-bold">What each role can do</h2>
          <GridTable
            caption="Role permissions"
            template="2.4fr .8fr .8fr"
            minWidth={320}
            rows={roleMatrix}
            rowKey={(r) => r[0]}
            columns={[
              { key: 'a', header: 'Action', cell: (r) => r[0] },
              { key: 's', header: 'Super', cell: () => <span className="flex justify-center text-success"><IconCheck size={16} /><span className="sr-only">Yes</span></span> },
              { key: 'p', header: 'Support', cell: (r) => (r[1] ? <span className="flex justify-center text-success"><IconCheck size={16} /><span className="sr-only">Yes</span></span> : <span className="vf-muted block text-center"><span aria-hidden="true">–</span><span className="sr-only">No</span></span>) },
            ]}
          />
        </section>
      </div>
      <Dialog
        open={inviting}
        onClose={() => setInviting(false)}
        title="Invite an admin"
        description="They get an email to set a password and an authenticator."
        footer={
          <>
            <Button onClick={() => setInviting(false)}>Cancel</Button>
            <Button variant="dark" loading={invite.isPending} onClick={() => { setTouched(true); if (emailOk) invite.mutate(undefined); }}>
              Send invite
            </Button>
          </>
        }
      >
        <Field label="Email" error={touched && !emailOk ? 'Enter a valid email' : undefined}>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={touched && !emailOk} />
        </Field>
        <Field label="Role" className="mt-[12px]">
          <Select value={role} onChange={(e) => setRole(e.target.value as StaffRole)}>
            <option value="support">Support Admin</option>
            <option value="super">Super Admin</option>
          </Select>
        </Field>
        <ActionError error={invite.error} action="Inviting an admin" />
      </Dialog>
    </>
  );
}

/* ───────────── Audit log (73) ───────────── */

export function AuditLogPage() {
  const initialQ = useSearchParams()?.get('q') ?? '';
  const { data, isLoading } = useQuery({ queryKey: ['audit'], queryFn: adminService.audit });
  const [admin, setAdmin] = useState('all');
  const [action, setAction] = useState('all');
  const [period, setPeriod] = useState('30');
  const t = useTable(data, {
    search: (a) => `${a.target} ${a.admin} ${a.action} ${a.change}`,
    filter: admin === 'all' && action === 'all' ? undefined : (a) => (admin === 'all' || a.admin === admin) && (action === 'all' || a.action === action),
    pageSize: 8,
  });
  useEffect(() => {
    if (initialQ) t.setQ(initialQ);
    // only on first load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const admins = [...new Set((data ?? []).map((a) => a.admin))];
  const actions = [...new Set((data ?? []).map((a) => a.action))];
  const columns: Column<AuditEntry>[] = [
    { key: 't', header: 'Time', cell: (a) => a.time },
    { key: 'a', header: 'Admin', cell: (a) => a.admin },
    { key: 'x', header: 'Action', cell: (a) => a.action },
    { key: 'g', header: 'Target', cell: (a) => a.target },
    { key: 'c', header: 'Change', cell: (a) => a.change },
    { key: 'i', header: 'IP', cell: (a) => a.ip },
  ];
  const sel = 'm-0! w-auto! font-semibold!';
  return (
    <>
      <PageHeader
        title="Audit log"
        subtitle="Every admin change is recorded and cannot be edited"
        actions={<ExportCsvButton rows={t.filtered} filename="audit-log.csv" columns={[['Time', (a) => a.time], ['Admin', (a) => a.admin], ['Action', (a) => a.action], ['Target', (a) => a.target], ['Change', (a) => a.change], ['IP', (a) => a.ip]]} />}
      />
      <div className="flex flex-col gap-[10px] wide:flex-row wide:items-center">
        <SearchInput label="Search the audit log" placeholder="Search target or admin" value={t.q} onChange={(e) => t.setQ(e.target.value)} className="w-full wide:w-[300px]" />
        <div className="flex flex-wrap gap-[10px]">
          <label className="vf-field m-0">
            <span className="sr-only">Admin</span>
            <Select value={admin} onChange={(e) => { setAdmin(e.target.value); t.resetPage(); }} className={sel}>
              <option value="all">All admins</option>
              {admins.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </Select>
          </label>
          <label className="vf-field m-0">
            <span className="sr-only">Action</span>
            <Select value={action} onChange={(e) => { setAction(e.target.value); t.resetPage(); }} className={sel}>
              <option value="all">All actions</option>
              {actions.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </Select>
          </label>
          <label className="vf-field m-0">
            <span className="sr-only">Period</span>
            <Select value={period} onChange={(e) => setPeriod(e.target.value)} className={sel}>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
            </Select>
          </label>
        </div>
      </div>
      <div className="vf-card min-w-0">
        {isLoading ? (
          <PageSkeleton cards={1} />
        ) : (
          <>
            <GridTable caption="Audit log" columns={columns} rows={t.rows} rowKey={(a) => a.id} template="1.1fr .8fr 1.2fr 1.4fr 1.8fr .9fr" minWidth={760} empty={<EmptyState title="No entries match" />} />
            <Pagination page={t.page} pageCount={t.pageCount} onPage={t.setPage} total={t.total} label="entries" />
          </>
        )}
      </div>
    </>
  );
}
