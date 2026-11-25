'use client';

import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { RecoveryLoginRequest } from '@versefloo/api-types';
import { Button, Field, Input, Skeleton } from '@versefloo/ui';
import { ActionError } from '@/components/common';
import { adminService } from '@/services';

function Qr({ value }: { value: string | undefined }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (value && ref.current) void QRCode.toCanvas(ref.current, value, { width: 148, margin: 1, color: { dark: '#1B2340', light: '#FFFFFF' } });
  }, [value]);
  return (
    <div className="mx-auto mb-[16px] flex h-[150px] w-[150px] items-center justify-center overflow-hidden rounded-[12px] border border-input text-[13px] text-muted">
      {value ? <canvas ref={ref} width={148} height={148} role="img" aria-label="Authenticator QR code" /> : 'QR code'}
    </div>
  );
}

/** Design 72: authenticator setup (with recovery codes) and recovery-code sign-in. */
export function Authenticator() {
  const router = useRouter();
  const setup = useQuery({ queryKey: ['totp-setup'], queryFn: adminService.startTotpSetup, staleTime: Infinity, retry: false });
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const confirm = useMutation({ mutationFn: () => adminService.confirmTotpSetup(code), onSuccess: () => router.replace('/overview') });
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<RecoveryLoginRequest>({ resolver: zodResolver(RecoveryLoginRequest), defaultValues: { email: '', recoveryCode: '' } });
  const recover = useMutation({ mutationFn: (v: RecoveryLoginRequest) => adminService.loginWithRecovery(v), onSuccess: () => router.replace('/overview') });

  return (
    <div className="flex w-full flex-col items-center gap-[20px] p-[16px] nav:flex-row nav:items-start nav:justify-center nav:gap-[40px]">
      <form
        noValidate
        className="vf-card w-full max-w-[500px] p-[24px] sm:p-[32px]"
        aria-labelledby="setup-h"
        onSubmit={(e) => {
          e.preventDefault();
          if (!/^\d{6}$/.test(code.replace(/\s/g, ''))) return setCodeError('Enter the 6-digit code from your authenticator');
          setCodeError(null);
          confirm.mutate();
        }}
      >
        <h1 id="setup-h" className="m-0 mb-[4px] text-[20px] font-bold">
          Set up your authenticator
        </h1>
        <p className="vf-muted mb-[16px] mt-0 text-[14px]">Scan the code with your authenticator app, then enter the 6-digit code.</p>
        <Qr value={setup.data?.otpauthUrl} />
        <Field label="6-digit code" error={codeError ?? undefined}>
          <Input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} invalid={!!codeError} />
        </Field>
        <h2 className="mb-[8px] mt-[16px] text-[14px] font-bold">Save your recovery codes</h2>
        <p className="vf-muted mb-[6px] mt-0 text-[13px]">Each code works once. You will not see them again.</p>
        {setup.data ? (
          <ul className="m-0 grid list-none grid-cols-2 gap-x-[20px] rounded-[12px] bg-page px-[14px] py-[8px]">
            {setup.data.recoveryCodes.map((c) => (
              <li key={c} className="py-[6px] font-mono text-[14px] font-semibold">
                {c}
              </li>
            ))}
          </ul>
        ) : (
          <Skeleton className="h-[76px]" />
        )}
        <Button type="submit" variant="dark" block loading={confirm.isPending} className="mt-[16px] h-[46px]">
          Confirm and continue
        </Button>
        <ActionError error={confirm.error ?? setup.error} action="Setting up the authenticator" />
      </form>

      <form id="recovery" noValidate onSubmit={handleSubmit((v) => recover.mutate(v))} className="vf-card w-full max-w-[400px] scroll-mt-[24px] p-[24px] sm:p-[32px]" aria-labelledby="rec-h">
        <h2 id="rec-h" className="m-0 mb-[4px] text-[20px] font-bold">
          Lost your authenticator?
        </h2>
        <p className="vf-muted mb-[16px] mt-0 text-[14px]">Sign in with one of your recovery codes.</p>
        <Field label="Email" error={errors.email?.message}>
          <Input type="email" autoComplete="username" invalid={!!errors.email} {...register('email')} />
        </Field>
        <Field label="Recovery code" error={errors.recoveryCode?.message} className="mt-[12px]">
          <Input type="text" autoComplete="off" invalid={!!errors.recoveryCode} {...register('recoveryCode')} />
        </Field>
        <Button type="submit" variant="dark" block loading={recover.isPending} className="mt-[18px] h-[46px]">
          Sign in with a recovery code
        </Button>
        <ActionError error={recover.error} action="Signing in with a recovery code" />
        <p className="vf-muted m-0 mt-[14px] text-[13px] leading-[20px]">No codes left? Ask a Super Admin to reset your authenticator.</p>
      </form>
    </div>
  );
}
