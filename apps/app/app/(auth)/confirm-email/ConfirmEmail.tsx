'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { OtpCode } from '@versefloo/api-types';
import { brand } from '@versefloo/config';
import { Button, IconMail, useToast } from '@versefloo/ui';
import { OtpInput } from '@/components/common/OtpInput';
import { MutationError } from '@/components/common/States';
import { clearPending, getPending } from '@/lib/pending';
import { safeNext } from '@/lib/safe-next';
import { accountService, authService, isDemo } from '@/services';

/** Design 28 (desktop) / 3 (tablet): "Step 2 of 2 · Confirm your email". */
export function ConfirmEmail() {
  const router = useRouter();
  const toast = useToast();
  const [email, setEmail] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [invalid, setInvalid] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(42);

  useEffect(() => {
    const p = getPending();
    if (p) setEmail(p.email);
    // demo mode: show the screen with the demo account instead of bouncing to sign-in
    else if (isDemo) void accountService.getAccount().then((a) => setEmail(a.email));
    else router.replace('/sign-in');
  }, [router]);

  useEffect(() => {
    if (seconds <= 0) return;
    const t = window.setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [seconds]);

  const verify = async () => {
    setError(null);
    const parsed = OtpCode.safeParse(code);
    if (!parsed.success) {
      setInvalid(parsed.error.issues[0]?.message ?? 'Enter the 6-digit code');
      return;
    }
    setInvalid(null);
    if (!email) return;
    setBusy(true);
    try {
      const res = await authService.verifyCode({ email, code, intent: getPending()?.intent === 'trial' ? 'trial' : 'signin' });
      const next = safeNext(getPending()?.next);
      clearPending();
      router.replace(next || `/${res.next}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (!email) return;
    try {
      const r = await authService.sendCode({ email, intent: getPending()?.intent === 'trial' ? 'trial' : 'signin' });
      setSeconds(r.resendInSeconds);
      toast.success(isDemo ? 'Demo mode: no email was sent.' : `We sent a new code to ${email}.`);
    } catch (e) {
      setError(e);
    }
  };

  const mm = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void verify();
      }}
      className="vf-card w-full max-w-[480px] p-[24px] text-center sm:p-[40px] md:max-w-[560px] lg:max-w-[480px]"
      aria-labelledby="confirm-title"
    >
      <div aria-hidden="true" className="mx-auto mb-[18px] flex h-[56px] w-[56px] items-center justify-center rounded-full bg-rose-bg text-maroon">
        <IconMail size={26} />
      </div>
      <h1 id="confirm-title" className="m-0 text-[28px] font-bold">
        Check your email
      </h1>
      <p className="vf-muted mb-[26px] mt-[8px] text-[14px]">
        We sent a 6-digit code to
        <br />
        <span className="font-semibold text-navy">{email ?? '…'}</span>
      </p>
      <OtpInput value={code} onChange={(v) => { setCode(v); setInvalid(null); }} invalid={!!invalid} autoFocus />
      {invalid ? (
        <div role="alert" className="mt-[8px] text-[13px] text-danger">
          {invalid}
        </div>
      ) : null}
      <Button type="submit" variant="dark" size="lg" block loading={busy} className="mt-[26px]">
        Verify and continue
      </Button>
      <MutationError error={error} action="Verifying your code" />
      <div className="vf-muted mt-[16px] text-[13px]">
        {seconds > 0 ? (
          <span aria-live="polite">Resend code in {mm}</span>
        ) : (
          <button type="button" onClick={resend} className="border-0 bg-transparent p-0 text-[13px] font-semibold text-maroon">
            Resend code
          </button>
        )}
      </div>
      <Link href="/sign-in" onClick={() => clearPending()} className="mt-[8px] inline-block text-[13px] font-semibold text-maroon no-underline hover:underline">
        Use a different email
      </Link>
      <p className="vf-muted m-0 mt-[18px] border-t border-line pt-[14px]">
        This is a one-time step on this device. After it, {brand.name} opens straight to the live console.
      </p>
    </form>
  );
}
