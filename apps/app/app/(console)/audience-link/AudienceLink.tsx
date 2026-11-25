'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { Button, ConfirmDialog, Skeleton, useCopy, useToast } from '@versefloo/ui';
import { MutationError } from '@/components/common/States';
import { qk, useAudienceLink } from '@/lib/queries';
import { consoleService } from '@/services';

function Qr({ value }: { value: string | undefined }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (value && ref.current) void QRCode.toCanvas(ref.current, value, { width: 148, margin: 1, color: { dark: '#1B2340', light: '#FFFFFF' } });
  }, [value]);
  return (
    <div className="box-border flex h-[150px] w-[150px] flex-none items-center justify-center overflow-hidden rounded-[12px] border border-input bg-white text-[13px] text-muted">
      {value ? <canvas ref={ref} role="img" aria-label={`QR code for ${value}`} width={148} height={148} /> : 'QR code'}
    </div>
  );
}

/** Design 38 (desktop) / 53 (tablet). */
export function AudienceLinkCard() {
  const { data, isLoading } = useAudienceLink();
  const { copy, copied } = useCopy();
  const toast = useToast();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const reset = useMutation({
    mutationFn: consoleService.resetAudienceLink,
    onSuccess: (link) => {
      qc.setQueryData(qk.audienceLink, link);
      setConfirm(false);
      toast.success('New link ready. Open it on the projector again.');
    },
  });

  return (
    <section className="vf-card w-full max-w-[560px] p-[24px] sm:p-[36px]" aria-labelledby="aud-title">
      <h1 id="aud-title" className="m-0 text-left text-[26px] font-bold">
        Audience screen
      </h1>
      <p className="vf-muted mb-[22px] mt-[8px] text-left text-[14px]">Open this link on the projector computer.</p>
      <label className="vf-field" htmlFor="aud-link">
        Link
      </label>
      <div className="mt-[4px] flex gap-[10px]">
        {isLoading ? (
          <Skeleton className="h-[40px] flex-1" />
        ) : (
          <input
            id="aud-link"
            readOnly
            value={data?.url ?? ''}
            onFocus={(e) => e.currentTarget.select()}
            className="box-border h-[40px] min-w-0 flex-1 rounded-[10px] border border-input bg-white px-[12px] font-[inherit] text-[14px] text-navy"
          />
        )}
        <Button
          onClick={async () => {
            if (!data) return;
            const ok = await copy(data.url);
            if (ok) toast.success('Link copied.');
            else toast.error('Could not copy. Select the link and copy it.');
          }}
          disabled={!data}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <div className="my-[20px] flex flex-col items-start gap-[20px] sm:flex-row sm:items-center">
        <Qr value={data?.url} />
        <ol className="vf-muted m-0 list-none p-0 text-[14px] leading-[22px]">
          <li>1. Open the link in a new window on the projector.</li>
          <li>2. Press F11 for full screen.</li>
          <li>3. It updates by itself as you go live.</li>
        </ol>
      </div>
      <Button variant="dark" size="lg" block disabled={!data} onClick={() => data && window.open(data.url, 'versefloo-audience', 'noopener')}>
        Open in a new window
      </Button>
      <div className="h-[8px]" />
      <Button size="lg" block onClick={() => setConfirm(true)}>
        Reset link
      </Button>
      <p className="vf-muted m-0 mt-[10px] text-[12px]">Resetting the link disconnects any open audience screens.</p>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => reset.mutate()}
        busy={reset.isPending}
        title="Reset the audience link?"
        description="Resetting the link disconnects any open audience screens."
        confirmLabel="Reset link"
        danger
      >
        <MutationError error={reset.error} action="Resetting the link" />
      </ConfirmDialog>
    </section>
  );
}
