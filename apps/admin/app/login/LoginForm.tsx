'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { AdminLoginRequest } from '@versefloo/api-types';
import { Button, Field, Input, textLinkClass } from '@versefloo/ui';
import { ActionError } from '@/components/common';
import { adminService } from '@/services';

/** Design 43: email + password + authenticator code (two-step verification is required). */
export function LoginForm() {
  const router = useRouter();
  const next = useSearchParams()?.get('next');
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<AdminLoginRequest>({ resolver: zodResolver(AdminLoginRequest) as never, defaultValues: { email: '', password: '', code: '' } });
  const login = useMutation({
    mutationFn: (v: AdminLoginRequest) => adminService.login(v),
    onSuccess: (s) => router.replace(s.needsTotpSetup ? '/login/authenticator' : next && next.startsWith('/') ? next : '/overview'),
  });

  return (
    <form noValidate onSubmit={handleSubmit((v) => login.mutate(v))} className="vf-card w-full max-w-[400px] p-[24px] sm:p-[36px]" aria-labelledby="admin-signin">
      <h1 id="admin-signin" className="m-0 text-[24px] font-bold">
        Sign in
      </h1>
      <p className="vf-muted mb-[22px] mt-[6px] text-[14px]">Admin access only. Two-step verification is required.</p>
      <Field label="Email" error={errors.email?.message}>
        <Input type="email" autoComplete="username" invalid={!!errors.email} {...register('email')} />
      </Field>
      <Field label="Password" error={errors.password?.message} className="mt-[14px]">
        <Input type="password" autoComplete="current-password" invalid={!!errors.password} {...register('password')} />
      </Field>
      <Field label="Authenticator code" error={errors.code?.message} hint="First sign-in after an invitation? Leave this empty; you will set up the app next." className="mt-[14px]">
        <Input type="text" inputMode="numeric" autoComplete="one-time-code" invalid={!!errors.code} {...register('code')} />
      </Field>
      <Button type="submit" variant="dark" size="lg" block loading={login.isPending} className="mt-[22px]">
        Sign in
      </Button>
      <ActionError error={login.error} action="Signing in" />
      <div className="mt-[14px] text-center">
        <Link href="/login/authenticator#recovery" className={textLinkClass}>
          Lost your authenticator?
        </Link>
      </div>
    </form>
  );
}
