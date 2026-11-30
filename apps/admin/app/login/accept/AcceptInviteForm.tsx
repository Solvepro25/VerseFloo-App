'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { z } from 'zod';
import { Button, Field, Input } from '@versefloo/ui';
import { ActionError } from '@/components/common';
import { adminService } from '@/services';

const Schema = z
  .object({
    name: z.string().trim().min(2, 'Enter your name').max(80),
    password: z.string().min(12, 'Use at least 12 characters').max(128),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'The passwords do not match' });
type Values = z.infer<typeof Schema>;

export function AcceptInviteForm() {
  const router = useRouter();
  const token = useSearchParams()?.get('token') ?? '';
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(Schema), defaultValues: { name: '', password: '', confirm: '' } });
  const accept = useMutation({
    mutationFn: (v: Values) => adminService.acceptInvite({ token, name: v.name, password: v.password }),
    onSuccess: () => router.replace('/login/authenticator'),
  });

  if (!token)
    return (
      <div className="vf-card w-full max-w-[400px] p-[24px] sm:p-[36px]">
        <h1 className="m-0 text-[22px] font-bold">Invitation link missing</h1>
        <p className="vf-muted mt-[8px]">Open the link from your invitation email, or ask a Super Admin to send a new one.</p>
      </div>
    );

  return (
    <form noValidate onSubmit={handleSubmit((v) => accept.mutate(v))} className="vf-card w-full max-w-[400px] p-[24px] sm:p-[36px]" aria-labelledby="accept-h">
      <h1 id="accept-h" className="m-0 text-[24px] font-bold">
        Accept invitation
      </h1>
      <p className="vf-muted mb-[18px] mt-[6px]">Next you will scan a QR code with your authenticator app.</p>
      <Field label="Your name" error={errors.name?.message}>
        <Input autoComplete="name" invalid={!!errors.name} {...register('name')} />
      </Field>
      <Field label="Password" error={errors.password?.message} hint="At least 12 characters" className="mt-[12px]">
        <Input type="password" autoComplete="new-password" invalid={!!errors.password} {...register('password')} />
      </Field>
      <Field label="Confirm password" error={errors.confirm?.message} className="mt-[12px]">
        <Input type="password" autoComplete="new-password" invalid={!!errors.confirm} {...register('confirm')} />
      </Field>
      <Button type="submit" variant="dark" block loading={accept.isPending} className="mt-[18px] h-[46px]">
        Continue
      </Button>
      <ActionError error={accept.error} action="Accepting the invitation" />
    </form>
  );
}
