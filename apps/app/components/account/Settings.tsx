'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SettingsUpdate, type AudienceTheme } from '@versefloo/api-types';
import { Button, ButtonLink, Card, Field, Input, PageHeader, PageSkeleton, Pill, Select, cx, textLinkClass, useToast } from '@versefloo/ui';
import { Waveform } from '@/components/common/Waveform';
import { MutationError, QueryState } from '@/components/common/States';
import { countries, LANGUAGES } from '@/lib/options';
import { qk, useAccount, useDevice, useVersions } from '@/lib/queries';
import { useAudioInputs, useMicrophone } from '@/lib/use-microphone';
import { accountService } from '@/services';

const THEMES: Array<{ value: AudienceTheme; label: string; a: string; b: string }> = [
  { value: 'classic', label: 'Classic', a: '#7A1F2B', b: '#14284B' },
  { value: 'light', label: 'Light', a: '#9B3A47', b: '#2B4A7A' },
  { value: 'high-contrast', label: 'High contrast', a: '#5A0F1A', b: '#0A1730' },
];

/** Design 27 (desktop) / 16 (tablet). */
export function Settings() {
  const { data: account, isLoading, error, refetch } = useAccount();
  const { data: versions } = useVersions();
  const { data: device } = useDevice();
  const inputs = useAudioInputs();
  const mic = useMicrophone(11);
  const toast = useToast();
  const qc = useQueryClient();
  const [testing, setTesting] = useState(false);

  const form = useForm<SettingsUpdate>({ resolver: zodResolver(SettingsUpdate) });
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isDirty },
  } = form;
  useEffect(() => {
    if (account) reset({ ...account, licenceNumber: account.licenceNumber ?? '' });
  }, [account, reset]);

  const save = useMutation({
    mutationFn: (v: SettingsUpdate) => accountService.updateSettings(v),
    onSuccess: (a) => {
      qc.setQueryData(qk.account, a);
      reset({ ...a, licenceNumber: a.licenceNumber ?? '' });
      toast.success('Settings saved.');
    },
  });
  const theme = watch('theme');

  const testMic = async () => {
    if (testing) {
      mic.stop();
      setTesting(false);
      return;
    }
    const ok = await mic.start(watch('microphoneId'));
    if (ok) {
      setTesting(true);
      window.setTimeout(() => {
        mic.stop();
        setTesting(false);
      }, 8000);
    } else toast.error('The microphone is blocked. Allow it in the browser and try again.');
  };

  return (
    <form noValidate onSubmit={handleSubmit((v) => save.mutate(v))} className="contents">
      <PageHeader
        title="Settings"
        subtitle="Account, presentation and this device"
        actions={
          <Button type="submit" variant="dark" loading={save.isPending} disabled={!account}>
            Save changes
          </Button>
        }
      />
      <MutationError error={save.error} action="Saving settings" />
      {isDirty ? <span className="sr-only" role="status">You have unsaved changes</span> : null}
      <QueryState isLoading={isLoading} error={error} onRetry={() => void refetch()} action="Loading settings" skeleton={<PageSkeleton cards={4} />}>
        <div className="flex flex-col gap-[20px] lg:flex-row">
          <div className="flex flex-col gap-[20px] lg:flex-1">
            <Card aria-labelledby="acc-h" className="lg:min-h-[236px]">
              <h2 id="acc-h" className="vf-title m-0 mb-[12px]">
                Account
              </h2>
              <div className="grid grid-cols-1 gap-x-[14px] gap-y-[12px] md:grid-cols-2 lg:grid-cols-12">
                <Field label="Name of church or individual" error={errors.name?.message} className="lg:col-span-12">
                  <Input type="text" invalid={!!errors.name} {...register('name')} />
                </Field>
                <Field label="Email" error={errors.email?.message} className="lg:col-span-7">
                  <Input type="email" invalid={!!errors.email} {...register('email')} />
                </Field>
                <Field label="City" error={errors.city?.message} className="lg:col-span-5">
                  <Input type="text" invalid={!!errors.city} {...register('city')} />
                </Field>
                <Field label="Country" className="lg:col-span-6">
                  <Select {...register('country')}>
                    {countries().map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Church music licence number (optional)" className="md:col-span-2 lg:col-span-6">
                  <Input type="text" {...register('licenceNumber')} />
                </Field>
              </div>
            </Card>
            <Card aria-labelledby="pres-h" className="lg:min-h-[296px]">
              <h2 id="pres-h" className="vf-title m-0 mb-[12px]">
                Presentation
              </h2>
              <div className="flex flex-col gap-[12px] sm:flex-row sm:gap-[14px]">
                <Field label="Presentation language" className="flex-1">
                  <Select {...register('language')}>
                    {LANGUAGES.map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Default Bible version" className="flex-1">
                  <Select {...register('defaultVersion')}>
                    {(versions?.filter((v) => v.state !== 'locked') ?? []).map((v) => (
                      <option key={v.code} value={v.code}>
                        {v.code}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <fieldset className="m-0 border-0 p-0">
                <legend className="vf-muted mb-[8px] mt-[16px] p-0">Audience screen colours</legend>
                <div className="flex gap-[12px]" role="radiogroup">
                  {THEMES.map((t) => {
                    const on = theme === t.value;
                    return (
                      <label
                        key={t.value}
                        className={cx('box-border flex-1 cursor-pointer rounded-[12px] bg-white', on ? 'border-2 border-maroon p-[9px]' : 'border border-input p-[10px]')}
                      >
                        <input type="radio" className="sr-only" value={t.value} checked={on} onChange={() => setValue('theme', t.value, { shouldDirty: true })} />
                        <div className="flex gap-[6px]" aria-hidden="true">
                          <span className="flex h-[34px] flex-1 items-center justify-center rounded-[6px] font-serif text-[13px] font-bold text-white" style={{ background: t.a }}>
                            Aa
                          </span>
                          <span className="flex h-[34px] flex-1 items-center justify-center rounded-[6px] font-serif text-[13px] font-bold text-white" style={{ background: t.b }}>
                            Aa
                          </span>
                        </div>
                        <div className="mt-[8px] text-[13px] font-semibold">{t.label}</div>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            </Card>
          </div>

          <div className="flex flex-col gap-[20px] lg:flex-1">
            <div className="flex flex-col gap-[20px] md:flex-row lg:flex-col">
              <Card aria-labelledby="mic-h" className="md:flex-1 lg:min-h-[196px] lg:flex-none">
                <h2 id="mic-h" className="vf-title m-0 mb-[12px]">
                  Microphone
                </h2>
                <Field label="Input device">
                  <Select {...register('microphoneId')}>
                    {(inputs.length ? inputs : [{ id: 'default', label: 'Built-in microphone' }]).map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="mt-[12px] flex items-center gap-[14px]">
                  <Button className="h-[36px] px-[12px] lg:px-[16px]" aria-pressed={testing} onClick={() => void testMic()}>
                    {testing ? 'Stop test' : 'Test microphone'}
                  </Button>
                  <Waveform bars={11} live={testing} levels={mic.levels} className="max-lg:[&>span:nth-child(n+9)]:hidden" />
                </div>
              </Card>
              <Card aria-labelledby="dev-h" className="md:flex-1 lg:min-h-[196px] lg:flex-none">
                <div className="flex items-center justify-between">
                  <h2 id="dev-h" className="vf-title m-0">
                    This device
                  </h2>
                  {device?.current.registered ? <Pill tone="green">Registered</Pill> : null}
                </div>
                <div className="mt-[10px] text-[15px] font-bold">{device?.current.label ?? '…'}</div>
                <div className="vf-muted mb-[14px] mt-[2px]">{device?.nextSwitchAt ? `Next self-service switch available ${device.nextSwitchAt}.` : 'You can switch device now.'}</div>
                <div className="flex flex-wrap items-center gap-[12px] lg:gap-[14px]">
                  <ButtonLink href="/switch-device" className="px-[12px] lg:px-[16px]">
                    Switch device
                  </ButtonLink>
                  <Link href="/switch-device/unavailable#emergency" className={cx(textLinkClass, 'text-[12px] lg:text-[13px]')}>
                    <span className="lg:hidden">Lost or broken?</span>
                    <span className="hidden lg:inline">Lost or broken device?</span>
                  </Link>
                  <Link href="/integrations/obs" className={cx(textLinkClass, 'text-[12px] lg:text-[13px]')}>
                    OBS Studio
                  </Link>
                </div>
              </Card>
            </div>
            <Card aria-labelledby="priv-h" className="flex flex-col gap-[12px] md:flex-row md:items-center md:gap-[16px] lg:min-h-[132px] lg:flex-col lg:items-start lg:gap-0">
              <div className="flex-1">
                <h2 id="priv-h" className="vf-title m-0">
                  Privacy
                </h2>
                <div className="vf-muted mt-[4px] text-[13px] lg:mb-[12px] lg:mt-[6px]">Audio is processed live and is not stored.</div>
              </div>
              <ButtonLink href="/settings/data" variant="danger">
                Delete my data
              </ButtonLink>
            </Card>
          </div>
        </div>
      </QueryState>
    </form>
  );
}
