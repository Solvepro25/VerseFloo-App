'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { OtpCode } from '@versefloo/api-types';
import { Button, Card, ConfirmDialog, PageHeader, Skeleton, cx, textLinkClass, useToast } from '@versefloo/ui';
import { OtpInput } from '@/components/common/OtpInput';
import { MutationError } from '@/components/common/States';
import { qk, useAccount, useExport } from '@/lib/queries';
import { accountService, authService, isDemo } from '@/services';

/** Design 30 (desktop) / 40 (tablet). */
export function YourData() {
  const { data: account } = useAccount();
  const exp = useExport();
  const qc = useQueryClient();
  const toast = useToast();
  const [code, setCode] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const sent = useRef(false);

  // the deletion code is emailed once when this page opens (design: "Enter the code we sent to …")
  useEffect(() => {
    if (!account || sent.current) return;
    sent.current = true;
    authService
      .sendCode({ email: account.email, intent: 'delete-data' })
      .then(() => isDemo && toast.show('Demo mode: no email was sent.'))
      .catch(() => {});
  }, [account, toast]);

  const requestExport = useMutation({
    mutationFn: accountService.requestExport,
    onSuccess: (d) => {
      qc.setQueryData(qk.export, d);
      toast.success('We will email you a link when the file is ready.');
    },
  });
  const del = useMutation({
    mutationFn: () => accountService.deleteData(code),
    onSuccess: () => {
      setConfirm(false);
      window.location.assign('/sign-in');
    },
  });

  return (
    <>
      <PageHeader title="Your data" subtitle="Export or delete your information" />
      <div className="flex flex-col gap-[20px] lg:flex-row lg:items-start">
        <Card className="w-full lg:w-[480px] lg:flex-none" aria-labelledby="export-h">
          <h2 id="export-h" className="m-0 mb-[12px] text-[16px] font-bold">
            Export my data
          </h2>
          <p className="vf-muted m-0 mb-[14px] text-[14px] leading-[22px]">We will email you a link to a file with your account details, songs and service history.</p>
          <Button onClick={() => requestExport.mutate()} loading={requestExport.isPending}>
            Request export
          </Button>
          <MutationError error={requestExport.error} action="Requesting an export" />
          {exp.isLoading ? (
            <Skeleton className="mt-[16px] h-[44px]" />
          ) : exp.data?.status === 'ready' ? (
            <div className="mt-[16px] flex items-center justify-between border-t border-line pt-[12px]">
              <div>
                <div className="text-[14px] font-semibold">Last export ready</div>
                <div className="vf-muted">Link expires in {exp.data.expiresInDays ?? 7} days</div>
              </div>
              {exp.data.downloadUrl ? (
                <a href={exp.data.downloadUrl} className={textLinkClass}>
                  Download
                </a>
              ) : (
                <button type="button" className={cx(textLinkClass, 'border-0 bg-transparent p-0')} onClick={() => toast.error('The export file needs the backend. Not connected.')}>
                  Download
                </button>
              )}
            </div>
          ) : exp.data?.status === 'pending' ? (
            <div className="vf-muted mt-[16px] border-t border-line pt-[12px]">Preparing your export. We will email you when it is ready.</div>
          ) : null}
        </Card>

        <form
          noValidate
          className="vf-card w-full border-[#E8B9B3]! lg:w-[496px] lg:flex-none"
          aria-labelledby="delete-h"
          onSubmit={(e) => {
            e.preventDefault();
            const ok = OtpCode.safeParse(code);
            if (!ok.success) return setCodeError('Enter the 6-digit code');
            setCodeError(null);
            setConfirm(true);
          }}
        >
          <h2 id="delete-h" className="m-0 mb-[12px] text-[16px] font-bold">
            Delete my data
          </h2>
          <ul className="m-0 mb-[12px] list-none p-0 text-[14px] leading-[24px]">
            <li>• Your subscription ends and your account is deleted.</li>
            <li>• Songs you shared stay in the library without your name.</li>
            <li>• Payment records are kept for as long as the law requires.</li>
            <li>• This cannot be undone.</li>
          </ul>
          <div className="vf-muted mb-[8px] text-[13px]">Enter the code we sent to {account?.email ?? '…'}</div>
          <OtpInput value={code} onChange={(v) => { setCode(v); setCodeError(null); }} size="md" invalid={!!codeError} idPrefix="del" />
          {codeError ? (
            <div role="alert" className="mt-[6px] text-center text-[13px] text-danger">
              {codeError}
            </div>
          ) : null}
          <label className="my-[16px] flex items-center gap-[10px] text-[13px]">
            <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="h-[16px] w-[16px] accent-navy" />I understand this cannot be undone.
          </label>
          <Button type="submit" block disabled={!understood} className="h-[46px] border-danger! bg-danger! text-white!">
            Delete my data
          </Button>
        </form>
      </div>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => del.mutate()}
        busy={del.isPending}
        danger
        title="Delete your data?"
        description="Your subscription ends and your account is deleted. This cannot be undone."
        confirmLabel="Delete my data"
      >
        <MutationError error={del.error} action="Deleting your data" />
      </ConfirmDialog>
    </>
  );
}
