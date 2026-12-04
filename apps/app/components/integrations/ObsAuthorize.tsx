'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ApiRequestError, formatObsCode, obsOsName, type ObsAuthorization } from '@versefloo/api-types';
import { Button, ButtonLink, Field, IconAlert, IconCheck, IconClose, IconMonitor, Input, Skeleton } from '@versefloo/ui';
import { MutationError, QueryState } from '@/components/common/States';
import { StateCard } from '@/components/shell/StandaloneShell';
import { useAccount } from '@/lib/queries';
import { obsService } from '@/services';

const cardClass = 'w-full max-w-[520px]';

function Result({ status }: { status: 'approved' | 'denied' | 'expired' }) {
  const view = {
    approved: { tone: 'green' as const, icon: <IconCheck size={26} />, title: 'OBS Studio is connected', body: 'Go back to OBS Studio. The VerseFloo dock will sign in by itself in a few seconds. You can close this page.' },
    denied: { tone: 'red' as const, icon: <IconClose size={26} />, title: 'Request denied', body: 'Nothing was connected. If you did not start this in OBS Studio, you do not need to do anything else.' },
    expired: { tone: 'amber' as const, icon: <IconAlert size={26} />, title: 'This code has expired', body: 'In OBS Studio, choose Connect Account again to get a new code.' },
  }[status];
  return (
    <StateCard icon={view.icon} tone={view.tone} title={view.title} titleAs="h1" className={cardClass}>
      <p role="status" className="vf-muted mb-[18px] mt-[8px] text-[14px] leading-[22px]">
        {view.body}
      </p>
      <ButtonLink href="/integrations/obs">Manage OBS Studio</ButtonLink>
    </StateCard>
  );
}

function CodeForm({ initial, onCode }: { initial: string; onCode: (code: string) => void }) {
  const [value, setValue] = useState(initial);
  const [problem, setProblem] = useState<string | undefined>(initial ? 'Enter the 8-character code' : undefined);
  return (
    <form
      noValidate
      className="vf-card w-full max-w-[480px] p-[24px] sm:p-[40px]"
      aria-labelledby="obs-code-h"
      onSubmit={(e) => {
        e.preventDefault();
        const code = formatObsCode(value);
        if (code) onCode(code);
        else setProblem('Enter the 8-character code');
      }}
    >
      <h1 id="obs-code-h" className="m-0 text-center text-[26px] font-bold">
        Connect OBS Studio
      </h1>
      <p className="vf-muted mb-[22px] mt-[8px] text-center text-[14px]">Enter the code from the VerseFloo dock in OBS Studio.</p>
      <Field label="Code shown in OBS" error={problem}>
        <Input
          type="text"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={20}
          invalid={!!problem}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setProblem(undefined);
          }}
        />
      </Field>
      <div className="h-[18px]" />
      <Button type="submit" variant="dark" size="lg" block>
        Continue
      </Button>
    </form>
  );
}

function Review({ code, request, onDone }: { code: string; request: ObsAuthorization; onDone: (status: 'approved' | 'denied') => void }) {
  const { data: account } = useAccount();
  const decide = useMutation({
    mutationFn: (d: 'approve' | 'deny') => obsService.decide(code, d),
    onSuccess: (r) => onDone(r.status),
  });
  const pending = (d: 'approve' | 'deny') => decide.isPending && decide.variables === d;
  const rows = [
    ['Computer', request.clientName],
    ['System', `${obsOsName(request.os)}${request.osVersion ? ` ${request.osVersion}` : ''} (${request.arch})`],
    ['OBS Studio', request.obsVersion],
    ['VerseFloo plugin', request.pluginVersion],
    ['Code', code],
  ];
  return (
    <StateCard icon={<IconMonitor size={26} />} tone="rose" title="Connect OBS Studio?" titleAs="h1" className={cardClass}>
      <p className="vf-muted mb-[16px] mt-[8px] text-[14px] leading-[22px]">
        This OBS Studio wants to use {account ? <strong className="text-navy">{account.name}</strong> : 'your church'}’s VerseFloo account. Approve it only if you just started this, and the code matches the one in OBS.
      </p>
      <dl className="m-0 mb-[16px] rounded-[12px] bg-page p-[14px] text-left text-[14px]">
        {rows.map(([label, value]) => (
          <div key={label} className="flex gap-[12px] py-[4px]">
            <dt className="vf-muted w-[130px] flex-none">{label}</dt>
            <dd className="m-0 min-w-0 flex-1 break-words font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="vf-muted mb-[18px] mt-0 text-[13px] leading-[20px]">
        It will be able to see and control your live service, send audio during a service, search songs, add songs to your set and change how scriptures and lyrics look in OBS. It cannot open your billing, account settings or personal data. You can disconnect it at any time.
      </p>
      <div className="flex flex-col gap-[12px] sm:flex-row">
        <Button size="lg" block disabled={decide.isPending} loading={pending('deny')} onClick={() => decide.mutate('deny')}>
          Deny
        </Button>
        <Button variant="dark" size="lg" block disabled={decide.isPending} loading={pending('approve')} onClick={() => decide.mutate('approve')}>
          Approve
        </Button>
      </div>
      <MutationError error={decide.error} action="Connecting OBS Studio" />
    </StateCard>
  );
}

/** Approval page opened by the plugin (device authorization). Opening it never approves anything. */
export function ObsAuthorize() {
  const fromLink = useSearchParams()?.get('code') ?? '';
  const [code, setCode] = useState<string | null>(() => formatObsCode(fromLink));
  const [done, setDone] = useState<'approved' | 'denied' | null>(null);
  const request = useQuery({
    queryKey: ['obs-authorization', code],
    queryFn: () => obsService.getAuthorization(code!),
    enabled: code !== null && done === null,
    retry: false,
    gcTime: 0,
  });

  if (done) return <Result status={done} />;
  if (!code) return <CodeForm initial={fromLink} onCode={setCode} />;

  const failure = request.error instanceof ApiRequestError ? request.error.code : null;
  if (failure === 'device_switch_required') {
    return (
      <StateCard icon={<IconAlert size={26} />} tone="amber" title="Use your registered device" titleAs="h1" className={cardClass}>
        <p className="vf-muted mb-[18px] mt-[8px] text-[14px] leading-[22px]">You can approve OBS Studio only from your account’s registered device. Open this page there, or switch to this device first.</p>
        <ButtonLink href="/switch-device">Switch device</ButtonLink>
      </StateCard>
    );
  }
  if (failure === 'not_found') {
    return (
      <StateCard icon={<IconAlert size={26} />} tone="amber" title="Code not found" titleAs="h1" className={cardClass}>
        <p className="vf-muted mb-[18px] mt-[8px] text-[14px] leading-[22px]">Check the code in OBS Studio and try again.</p>
        <Button onClick={() => setCode(null)}>Enter another code</Button>
      </StateCard>
    );
  }
  return (
    <div className={cardClass}>
      <QueryState isLoading={request.isLoading} error={request.error} onRetry={() => void request.refetch()} action="Checking this code" skeleton={<Skeleton className="h-[420px]" />}>
        {request.data ? request.data.status === 'pending' ? <Review code={code} request={request.data} onDone={setDone} /> : <Result status={request.data.status} /> : null}
      </QueryState>
    </div>
  );
}
