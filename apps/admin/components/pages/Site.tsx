'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { brand, urls } from '@versefloo/config';
import { LegalSlug, SeoSettings, type SupportMessage } from '@versefloo/api-types';
import { Button, ButtonLink, Dialog, EmptyState, Field, GridTable, IconCheck, IconClose, Input, PageHeader, PageSkeleton, Pill, Switch, Textarea, cx, type Column } from '@versefloo/ui';
import { adminService } from '@/services';
import { ActionError, ButtonTabs, CardHead, ExportCsvButton, LinkTabs, useAdminWrite } from '../common';

/* ───────────── Support inbox (64) ───────────── */

export function SupportPage() {
  const { data, isLoading } = useQuery({ queryKey: ['inbox'], queryFn: adminService.inbox });
  const [tab, setTab] = useState<'all' | 'new' | 'handled'>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const list = (data ?? []).filter((m) => tab === 'all' || m.status === tab);
  useEffect(() => {
    if (!selected && list[0]) setSelected(list[0].id);
  }, [list, selected]);
  const cur = data?.find((m) => m.id === selected);
  const handled = useAdminWrite((id: string) => adminService.markHandled(id), { success: 'Marked as handled.', invalidate: [['inbox']] });

  const columns: Column<SupportMessage>[] = [
    { key: 'f', header: 'From', cell: (m) => (<><div className="text-[14px] font-bold">{m.name}</div><div className="vf-muted truncate">{m.email}</div></>) },
    { key: 'm', header: 'Message', cell: (m) => <span className="vf-muted block truncate text-[13px]">{m.message}</span> },
    { key: 's', header: 'Status', cell: (m) => (m.status === 'new' ? <Pill tone="amber">New</Pill> : <Pill tone="green">Handled</Pill>) },
    { key: 'r', header: 'Received', cell: (m) => m.received },
  ];
  return (
    <>
      <PageHeader
        title="Support inbox"
        subtitle="Messages from the landing page contact form"
        actions={<ExportCsvButton rows={list} filename="support-inbox.csv" columns={[['Name', (m) => m.name], ['Email', (m) => m.email], ['Message', (m) => m.message], ['Status', (m) => m.status], ['Received', (m) => m.receivedAt]]} />}
      />
      <ButtonTabs
        label="Messages"
        value={tab}
        onChange={(v) => { setTab(v); setSelected(null); }}
        tabs={[
          { value: 'all', label: `All · ${data?.length ?? '…'}` },
          { value: 'new', label: `New · ${data?.filter((m) => m.status === 'new').length ?? '…'}` },
          { value: 'handled', label: 'Handled' },
        ]}
      />
      {isLoading ? (
        <PageSkeleton cards={2} />
      ) : (
        <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
          <div className="vf-card min-w-0 wide:w-[640px] wide:flex-none">
            <GridTable caption="Messages" columns={columns} rows={list} rowKey={(m) => m.id} template="1.6fr 2.4fr .9fr .8fr" minWidth={520} selectedKey={selected} onRowClick={(m) => setSelected(m.id)} empty={<EmptyState title="No messages here" />} />
          </div>
          {cur ? (
            <section className="vf-card w-full wide:w-[316px] wide:flex-none" aria-labelledby="msg-h" aria-live="polite">
              <h2 id="msg-h" className="m-0 mb-[14px] text-[15px] font-bold">
                {cur.name}
              </h2>
              <div className="vf-muted -mt-[8px] mb-[12px]">
                {cur.email} · {cur.receivedAt}
              </div>
              <p className="m-0 rounded-[12px] bg-page p-[14px] text-[14px] leading-[22px]">{cur.message}</p>
              <div className="mt-[14px] flex flex-col gap-[8px]">
                <ButtonLink variant="dark" href={`mailto:${cur.email}?subject=${encodeURIComponent(`Re: your message to ${brand.name}`)}`}>
                  Reply by email
                </ButtonLink>
                <Button disabled={cur.status === 'handled'} loading={handled.isPending} onClick={() => handled.mutate(cur.id)}>
                  Mark as handled
                </Button>
              </div>
              <ActionError error={handled.error} action="Marking as handled" />
              <div className="vf-muted mt-[12px] text-[12px]">Replies are sent from your own email program.</div>
            </section>
          ) : null}
        </div>
      )}
    </>
  );
}

/* ───────────── Landing SEO (67) ───────────── */

function CheckRow({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-[8px] py-[4px] text-[13px]">
      <span className={cx('flex', ok ? 'text-success' : 'text-red-fg')}>{ok ? <IconCheck size={16} /> : <IconClose size={16} />}</span>
      {children}
    </li>
  );
}

export function SeoPage() {
  const { data, isLoading } = useQuery({ queryKey: ['seo'], queryFn: adminService.seo });
  const [form, setForm] = useState<SeoSettings | null>(null);
  const [errors, setErrors] = useState<Partial<Record<keyof SeoSettings, string>>>({});
  const imgRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  const save = useAdminWrite((v: SeoSettings) => adminService.saveSeo(v), { success: 'SEO saved. The landing page updates on the next deploy.', invalidate: [['seo'], ['audit']] });
  const replaceImage = useAdminWrite((f: File) => adminService.replaceShareImage(f), { success: 'Image replaced.' });
  if (isLoading || !form) return <PageSkeleton cards={3} />;
  const host = (() => {
    try {
      return new URL(form.canonical).host;
    } catch {
      return brand.domain;
    }
  })();
  const submit = () => {
    const r = SeoSettings.safeParse(form);
    if (!r.success) {
      setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path[0], i.message])));
      return;
    }
    setErrors({});
    save.mutate(r.data);
  };
  return (
    <>
      <PageHeader
        title="Landing SEO"
        subtitle="How the landing page appears in search and when shared"
        actions={
          <>
            <ButtonLink href={urls.site} target="_blank" rel="noopener">
              View landing page
            </ButtonLink>
            <Button variant="dark" loading={save.isPending} onClick={submit}>
              Save changes
            </Button>
          </>
        }
      />
      <ActionError error={save.error} action="Saving SEO" className="mt-0" />
      <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
        <section className="vf-card wide:w-[600px] wide:flex-none">
          <Field label="Page title" error={errors.title}>
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} invalid={!!errors.title} />
          </Field>
          <div className={cx('vf-muted mt-[4px] text-right', form.title.length > 60 && 'text-danger!')}>{form.title.length} / 60</div>
          <Field label="Meta description" error={errors.description} className="mt-[8px]">
            <Textarea className="h-[84px]!" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} invalid={!!errors.description} />
          </Field>
          <div className={cx('vf-muted mt-[4px] text-right', form.description.length > 160 && 'text-danger!')}>{form.description.length} / 160</div>
          <Field label="Canonical URL" error={errors.canonical} className="mt-[8px]">
            <Input type="url" value={form.canonical} onChange={(e) => setForm({ ...form, canonical: e.target.value })} invalid={!!errors.canonical} />
          </Field>
          <div className="mt-[12px] flex flex-col gap-[12px] sm:flex-row">
            <Field label="Search Console verification tag" className="flex-1">
              <Input value={form.verificationTag} onChange={(e) => setForm({ ...form, verificationTag: e.target.value })} />
            </Field>
            <Field label="Analytics ID" className="flex-1">
              <Input value={form.analyticsId} onChange={(e) => setForm({ ...form, analyticsId: e.target.value })} />
            </Field>
          </div>
          <div className="mt-[16px] flex items-center justify-between border-t border-line pt-[14px]">
            <div>
              <div className="text-[14px] font-semibold">Allow search engines to index</div>
              <div className="vf-muted">Turn off while testing.</div>
            </div>
            <Switch checked={form.indexable} onChange={(v) => setForm({ ...form, indexable: v })} label="Allow indexing" />
          </div>
        </section>
        <div className="flex min-w-0 flex-col gap-[20px] wide:flex-1">
          <section className="vf-card">
            <CardHead title="Search result preview" />
            <div className="text-[12px] text-muted">{host}</div>
            <div className="mb-[4px] mt-[2px] truncate text-[18px] text-[#1A4DA8]">{form.title}</div>
            <div className="line-clamp-2 text-[13px] leading-[1.5] text-muted-2">{form.description}</div>
          </section>
          <section className="vf-card">
            <CardHead title="Social share preview" />
            <div className="overflow-hidden rounded-[12px] border border-line">
              <div className="flex h-[130px] items-center justify-center bg-maroon px-[16px] text-center font-serif text-[22px] font-bold text-white">Your church presentation, automatically.</div>
              <div className="p-[12px]">
                <div className="vf-muted">{host}</div>
                <div className="text-[14px] font-bold">{brand.name}</div>
              </div>
            </div>
            <div className="mt-[12px] flex items-center gap-[10px] text-[13px]">
              <Button size="sm" onClick={() => imgRef.current?.click()}>
                Replace image
              </Button>
              <span className="vf-muted">1200 × 630</span>
              <input ref={imgRef} type="file" accept="image/png,image/jpeg" className="sr-only" tabIndex={-1} aria-label="Share image" onChange={(e) => e.target.files?.[0] && replaceImage.mutate(e.target.files[0])} />
            </div>
          </section>
          <section className="vf-card">
            <CardHead title="Checks" />
            <ul className="m-0 list-none p-0">
              <CheckRow ok={form.title.length > 0 && form.title.length <= 60}>Title length is {form.title.length <= 60 ? 'good' : 'too long'}</CheckRow>
              <CheckRow ok={form.description.length >= 50 && form.description.length <= 160}>Description length is {form.description.length <= 160 ? 'good' : 'too long'}</CheckRow>
              <CheckRow ok>Share image is set</CheckRow>
              <CheckRow ok>Sitemap is published</CheckRow>
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}

/* ───────────── Legal pages (68): draft · preview · publish ───────────── */

const TITLES: Record<LegalSlug, string> = { privacy: 'Privacy policy', terms: 'Terms of use', refund: 'Refund policy' };

function Markdown({ text }: { text: string }) {
  return (
    <div className="text-[14px] leading-[1.6]">
      {text.split(/\n\s*\n/).map((block, i) => {
        const [first, ...rest] = block.split('\n');
        if (first?.startsWith('## '))
          return (
            <div key={i} className="mb-[12px]">
              <div className="font-bold">{first.slice(3)}</div>
              {rest.length ? <div>{rest.join(' ')}</div> : null}
            </div>
          );
        return (
          <p key={i} className="m-0 mb-[12px]">
            {block}
          </p>
        );
      })}
    </div>
  );
}

export function LegalPagesPage() {
  const slugParam = LegalSlug.safeParse(useSearchParams()?.get('page'));
  const slug = slugParam.success ? slugParam.data : 'privacy';
  const { data, isLoading } = useQuery({ queryKey: ['legal', slug], queryFn: () => adminService.legal(slug) });
  const [body, setBody] = useState('');
  const [emailUsers, setEmailUsers] = useState(true);
  const [askToAccept, setAskToAccept] = useState(false);
  const [effective, setEffective] = useState('');
  const [preview, setPreview] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!data) return;
    setBody(data.body);
    setEmailUsers(data.emailUsers);
    setAskToAccept(data.askToAccept);
    setEffective(data.effectiveDate);
  }, [data]);
  const dirty = !!data && (body !== data.body || emailUsers !== data.emailUsers || askToAccept !== data.askToAccept || effective !== data.effectiveDate);
  const saveDraft = useAdminWrite(() => adminService.saveLegalDraft(slug, body, { emailUsers, askToAccept, effectiveDate: effective }), { success: 'Draft saved.', invalidate: [['legal', slug]] });
  const publish = useAdminWrite(() => adminService.publishLegal(slug), { success: 'Published. Visitors see the new version.', invalidate: [['legal', slug], ['audit']] });

  /** Toolbar: wraps the selection in Markdown the landing parser understands. */
  const wrap = (before: string, after = '', linePrefix = false) => {
    const el = ta.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e } = el;
    const sel = body.slice(s, e) || 'text';
    const insert = linePrefix ? sel.split('\n').map((l) => `${before}${l}`).join('\n') : `${before}${sel}${after}`;
    const next = body.slice(0, s) + insert + body.slice(e);
    setBody(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s, s + insert.length);
    });
  };

  return (
    <>
      <PageHeader title="Legal pages" subtitle="Edit what visitors and customers see" />
      <LinkTabs label="Legal pages" tabs={(Object.keys(TITLES) as LegalSlug[]).map((s) => ({ href: `/legal?page=${s}`, label: TITLES[s], active: s === slug }))} />
      {isLoading || !data ? (
        <PageSkeleton cards={2} />
      ) : (
        <div className="flex flex-col gap-[20px] wide:flex-row wide:items-start">
          <section className="vf-card min-w-0 wide:w-[640px] wide:flex-none" aria-label="Editor">
            <div className="mb-[14px] flex flex-wrap gap-[8px]" role="toolbar" aria-label="Formatting">
              <Button size="sm" className="px-[12px]" onClick={() => wrap('## ', '', true)} aria-label="Heading">H1</Button>
              <Button size="sm" className="px-[12px]" onClick={() => wrap('**', '**')} aria-label="Bold">B</Button>
              <Button size="sm" className="px-[12px]" onClick={() => wrap('_', '_')} aria-label="Italic">I</Button>
              <Button size="sm" className="px-[12px]" onClick={() => wrap('- ', '', true)}>List</Button>
              <Button size="sm" className="px-[12px]" onClick={() => wrap('[', '](https://)')}>Link</Button>
            </div>
            <div className="rounded-[12px] border border-line p-[20px]">
              <div className="mb-[6px] text-[22px] font-bold">{data.title}</div>
              <div className="vf-muted mb-[14px]">
                Draft v{data.draftVersion}
                {dirty ? ' · unsaved changes' : ''}
              </div>
              <label htmlFor="legal-body" className="sr-only">
                {data.title} content
              </label>
              <textarea
                id="legal-body"
                ref={ta}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="box-border min-h-[320px] w-full resize-y border-0 bg-transparent p-0 font-[inherit] text-[14px] leading-[1.6] text-navy outline-none"
              />
            </div>
          </section>
          <div className="flex min-w-0 flex-col gap-[20px] wide:flex-1">
            <section className="vf-card">
              <CardHead title="Versions" />
              <ul className="m-0 list-none p-0 text-[13px]">
                {data.versions.map((v, i) => (
                  <li key={v.label} className={cx('flex justify-between py-[6px]', i > 0 && 'border-t border-line')}>
                    <span className={v.state === 'old' ? '' : 'font-semibold'}>{v.label}</span>
                    {v.state === 'draft' ? <Pill tone={dirty ? 'amber' : 'neutral'}>{dirty ? 'Unsaved' : 'Saved'}</Pill> : <span className="vf-muted">{v.date}</span>}
                  </li>
                ))}
              </ul>
            </section>
            <section className="vf-card">
              <CardHead title="When you publish" />
              <div className="mb-[12px] flex items-center justify-between text-[13px]">
                <span>Email users about this change</span>
                <Switch checked={emailUsers} onChange={setEmailUsers} label="Email users" />
              </div>
              <div className="mb-[12px] flex items-center justify-between text-[13px]">
                <span>Ask users to accept again</span>
                <Switch checked={askToAccept} onChange={setAskToAccept} label="Ask to accept again" />
              </div>
              <Field label="Effective date">
                <Input value={effective} onChange={(e) => setEffective(e.target.value)} />
              </Field>
            </section>
            <div className="vf-card bg-page text-[13px]">
              Providers that receive audio are listed from <b>AI providers</b>.
            </div>
            <div className="flex gap-[8px]">
              <Button className="flex-1 px-0" loading={saveDraft.isPending} disabled={!dirty} onClick={() => saveDraft.mutate(undefined)}>
                Save draft
              </Button>
              <Button className="flex-1 px-0" onClick={() => setPreview(true)}>
                Preview
              </Button>
            </div>
            <Button variant="dark" className="h-[46px]" loading={publish.isPending} disabled={dirty} title={dirty ? 'Save the draft first' : undefined} onClick={() => publish.mutate(undefined)}>
              Publish v{data.draftVersion}
            </Button>
            <ActionError error={saveDraft.error ?? publish.error} action="Legal pages" className="mt-0" />
          </div>
        </div>
      )}
      <Dialog open={preview} onClose={() => setPreview(false)} title={`${data?.title ?? ''} · preview`} description={`Effective ${effective}`} className="max-w-[640px]!">
        <div className="max-h-[60vh] overflow-y-auto">
          <Markdown text={body} />
        </div>
      </Dialog>
    </>
  );
}
