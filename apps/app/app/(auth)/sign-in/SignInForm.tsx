'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Email } from '@versefloo/api-types';
import { brand } from '@versefloo/config';
import { Button, Field, Input } from '@versefloo/ui';
import { MutationError } from '@/components/common/States';
import { setPendingEmail } from '@/lib/pending';
import { safeNext } from '@/lib/safe-next';
import { authService } from '@/services';
import { useState } from 'react';

const Schema = z.object({ email: Email });

/** Design 18 (desktop) / 24 (tablet). */
export function SignInForm() {
  const router = useRouter();
  const next = safeNext(useSearchParams()?.get('next'));
  const [error, setError] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof Schema>>({ resolver: zodResolver(Schema), defaultValues: { email: '' } });

  const onSubmit = handleSubmit(async ({ email }) => {
    setError(null);
    try {
      await authService.sendCode({ email, intent: 'signin' });
      setPendingEmail(email, next ? { next } : {});
      router.push('/confirm-email');
    } catch (e) {
      setError(e);
    }
  });

  return (
    <form noValidate onSubmit={onSubmit} className="vf-card w-full max-w-[480px] p-[24px] sm:p-[40px]" aria-labelledby="signin-title">
      <h1 id="signin-title" className="m-0 text-center text-[26px] font-bold">
        Welcome back
      </h1>
      <p className="vf-muted mb-[22px] mt-[8px] text-center text-[14px]">Enter the email you used for {brand.name}. We will send you a code.</p>
      <Field label="Email" error={errors.email?.message}>
        <Input type="email" autoComplete="email" inputMode="email" autoFocus invalid={!!errors.email} {...register('email')} />
      </Field>
      <div className="h-[18px]" />
      <Button type="submit" variant="dark" size="lg" block loading={isSubmitting}>
        {isSubmitting ? 'Sending…' : 'Send code'}
      </Button>
      <MutationError error={error} action="Sending a code" />
      <div className="mt-[16px] text-center text-[13px]">
        <span className="vf-muted">New here? </span>
        <Link href="/setup" className="text-[13px] font-semibold text-maroon no-underline hover:underline">
          Start your free trial
        </Link>
      </div>
      <p className="vf-muted m-0 mt-[16px] border-t border-line pt-[14px] text-[13px]">
        On a new device? After the code you can switch your subscription to this device.
      </p>
    </form>
  );
}
