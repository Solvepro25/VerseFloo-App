'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { errorMessage, isNotConnected } from '@versefloo/api-types/client';
import { ContactRequest } from '@versefloo/api-types/support';
import { Button, Field, IconCheck, Input, NotConnected, Textarea } from '@versefloo/ui';
import { supportService } from '@/services/support';

type Status = { kind: 'idle' } | { kind: 'sent' } | { kind: 'error'; message: string; notConnected: boolean };

export function ContactForm() {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ContactRequest>({ resolver: zodResolver(ContactRequest), defaultValues: { name: '', email: '', message: '' } });

  const onSubmit = handleSubmit(async (values) => {
    setStatus({ kind: 'idle' });
    try {
      await supportService.sendMessage(values);
      reset();
      setStatus({ kind: 'sent' });
    } catch (e) {
      setStatus({ kind: 'error', message: errorMessage(e), notConnected: isNotConnected(e) });
    }
  });

  return (
    <form noValidate onSubmit={onSubmit} aria-labelledby="contact-title" className="vf-card min-h-[440px] p-[28px] md:min-h-[400px] lg:w-[600px]">
      <h3 id="contact-title" className="m-0 mb-[14px] text-[18px] font-bold">
        Send us a message
      </h3>
      {status.kind === 'sent' ? (
        <div role="status" className="flex items-start gap-[10px] rounded-[12px] bg-green-bg p-[14px] text-[14px] text-green-fg">
          <IconCheck size={18} />
          <div>
            <div className="font-bold">Message sent</div>
            <div>Thanks. We will reply by email as soon as we can.</div>
            <button type="button" className="mt-[6px] border-0 bg-transparent p-0 text-[13px] font-semibold text-maroon" onClick={() => setStatus({ kind: 'idle' })}>
              Send another message
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-[12px] md:flex-row md:gap-[14px]">
            <Field label="Name" error={errors.name?.message} className="md:flex-1">
              <Input type="text" autoComplete="name" invalid={!!errors.name} {...register('name')} />
            </Field>
            <Field label="Email" error={errors.email?.message} className="md:flex-1">
              <Input type="email" autoComplete="email" invalid={!!errors.email} {...register('email')} />
            </Field>
          </div>
          <Field label="Message" error={errors.message?.message} className="mt-[12px]">
            <Textarea className="h-[110px]" invalid={!!errors.message} {...register('message')} />
          </Field>
          {status.kind === 'error' ? (
            status.notConnected ? (
              <NotConnected action="Sending a message" className="mt-[12px]" />
            ) : (
              <div role="alert" className="mt-[12px] text-[13px] text-danger">
                {status.message}
              </div>
            )
          ) : null}
          <Button type="submit" variant="dark" block loading={isSubmitting} className="mt-[16px] h-[48px] text-[15px]">
            {isSubmitting ? 'Sending…' : 'Send message'}
          </Button>
        </>
      )}
    </form>
  );
}
