'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { brand, siteLinks } from '@versefloo/config';
import { MIN_OBS_VERSION, OBS_OS_NAMES, obsOsName, type ObsConnection, type ObsOs, type ObsRelease } from '@versefloo/api-types';
import { Button, ButtonLink, Card, ConfirmDialog, EmptyState, PageHeader, PageSkeleton, Pill, Skeleton, textLinkClass, useToast } from '@versefloo/ui';
import { MutationError, QueryState } from '@/components/common/States';
import { qk, useObsConnections, useObsRelease } from '@/lib/queries';
import { obsService } from '@/services';

const SYSTEMS: ObsOs[] = ['windows', 'macos', 'linux'];
const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** Only when the browser says so clearly. Phones and tablets cannot run OBS, so they get no suggestion. */
function detectOs(): ObsOs | null {
  const ua = navigator.userAgent;
  if (/Android|iPhone|iPad|CrOS/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return null;
  if (/Windows NT/.test(ua)) return 'windows';
  if (/Macintosh/.test(ua)) return 'macos';
  return /Linux/.test(ua) ? 'linux' : null;
}

function Download({ os, release, loading, suggested }: { os: ObsOs; release: ObsRelease | null | undefined; loading: boolean; suggested: boolean }) {
  const files = release?.artifacts.filter((a) => a.os === os) ?? [];
  return (
    <li data-testid={`download-${os}`} className="border-t border-line py-[12px] first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-[8px]">
        <span className="text-[14px] font-semibold">{OBS_OS_NAMES[os]}</span>
        {suggested ? <Pill tone="blue">This computer</Pill> : null}
      </div>
      {loading ? (
        <Skeleton className="mt-[8px] h-[20px]" />
      ) : files.length === 0 ? (
        <div className="vf-muted mt-[4px] text-[13px]">Not available yet</div>
      ) : (
        files.map((f) => (
          <div key={f.url} className="mt-[6px]">
            <a href={f.url} rel="noopener" className={textLinkClass}>
              Download {release!.version} ({f.variant ? `${f.variant}, ` : ''}
              {f.arch}, {(f.sizeBytes / 1_000_000).toFixed(1)} MB)
            </a>
            <div className="vf-muted mt-[2px] break-all text-[12px]">
              {f.signed ? 'Signed' : 'Not signed'} · SHA-256 {f.sha256}
            </div>
          </div>
        ))
      )}
    </li>
  );
}

function ConnectionRow({ c, onDisconnect }: { c: ObsConnection; onDisconnect: () => void }) {
  return (
    <li className="flex flex-col gap-[10px] border-t border-line py-[14px] first:border-t-0 first:pt-0 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-[8px]">
          <span className="break-words text-[15px] font-bold">{c.clientName}</span>
          <Pill tone={c.online ? 'green' : 'neutral'}>{c.online ? 'Online' : 'Offline'}</Pill>
        </div>
        <div className="vf-muted mt-[2px] text-[13px]">
          {obsOsName(c.os)}
          {c.osVersion ? ` ${c.osVersion}` : ''} · OBS {c.obsVersion} · Plugin {c.pluginVersion}
        </div>
        <div className="vf-muted text-[13px]">Last active {when(c.lastActiveAt)}</div>
      </div>
      <Button aria-label={`Disconnect ${c.clientName}`} onClick={onDisconnect}>
        Disconnect
      </Button>
    </li>
  );
}

/** Settings → OBS Studio: connected installations, downloads and setup. */
export function ObsIntegration() {
  const { data, isLoading, error, refetch } = useObsConnections();
  const release = useObsRelease();
  const qc = useQueryClient();
  const toast = useToast();
  const [target, setTarget] = useState<ObsConnection | 'all' | null>(null);
  const [os, setOs] = useState<ObsOs | null>(null);
  // after mount only, so the server and the first client render match
  useEffect(() => setOs(detectOs()), []);

  const disconnect = useMutation({
    mutationFn: (t: ObsConnection | 'all') => (t === 'all' ? obsService.disconnectAll() : obsService.disconnect(t.id)),
    onSuccess: async (_r, t) => {
      setTarget(null);
      toast.success(t === 'all' ? 'All OBS Studio connections were disconnected.' : `${t.clientName} was disconnected.`);
      await qc.invalidateQueries({ queryKey: qk.obsConnections });
    },
  });
  const close = () => {
    setTarget(null);
    disconnect.reset();
  };
  const items = data?.items ?? [];

  return (
    <>
      <PageHeader title="OBS Studio" subtitle="Show scriptures and lyrics in your live stream" actions={<ButtonLink href="/settings">Back to settings</ButtonLink>} />
      <div className="flex flex-col gap-[20px] lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-col gap-[20px] lg:flex-[1.4]">
          <Card as="section" aria-labelledby="obs-conn-h">
            <div className="mb-[12px] flex flex-wrap items-center gap-[12px]">
              <h2 id="obs-conn-h" className="vf-title m-0 flex-1">
                Connected OBS Studio
              </h2>
              {items.length > 0 ? (
                <Button variant="danger" onClick={() => setTarget('all')}>
                  Disconnect all
                </Button>
              ) : null}
            </div>
            <QueryState isLoading={isLoading} error={error} onRetry={() => void refetch()} action="Loading OBS connections" skeleton={<PageSkeleton cards={1} />}>
              {items.length === 0 ? (
                <EmptyState title="No OBS Studio connected" body="Install the plugin, then choose Connect Account in the VerseFloo dock in OBS." />
              ) : (
                <>
                  <ul className="m-0 list-none p-0">
                    {items.map((c) => (
                      <ConnectionRow key={c.id} c={c} onDisconnect={() => setTarget(c)} />
                    ))}
                  </ul>
                  <p className="vf-muted m-0 border-t border-line pt-[12px] text-[13px]">
                    {items.length} of {data?.limit} connections used. Connecting OBS does not use a device switch.
                  </p>
                </>
              )}
            </QueryState>
          </Card>

          <Card as="section" aria-labelledby="obs-install-h">
            <h2 id="obs-install-h" className="vf-title m-0 mb-[12px]">
              Install the plugin
            </h2>
            <ol className="m-0 pl-[20px] text-[14px] leading-[26px]">
              <li>Close OBS Studio. Download the plugin for your computer and run the installer.</li>
              <li>Open OBS Studio. In the Docks menu, choose VerseFloo.</li>
              <li>Choose Connect Account. Your browser opens a page where you approve the connection.</li>
              <li>In Sources, add VerseFloo Scripture, VerseFloo Lyrics or VerseFloo Presentation to a scene.</li>
            </ol>
            <p className="vf-muted m-0 mt-[12px] text-[13px]">
              Already have a code from OBS?{' '}
              <Link href="/integrations/obs/authorize" className={textLinkClass}>
                Enter the code
              </Link>
            </p>
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-[20px] lg:flex-1">
          <Card as="section" aria-labelledby="obs-dl-h">
            <h2 id="obs-dl-h" className="vf-title m-0 mb-[12px]">
              Downloads
            </h2>
            <ul className="m-0 list-none p-0">
              {SYSTEMS.map((s) => (
                <Download key={s} os={s} release={release.data} loading={release.isLoading} suggested={os === s} />
              ))}
            </ul>
            <MutationError error={release.error} action="Checking for downloads" />
          </Card>
          <Card as="section" aria-labelledby="obs-req-h">
            <h2 id="obs-req-h" className="vf-title m-0 mb-[8px]">
              Supported versions
            </h2>
            <p className="m-0 text-[14px]">OBS Studio {MIN_OBS_VERSION} or newer</p>
            <p className="vf-muted m-0 mt-[8px] text-[13px] leading-[20px]">OBS is optional. The {brand.name} live console and audience screen work without it.</p>
            <a href={siteLinks.obs} className={`${textLinkClass} mt-[10px] inline-block`}>
              Setup guide and troubleshooting
            </a>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={target !== null}
        onClose={close}
        onConfirm={() => target && disconnect.mutate(target)}
        busy={disconnect.isPending}
        danger
        title={target === 'all' ? 'Disconnect all?' : 'Disconnect OBS Studio?'}
        description={
          target === 'all'
            ? 'This signs out every OBS Studio connected to your account. VerseFloo sources in OBS stop updating until you connect again.'
            : `This signs out ${target?.clientName ?? 'OBS Studio'}. Its VerseFloo sources stop updating until you connect it again.`
        }
        confirmLabel={target === 'all' ? 'Disconnect all' : 'Disconnect'}
      >
        <MutationError error={disconnect.error} action="Disconnecting OBS Studio" />
      </ConfirmDialog>
    </>
  );
}
