'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { brand, siteLinks } from '@versefloo/config';
import { Button, ButtonLink, EmptyState, IconAlert, IconArrowRight, IconClock, IconLaptop, IconLock, IconShield, PageSkeleton, Pill, Skeleton, cx, textLinkClass, useToast } from '@versefloo/ui';
import { OtpInput } from '@/components/common/OtpInput';
import { MutationError, useShowAllStates } from '@/components/common/States';
import { StateCard } from '@/components/shell/StandaloneShell';
import { qk, useAccount, useDevice, useSubscription, useTerms } from '@/lib/queries';
import { accountService, authService, isDemo } from '@/services';

function Cards({ all, children }: { all: boolean; children: ReactNode }) {
  return <div className={cx('flex w-full flex-col gap-[20px]', all ? 'lg:flex-row lg:items-start' : 'max-w-[560px]')}>{children}</div>;
}

/** Design 19 (desktop) / 33 (tablet): grace period · expired · paused. */
export function AccountStates() {
  const all = useShowAllStates();
  const { data: sub, isLoading } = useSubscription();
  const { data: account } = useAccount();
  if (isLoading && !all) return <PageSkeleton cards={1} />;
  const grace = (
    <StateCard key="grace" tone="amber" icon={<IconAlert size={26} />} title="Your payment did not go through" titleAs="h1" pill={<Pill tone="amber">Grace period</Pill>} className="lg:flex-1">
      <p className="vf-muted mb-[18px] mt-[8px] text-[14px]">Your access continues until {sub?.graceUntil ?? 'Nov 14'}. Update your payment to stay active.</p>
      <ButtonLink href="/plan" variant="dark" size="lg" block>
        Update payment
      </ButtonLink>
    </StateCard>
  );
  const expired = (
    <StateCard key="expired" tone="red" icon={<IconLock size={26} />} title="Your subscription has ended" titleAs="h1" pill={<Pill tone="red">Expired</Pill>} className="lg:flex-1">
      <p className="vf-muted mb-[18px] mt-[8px] text-[14px]">Your songs and settings are saved. Renew to go live again.</p>
      <ButtonLink href="/plan" variant="dark" size="lg" block>
        Renew now
      </ButtonLink>
    </StateCard>
  );
  const paused = (
    <StateCard key="paused" tone="blue" icon={<IconShield size={26} />} title="Your account is paused" titleAs="h1" pill={<Pill tone="neutral">Paused</Pill>} className="lg:flex-1">
      <p className="vf-muted mb-[18px] mt-[8px] text-[14px]">Please contact support so we can help. Reference {account?.reference ?? '…'}.</p>
      <ButtonLink href={`mailto:${brand.supportEmail}?subject=${encodeURIComponent(`Paused account ${account?.reference ?? ''}`)}`} size="lg" block>
        Contact support
      </ButtonLink>
    </StateCard>
  );
  if (all)
    return (
      <Cards all>
        {grace}
        {expired}
        {paused}
      </Cards>
    );
  const card = sub?.status === 'grace' ? grace : sub?.status === 'expired' ? expired : sub?.status === 'paused' ? paused : null;
  return (
    <Cards all={false}>
      {card ?? (
        <div className="vf-card">
          <EmptyState title="Your account is in good standing" action={<ButtonLink href="/console" size="sm">Open the live console</ButtonLink>} />
        </div>
      )}
    </Cards>
  );
}

/** Design 20 (desktop) / 25 (tablet). */
export function SwitchDevice() {
  const router = useRouter();
  const toast = useToast();
  const { data: device, isLoading } = useDevice();
  const { data: account } = useAccount();
  const [code, setCode] = useState('');
  const [seconds, setSeconds] = useState(42);
  const [invalid, setInvalid] = useState(false);
  const sw = useMutation({ mutationFn: () => accountService.switchDevice(code), onSuccess: () => router.replace('/console') });

  useEffect(() => {
    if (device && !device.canSwitchNow) router.replace('/switch-device/unavailable');
  }, [device, router]);
  useEffect(() => {
    if (seconds <= 0) return;
    const t = window.setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [seconds]);

  return (
    <form
      noValidate
      className="vf-card w-full max-w-[600px] p-[24px] text-center sm:p-[36px]"
      aria-labelledby="sw-title"
      onSubmit={(e) => {
        e.preventDefault();
        if (!/^\d{6}$/.test(code)) return setInvalid(true);
        sw.mutate();
      }}
    >
      <div aria-hidden="true" className="mx-auto mb-[16px] flex h-[56px] w-[56px] items-center justify-center rounded-full bg-blue-bg text-blue-fg">
        <IconLaptop size={26} />
      </div>
      <h1 id="sw-title" className="m-0 text-center text-[26px] font-bold">
        Use {brand.name} on this device?
      </h1>
      <p className="vf-muted mb-[22px] mt-[8px] text-center text-[14px]">Your subscription works on one device at a time.</p>
      {isLoading || !device ? (
        <Skeleton className="h-[86px] rounded-[14px]" />
      ) : (
        <div className="flex flex-col items-stretch gap-[12px] text-left sm:flex-row sm:items-center">
          <div className="flex-1 rounded-[14px] border border-input p-[14px]">
            <div className="vf-muted">Signed in now</div>
            <div className="mt-[2px] text-[15px] font-bold">{device.current.label}</div>
            <div className="vf-muted text-[13px]">Last active {device.current.lastActive}</div>
          </div>
          <span className="flex justify-center text-muted max-sm:rotate-90" aria-hidden="true">
            <IconArrowRight size={20} />
          </span>
          <div className="flex-1 rounded-[14px] border-2 border-navy p-[14px]">
            <div className="vf-muted">This device</div>
            <div className="mt-[2px] text-[15px] font-bold">{device.thisDevice?.label ?? 'This browser'}</div>
            <div className="vf-muted text-[13px]">New device</div>
          </div>
        </div>
      )}
      <p className="vf-muted my-[16px] text-left text-[13px] leading-[22px]">
        Your other device will be signed out right away.
        <br />
        You have {device?.switchesLeft ?? '…'} of {device?.switchesPerYear ?? '…'} switches left this year.
      </p>
      <div className="vf-muted mb-[10px] text-[13px]">Enter the code we sent to {account?.email ?? '…'}</div>
      <OtpInput value={code} onChange={(v) => { setCode(v); setInvalid(false); }} size="md" invalid={invalid} idPrefix="sw" />
      {invalid ? (
        <div role="alert" className="mt-[6px] text-[13px] text-danger">
          Enter the 6-digit code
        </div>
      ) : null}
      <div className="vf-muted mb-[18px] mt-[12px] text-[13px]">
        {seconds > 0 ? (
          `Resend code in 0:${String(seconds).padStart(2, '0')}`
        ) : (
          <button
            type="button"
            className="border-0 bg-transparent p-0 text-[13px] font-semibold text-maroon"
            onClick={async () => {
              if (!account) return;
              await authService.sendCode({ email: account.email, intent: 'switch-device' }).catch(() => {});
              setSeconds(42);
              toast.success(isDemo ? 'Demo mode: no email was sent.' : 'We sent a new code.');
            }}
          >
            Resend code
          </button>
        )}
      </div>
      <Button type="submit" variant="dark" size="lg" block loading={sw.isPending}>
        Switch to this device
      </Button>
      <MutationError error={sw.error} action="Switching device" />
      <div className="h-[8px]" />
      <ButtonLink href="/console" size="lg" block>
        Not now
      </ButtonLink>
    </form>
  );
}

/** Design 22 (desktop) / 26 (tablet): switched recently · emergency switch · emergency requested. */
export function SwitchUnavailable() {
  const all = useShowAllStates();
  const { data: device } = useDevice();
  const qc = useQueryClient();
  const request = useMutation({ mutationFn: accountService.requestEmergencySwitch, onSuccess: (d) => qc.setQueryData(qk.device, d) });
  const cancel = useMutation({ mutationFn: accountService.cancelEmergencySwitch, onSuccess: (d) => qc.setQueryData(qk.device, d) });
  const next = device?.nextSwitchAt ?? 'Dec 3';
  const ready = device?.emergency ? `${Math.floor(device.emergency.readyInMinutes / 60)} h ${device.emergency.readyInMinutes % 60} m` : '21 h 14 m';

  const recent = (
    <StateCard key="recent" tone="amber" icon={<IconClock size={26} />} title="You switched recently" titleAs="h1" className="lg:flex-1">
      <p className="vf-muted mb-[14px] mt-[8px] text-[14px]">You can switch again on {next}.</p>
      <Pill tone="amber">Next switch: {next}</Pill>
      <div className="my-[16px]">
        <a href="#emergency" className={textLinkClass}>
          Lost or broken device?
        </a>
      </div>
      <ButtonLink href="/sign-in" size="lg" block>
        Back to sign in
      </ButtonLink>
    </StateCard>
  );
  const emergency = (
    <div key="emergency" id="emergency" className="scroll-mt-[24px] lg:flex-1">
      <StateCard tone="rose" icon={<IconAlert size={26} />} title="Emergency switch">
        <p className="vf-muted mb-[14px] mt-[8px] text-[14px] leading-[22px]">
          For a lost, stolen or broken device. We wait 24 hours and email the address on your old device before this device takes over.
        </p>
        <Button variant="dark" size="lg" block loading={request.isPending} onClick={() => request.mutate()}>
          Request emergency switch
        </Button>
        <MutationError error={request.error} action="Requesting an emergency switch" />
      </StateCard>
    </div>
  );
  const requested = (
    <StateCard key="requested" tone="blue" icon={<IconClock size={26} />} title="Emergency switch requested" className="lg:flex-1">
      <p className="vf-muted mb-[14px] mt-[8px] text-[14px] leading-[22px]">Ready in {ready}. We emailed a link to confirm it is you.</p>
      <Button size="lg" block loading={cancel.isPending} onClick={() => cancel.mutate()}>
        Cancel request
      </Button>
      <MutationError error={cancel.error} action="Cancelling the request" />
    </StateCard>
  );
  return (
    <div className={cx('flex w-full flex-col gap-[20px]', all ? 'lg:flex-row lg:items-start' : 'lg:flex-row lg:items-start')}>
      {all ? [recent, emergency, requested] : device?.emergency ? [recent, requested] : [recent, emergency]}
    </div>
  );
}

/** Design 23 (desktop) / 35 (tablet): blocking modal over the app until the new terms are accepted. */
export function TermsUpdate() {
  const router = useRouter();
  const { data: terms } = useTerms();
  // consent is never pre-ticked (the mockup shows it checked; see docs/ASSUMPTIONS.md)
  const [accepted, setAccepted] = useState(false);
  const accept = useMutation({ mutationFn: () => accountService.acceptTerms(terms?.version ?? ''), onSuccess: () => router.replace('/console') });
  return (
    <>
      {/* the app behind the modal (design shows placeholder cards) */}
      <div aria-hidden="true" className="vf-card h-[200px]" />
      <div aria-hidden="true" className="vf-card h-[260px]" />
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-[rgba(27,35,64,.58)] p-[16px]">
        <section role="dialog" aria-modal="true" aria-labelledby="terms-h" className="vf-card box-border w-full max-w-[520px] p-[24px] sm:p-[32px]">
          <h1 id="terms-h" className="m-0 text-left text-[26px] font-bold">
            We have updated our Terms of Service
          </h1>
          <p className="vf-muted mb-[22px] mt-[8px] text-left text-[14px]">Effective {terms?.effectiveAt ?? '…'}</p>
          <div className="mb-[12px] text-[14px] leading-[24px]">
            What is new:
            <ul className="m-0 list-none p-0">
              {(terms?.changes ?? []).map((c) => (
                <li key={c}>• {c}</li>
              ))}
            </ul>
          </div>
          <div className="mb-[16px]">
            <a href={siteLinks.terms} target="_blank" rel="noopener" className={textLinkClass}>
              Read the full terms
            </a>
          </div>
          <label className="mb-[16px] flex items-center gap-[10px] text-[13px]">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="h-[16px] w-[16px] accent-navy" />I have read and accept the updated terms.
          </label>
          <Button variant="dark" size="lg" block disabled={!accepted || !terms} loading={accept.isPending} onClick={() => accept.mutate()}>
            Accept and continue
          </Button>
          <MutationError error={accept.error} action="Accepting the terms" />
          <div className="vf-muted mt-[10px] text-center text-[12px]">You need to accept to keep using {brand.name}.</div>
        </section>
      </div>
    </>
  );
}
