'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { SetupRequest } from '@versefloo/api-types';
import { brand, siteLinks } from '@versefloo/config';
import { Button, Field, Input, Select } from '@versefloo/ui';
import { MutationError } from '@/components/common/States';
import { useVersions } from '@/lib/queries';
import { countries, LANGUAGES } from '@/lib/options';
import { setPendingEmail } from '@/lib/pending';
import { accountService, authService } from '@/services';

type Values = Omit<SetupRequest, 'acceptTerms'> & { acceptTerms: boolean };

const steps = [
  { title: 'Confirm your email', long: 'Enter a 6-digit code, once, on this device.', short: 'A 6-digit code, once.' },
  { title: 'Start your free trial', long: '7 days, 1 hour of talk time and 1 Bible version. No card.', short: '7 days, no card.' },
  { title: 'Go live', long: `${brand.name} opens straight to the console every time, with no password.`, short: 'No password needed.' },
];

/** Design 12 (desktop, first launch) / 2 (tablet). */
export function SetupForm() {
  const router = useRouter();
  const plan = useSearchParams()?.get('plan') ?? undefined;
  const { data: versions } = useVersions();
  const [error, setError] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(SetupRequest) as never,
    defaultValues: { name: '', email: '', city: '', country: 'Nigeria', language: 'English', defaultVersion: 'KJV', licenceNumber: '', acceptTerms: false },
  });

  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    try {
      await accountService.setup({ ...v, acceptTerms: true });
      await authService.sendCode({ email: v.email, intent: 'trial', ...(plan === 'starter' || plan === 'growth' || plan === 'ministry' ? { plan } : {}) });
      setPendingEmail(v.email, { intent: 'trial', ...(plan ? { plan } : {}) });
      router.push('/confirm-email');
    } catch (e) {
      setError(e);
    }
  });

  return (
    <div className="flex w-full flex-col items-center gap-[28px] lg:flex-row lg:items-center lg:justify-center lg:gap-[56px]">
      <form noValidate onSubmit={onSubmit} className="vf-card w-full p-[24px] sm:p-[36px] lg:w-[600px]" aria-labelledby="setup-title">
        <h1 id="setup-title" className="m-0 text-[28px] font-bold">
          Set up {brand.name}
        </h1>
        <p className="vf-muted mb-[24px] mt-[6px] text-[14px]">Tell us who is using it. It takes a minute, and there is no password.</p>
        <Field label="Name of church or individual" error={errors.name?.message}>
          <Input type="text" autoComplete="organization" invalid={!!errors.name} {...register('name')} />
        </Field>
        <Field label="Email" error={errors.email?.message} className="mt-[14px]">
          <Input type="email" autoComplete="email" invalid={!!errors.email} {...register('email')} />
        </Field>
        <div className="mt-[14px] flex flex-col gap-[14px] sm:flex-row">
          <Field label="City" error={errors.city?.message} className="flex-1">
            <Input type="text" autoComplete="address-level2" invalid={!!errors.city} {...register('city')} />
          </Field>
          <Field label="Country" error={errors.country?.message} className="flex-1">
            <Select autoComplete="country-name" {...register('country')}>
              {countries().map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="mt-[14px] flex flex-col gap-[14px] sm:flex-row">
          <Field label="Presentation language" className="flex-1">
            <Select {...register('language')}>
              {LANGUAGES.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </Select>
          </Field>
          <Field label="Default Bible version" className="flex-1">
            <Select {...register('defaultVersion')}>
              {(versions?.filter((v) => v.state !== 'locked') ?? [{ code: 'KJV', name: 'King James Version' }]).map((v) => (
                <option key={v.code} value={v.code}>
                  {v.code}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Church music licence number (optional)" className="mt-[14px]">
          <Input type="text" {...register('licenceNumber')} />
        </Field>
        <label className="mt-[18px] flex items-center gap-[10px] text-[13px]">
          <input type="checkbox" className="h-[16px] w-[16px] flex-none accent-navy" aria-invalid={!!errors.acceptTerms || undefined} {...register('acceptTerms')} />
          <span>
            I agree to the{' '}
            <a href={siteLinks.terms} target="_blank" rel="noopener" className="text-navy underline">
              Terms of Service
            </a>{' '}
            and{' '}
            <a href={siteLinks.privacy} target="_blank" rel="noopener" className="text-navy underline">
              Privacy Policy
            </a>
            .
          </span>
        </label>
        {errors.acceptTerms ? (
          <div role="alert" className="vf-field-error">
            {errors.acceptTerms.message}
          </div>
        ) : null}
        <Button type="submit" variant="dark" size="lg" block loading={isSubmitting} className="mt-[18px]">
          Continue
        </Button>
        <MutationError error={error} action="Setting up your account" />
        <div className="vf-muted mt-[12px] text-center">We will email you a 6-digit code to confirm it is you.</div>
      </form>

      <section aria-labelledby="next-title" className="flex w-full flex-col gap-[22px] lg:w-[340px]">
        <h2 id="next-title" className="m-0 text-[16px] font-bold">
          What happens next
        </h2>
        <ol className="m-0 flex list-none flex-col gap-[20px] p-0 sm:flex-row lg:flex-col lg:gap-[22px]">
          {steps.map((s, i) => (
            <li key={s.title} className="flex flex-1 gap-[14px]">
              <div className="flex h-[30px] w-[30px] flex-none items-center justify-center rounded-full bg-navy text-[13px] font-bold text-white">{i + 1}</div>
              <div>
                <div className="text-[15px] font-bold">{s.title}</div>
                <div className="vf-muted mt-[2px] text-[13px]">
                  <span className="hidden lg:inline">{s.long}</span>
                  <span className="lg:hidden">{s.short}</span>
                </div>
              </div>
            </li>
          ))}
        </ol>
        <div className="hidden lg:block">
          <div className="box-border flex h-[190px] w-[340px] flex-col justify-between rounded-[12px] bg-maroon p-[26px] text-white">
            <div className="font-serif text-[16px] leading-[1.45]">
              For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.
            </div>
            <div className="text-[14px] font-semibold">John 3:16 · KJV</div>
          </div>
          <div className="vf-muted mt-[22px]">Your audience screen, in your own Bible version.</div>
        </div>
      </section>
    </div>
  );
}
