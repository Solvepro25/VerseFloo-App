'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '@versefloo/api-types';
import { Button, Card, IconMic, Pill, PageHeader, Segmented, Skeleton, StatusDot, cx, textLinkClass, useToast, ConfirmDialog } from '@versefloo/ui';
import { Waveform } from '@/components/common/Waveform';
import { AccountAvatar } from '@/components/shell/AppShell';
import { setPresenter, stepReference, toAudienceMessage, useConsole, type NowShowing } from '@/lib/console-store';
import { liveClient, useLive } from '@/lib/live-client';
import { useQueryClient } from '@tanstack/react-query';
import { qk } from '@/lib/queries';
import { useMicPermission, useMicrophone, useWakeLock } from '@/lib/use-microphone';
import { useAudiencePublisher } from '@/lib/use-audience';
import { useAccount, useAudienceLink, useSongFollow, useSubscription, useSuggestions, useVersions } from '@/lib/queries';
import { isDemo, libraryService } from '@/services';

const fmtHours = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':');
};

/** Live console: design 0 (desktop) / 1 (tablet); trial variant 48 / 59. */
export function LiveConsole() {
  const router = useRouter();
  const toast = useToast();
  const { data: account } = useAccount();
  const { data: sub } = useSubscription();
  const { data: versions } = useVersions();
  const { data: link } = useAudienceLink();
  const c = useConsole();
  const mic = useMicrophone();
  const [permission, setPermission] = useMicPermission();
  useWakeLock(c.listening);
  const qc = useQueryClient();
  const live = useLive();
  const language = account?.language ?? 'English';
  /** Set when another client is already sending audio: the message to show before taking over. */
  const [takeover, setTakeover] = useState<string | null>(null);

  // live mode: presentation goes through the API; the server confirms what is on screen
  useEffect(() => {
    if (isDemo) return;
    const lc = liveClient();
    setPresenter((item) => {
      const s = useConsole.getState();
      lc.ensurePresenting({ mode: s.mode, language, bibleCode: s.version });
      if (item.kind === 'none') lc.send({ type: 'control.clear' });
      else if (item.kind === 'scripture') lc.send({ type: 'show.scripture', reference: item.reference, bibleCode: item.version });
      else {
        const follow = useLive.getState().follow;
        if (!follow || follow.title !== item.song) return false; // song not known to the server: show locally
        lc.send({ type: 'show.song', songId: follow.songId, stanza: item.stanzaIndex });
      }
      return true;
    });
    const off = lc.on({
      // mode and translation can change in OBS; a snapshot also restores what is on screen
      shared: (state, snapshot) => {
        const item = state.item;
        const now: NowShowing =
          item.type === 'scripture'
            ? { kind: 'scripture', reference: item.reference, version: item.version, text: item.text, verified: true }
            : item.type === 'lyrics'
              ? { kind: 'lyrics', song: item.song, stanzaIndex: useLive.getState().follow?.current ?? 0, stanzaLabel: item.stanzaLabel, lines: item.lines }
              : { kind: 'none' };
        useConsole.setState({ mode: state.mode, version: state.bibleCode, ...(snapshot ? { now } : {}) });
      },
      listeningEnded: (by) => {
        mic.stop();
        useConsole.getState().setListening(false);
        if (by) toast.show(`Audio now comes from ${by.label}.`);
      },
      showing: (item) => {
        const apply = useConsole.getState().applyShown;
        if (item.type === 'scripture') apply({ kind: 'scripture', reference: item.reference, version: item.version, text: item.text, verified: true });
        else if (item.type === 'lyrics') apply({ kind: 'lyrics', song: item.song, stanzaIndex: useLive.getState().follow?.current ?? 0, stanzaLabel: item.stanzaLabel, lines: item.lines });
        else if (item.type === 'waiting') apply({ kind: 'none' });
      },
      changed: () => {
        void qc.invalidateQueries({ queryKey: qk.suggestions });
        void qc.invalidateQueries({ queryKey: qk.songFollow });
        void qc.invalidateQueries({ queryKey: qk.consoleStatus });
      },
      forceLogout: () => router.replace('/sign-in?reason=device-switched'),
      error: (e) => (e.code === 'publisher_active' ? setTakeover(e.message) : toast.error(e.message)),
    });
    lc.watch();
    return () => {
      off();
      lc.unwatch();
      setPresenter(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  // the server ended the listening session (usage exhausted, idle, forced logout)
  useEffect(() => {
    if (!isDemo && c.listening && live.session !== 'listening' && live.socket === 'open' && live.lastError) {
      mic.stop();
      c.setListening(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.session, live.lastError]);

  // demo history so the "Recent activity" card has the design's content
  useEffect(() => {
    if (!isDemo) return;
    c.seed([
      { id: 'a1', label: 'John 3:16 · KJV', meta: 'Scripture · 10:42', item: { kind: 'scripture', reference: 'John 3:16', version: 'KJV', verified: true, text: 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.' } },
      { id: 'a2', label: 'Amazing Grace · stanza 1', meta: 'Song · 10:31', item: { kind: 'lyrics', song: 'Amazing Grace', stanzaIndex: 0, stanzaLabel: 'Stanza 1', lines: ['Amazing grace! How sweet the sound,', 'That saved a wretch like me!', 'I once was lost, but now am found;', 'Was blind, but now I see.'] } },
      { id: 'a3', label: 'Romans 8:28 · NLT', meta: 'Scripture · 10:18', item: { kind: 'scripture', reference: 'Romans 8:28', version: 'NLT', verified: false, text: 'And we know that all things work together for good to them that love God, to them who are the called according to his purpose.' } },
    ]);
    // c.seed is stable (zustand action)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const usable = useMemo(() => versions?.filter((v) => v.state === 'default' || v.state === 'in-use') ?? [], [versions]);
  const current = versions?.find((v) => v.code === (c.now.kind === 'scripture' ? c.now.version : c.version));
  const message = useMemo(() => toAudienceMessage(c.now, current?.name ?? c.version, current?.copyright ?? ''), [c.now, current, c.version]);
  // demo: same-browser BroadcastChannel publisher; live: the API publishes and reports open screens
  const { connected: demoConnected } = useAudiencePublisher(isDemo ? link?.code : undefined, message, account?.theme);
  const connected = isDemo ? demoConnected : live.screens > 0;

  // session timer
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!c.listening) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [c.listening]);
  const elapsed = c.elapsedBefore + (c.startedAt ? Math.max(0, nowMs - c.startedAt) : 0);

  const startListening = async (takeOver: boolean) => {
    const ok = await mic.start(account?.microphoneId);
    if (!ok) return router.push('/console/first-run');
    setPermission('granted');
    if (!isDemo) {
      try {
        await liveClient().startListening({ mode: c.mode, language, bibleCode: c.version }, account?.microphoneId, takeOver);
      } catch {
        mic.stop();
        void liveClient().stopListening();
        toast.error('Could not start listening. Check the microphone and try again.');
        return;
      }
    }
    c.setListening(true);
  };

  const toggleListening = async () => {
    if (c.listening) {
      mic.stop();
      if (!isDemo) void liveClient().stopListening();
      c.setListening(false);
      return;
    }
    if (permission === 'denied') {
      router.push('/console/first-run');
      return;
    }
    await startListening(false);
  };

  // only the latest verse request may update the screen (rapid previous/next clicks)
  const verseSeq = useRef(0);
  const showVerse = async (reference: string, version = c.version) => {
    if (!isDemo) {
      // the API fetches the verified text and puts it on every audience screen
      c.show({ kind: 'scripture', reference, version, text: '', verified: true });
      return;
    }
    const seq = ++verseSeq.current;
    try {
      const v = await libraryService.getVerse(reference, version);
      if (seq !== verseSeq.current) return;
      c.show({ kind: 'scripture', reference: v.reference, version: v.version, text: v.text, verified: v.verified });
    } catch (e) {
      if (seq !== verseSeq.current) return;
      toast.error(errorMessage(e, `Could not load ${reference}.`));
    }
  };
  const step = (delta: number) => {
    // read the live store state: quick repeated clicks must each move one verse
    const now = useConsole.getState().now;
    if (now.kind !== 'scripture') return;
    const ref = stepReference(now.reference, delta);
    if (!ref) return;
    // optimistic: move the reference at once so the next click steps from here
    useConsole.setState({ now: { ...now, reference: ref } });
    void showVerse(ref, now.version);
  };
  const changeVersion = (code: string) => {
    if (!isDemo && useLive.getState().session !== 'none') {
      // shared with OBS: the server checks the plan, then updates the text and translation together
      liveClient().send({ type: 'version.change', bibleCode: code });
      return;
    }
    c.setVersion(code);
    if (c.now.kind === 'scripture') void showVerse(c.now.reference, code);
  };

  const trial = sub?.status === 'trialing';
  const hoursLeft = sub ? Math.max(0, sub.hoursIncluded - sub.hoursUsed) : null;
  const weekday = new Date().toLocaleDateString('en', { weekday: 'long' });
  const subtitle = !sub
    ? '…'
    : trial
      ? `Free trial · ${sub.trialDaysLeft} days left · ${fmtHours(hoursLeft ?? 0)} of ${fmtHours(sub.hoursIncluded)} hour left`
      : `${weekday} service · ${account?.language ?? 'English'}`;

  return (
    <>
      <PageHeader
        title="Live console"
        subtitle={subtitle}
        actions={
          <>
            {live.obsClients > 0 ? (
              <Pill tone="blue" className="px-[14px] py-[7px] text-[13px]">
                OBS connected
              </Pill>
            ) : null}
            <Link href="/audience-link" className="no-underline" aria-label={connected ? 'Audience screen connected. Manage audience link' : 'Audience screen not open. Manage audience link'}>
              <Pill tone={connected ? 'green' : 'neutral'} className="inline-flex items-center px-[14px] py-[7px] text-[13px]">
                <StatusDot color={connected ? '#0B7A5E' : '#9AA1BA'} className="mr-[8px] hidden lg:inline-block" />
                <span className="hidden lg:inline">{connected ? 'Audience screen connected' : 'Audience screen not open'}</span>
                <span className="lg:hidden">{connected ? 'Audience connected' : 'Audience not open'}</span>
              </Pill>
            </Link>
            <Button onClick={() => link && window.open(link.url, 'versefloo-audience', 'noopener')} disabled={!link}>
              <span className="hidden lg:inline">Open audience screen</span>
              <span className="lg:hidden">Audience screen</span>
            </Button>
            <AccountAvatar className="hidden lg:block" />
          </>
        }
      />

      <div className="flex flex-col gap-[20px] lg:h-[380px] lg:flex-row">
        {/* Speak now */}
        <Card className="flex flex-col items-center gap-[16px] text-center md:h-[190px] md:flex-row md:gap-[28px] md:text-left lg:h-auto lg:w-[320px] lg:flex-none lg:flex-col lg:gap-0 lg:text-center">
          <div className="vf-title hidden self-start lg:block">Speak now</div>
          <div className="flex h-[148px] w-[148px] flex-none items-center justify-center rounded-full border-2 border-[rgba(11,122,94,.3)] lg:mt-[14px] lg:h-[168px] lg:w-[168px]">
            <button
              type="button"
              onClick={() => void toggleListening()}
              aria-pressed={c.listening}
              className={cx(
                'flex h-[120px] w-[120px] flex-col items-center justify-center gap-[4px] rounded-full border-0 text-white lg:h-[136px] lg:w-[136px] lg:gap-[6px]',
                c.listening ? 'bg-success' : 'bg-navy',
              )}
            >
              <IconMic size={36} className="lg:hidden" />
              <IconMic size={40} className="hidden lg:block" />
              <span className="text-[12px] font-semibold lg:text-[13px]">{c.listening ? 'Tap to stop' : 'Tap to start'}</span>
            </button>
          </div>
          <div className="w-full flex-1 lg:flex lg:flex-1 lg:flex-col lg:items-center">
            <div className="text-[18px] font-bold lg:mt-[14px]" aria-live="polite">
              {c.listening ? 'Listening' : 'Not listening'}
            </div>
            <div className="vf-muted text-[13px]">{account?.language ?? 'English'} · {c.listening ? 'transcribing' : live.publisher ? `audio from ${live.publisher.label}${live.publisher.kind === 'obs' ? ' (OBS)' : ''}` : 'tap Speak now to begin'}</div>
            <Waveform live={c.listening} levels={mic.levels} className="mt-[12px] justify-center md:justify-start lg:justify-center" />
            <div className="mt-[12px] flex w-full gap-[12px] lg:mt-auto">
              <div className="flex-1 rounded-[12px] bg-page px-[12px] py-[10px] text-left">
                <div className="vf-muted">Session</div>
                <div className="text-[16px] font-bold tabular-nums">{clock(elapsed)}</div>
              </div>
              <div className="flex-1 rounded-[12px] bg-page px-[12px] py-[10px] text-left">
                <div className="vf-muted">Hours left</div>
                <div className="text-[16px] font-bold">{hoursLeft == null ? '…' : `${fmtHours(hoursLeft)} h`}</div>
              </div>
            </div>
          </div>
        </Card>

        {/* Now showing */}
        <Card className="flex min-w-0 flex-col gap-[14px] lg:flex-1">
          <div className="flex items-center justify-between">
            <span className="vf-title">Now showing</span>
            {c.now.kind === 'scripture' ? <Pill tone="rose">Scripture</Pill> : c.now.kind === 'lyrics' ? <Pill tone="blue">Lyrics</Pill> : <Pill>Clear</Pill>}
          </div>
          <div className="flex flex-col gap-[14px] lg:flex-row lg:gap-[20px]">
            <Preview now={c.now} />
            <div className="flex flex-wrap gap-[8px] lg:flex-1 lg:flex-col lg:flex-nowrap">
              <label className="vf-muted hidden lg:block" htmlFor="version-select">
                Bible version
              </label>
              <select
                id="version-select"
                aria-label="Bible version"
                value={c.now.kind === 'scripture' ? c.now.version : c.version}
                onChange={(e) => changeVersion(e.target.value)}
                className="vf-btn w-[84px] appearance-none px-0 text-center lg:w-full lg:px-[16px] lg:text-left"
              >
                {(usable.length ? usable : [{ code: c.version, name: c.version }]).map((v) => (
                  <option key={v.code} value={v.code}>
                    {v.code}
                  </option>
                ))}
              </select>
              <Button className="flex-1 px-0 lg:h-[36px] lg:flex-none lg:px-[8px]" onClick={() => step(-1)} disabled={c.now.kind !== 'scripture'}>
                Previous verse
              </Button>
              <Button className="flex-1 px-0 lg:h-[36px] lg:flex-none lg:px-[8px]" onClick={() => step(1)} disabled={c.now.kind !== 'scripture'}>
                Next verse
              </Button>
              <Button className="flex-1 px-0 lg:h-[36px] lg:flex-none lg:px-[8px]" onClick={c.clear} disabled={c.now.kind === 'none'}>
                <span className="lg:hidden">Clear</span>
                <span className="hidden lg:inline">Clear screen</span>
              </Button>
              <Segmented
                label="Display mode"
                value={c.mode}
                onChange={(m) => {
                  c.setMode(m);
                  if (!isDemo && useLive.getState().session !== 'none') liveClient().send({ type: 'control.mode', mode: m });
                }}
                className="w-full sm:w-[150px] md:h-[40px] lg:h-[36px] lg:w-full"
                options={[
                  { value: 'auto', label: 'Auto' },
                  { value: 'manual', label: 'Manual' },
                ]}
              />
            </div>
          </div>
          {c.now.kind === 'scripture' ? (
            <div className="vf-muted hidden lg:block">{c.now.verified ? `Text verified from the ${c.now.version} database.` : `Demo text: not verified against the ${c.now.version} database.`}</div>
          ) : null}
        </Card>
      </div>

      <div className="flex flex-col gap-[20px] md:flex-row">
        <Suggestions onShow={(ref) => void showVerse(ref)} />
        <SongFollowing />
        <RecentActivity />
      </div>
      <ConfirmDialog
        open={takeover !== null}
        onClose={() => setTakeover(null)}
        onConfirm={() => {
          setTakeover(null);
          void startListening(true);
        }}
        title="Use this microphone instead?"
        description={takeover ?? ''}
        confirmLabel="Use this microphone"
      />
    </>
  );
}

function Preview({ now }: { now: NowShowing }) {
  const base = 'box-border flex aspect-video w-full flex-none flex-col justify-between rounded-[12px] p-[20px] text-white sm:p-[26px] lg:h-[257px] lg:w-[456px]';
  if (now.kind === 'scripture')
    return (
      <div className={cx(base, 'bg-maroon')} aria-label="Audience preview">
        <div className="overflow-hidden font-serif text-[16px] leading-[1.45] sm:text-[20px] md:text-[26px] lg:text-[21px]">{now.text}</div>
        <div className="text-[14px] font-semibold">
          {now.reference} · {now.version}
        </div>
      </div>
    );
  if (now.kind === 'lyrics')
    return (
      <div className={cx(base, 'bg-deep')} aria-label="Audience preview">
        <div className="text-[12px] text-mist">
          {now.song} · {now.stanzaLabel}
        </div>
        <div className="font-serif text-[16px] leading-[1.4] sm:text-[20px] lg:text-[19px]">
          {now.lines.map((l) => (
            <div key={l}>{l}</div>
          ))}
        </div>
      </div>
    );
  return (
    <div className={cx(base, 'items-center justify-center bg-navy')} aria-label="Audience preview">
      <div className="text-[14px] text-mist">Screen cleared</div>
    </div>
  );
}

function Suggestions({ onShow }: { onShow: (ref: string) => void }) {
  const { data, isLoading } = useSuggestions();
  const dismissed = useConsole((s) => s.dismissed);
  const dismiss = useConsole((s) => s.dismiss);
  const list = (data ?? []).filter((s) => !dismissed.includes(s.id));
  const [first, ...rest] = list;
  return (
    <Card className="min-h-[240px] md:flex-1 lg:h-[250px]">
      <div className="flex items-center justify-between">
        <span className="vf-title">Suggestions</span>
        <Pill tone="neutral" className="text-navy">{list.length}</Pill>
      </div>
      {isLoading ? (
        <Skeleton className="mt-[14px] h-[100px]" />
      ) : !first ? (
        <div className="vf-muted mt-[14px] text-[13px]">No suggestions right now. Keep speaking, or show a verse by hand.</div>
      ) : (
        <>
          <div className="mt-[14px] rounded-[12px] border border-line p-[12px]">
            <div className="text-[15px] font-bold">{first.reference}</div>
            <div className="vf-muted mb-[10px] mt-[2px]">
              {Math.round(first.confidence * 100)}% match{first.quote ? ` · “${first.quote}”` : ''}
            </div>
            <div className="flex gap-[8px]">
              <Button variant="dark" size="sm" onClick={() => onShow(first.reference)}>
                Show
              </Button>
              <Button size="sm" onClick={() => dismiss(first.id)}>
                Dismiss
              </Button>
            </div>
          </div>
          {rest.map((s) => (
            <div key={s.id} className="mt-[10px] flex items-center gap-[8px]">
              <div className="flex-1">
                <div className="text-[14px] font-semibold">{s.reference}</div>
                <div className="vf-muted">{Math.round(s.confidence * 100)}% match</div>
              </div>
              <Button size="sm" onClick={() => onShow(s.reference)}>
                Show
              </Button>
            </div>
          ))}
        </>
      )}
    </Card>
  );
}

function SongFollowing() {
  const { data, isLoading } = useSongFollow();
  const now = useConsole((s) => s.now);
  const show = useConsole((s) => s.show);
  const [lyrics, setLyrics] = useState<string[] | null>(null);
  useEffect(() => {
    if (!data) return;
    libraryService
      .getSong(data.songId)
      .then((s) => setLyrics(s.stanzas))
      .catch(() => setLyrics(null));
  }, [data]);
  const active = now.kind === 'lyrics' && data && now.song === data.title ? now.stanzaIndex : data?.current;
  return (
    <Card className="min-h-[240px] min-w-0 md:flex-1 lg:h-[250px]">
      <div className="flex items-center justify-between">
        <span className="vf-title">Song following</span>
        {data ? <Pill tone="blue">{Math.round(data.confidence * 100)}% match</Pill> : null}
      </div>
      {isLoading ? (
        <Skeleton className="mt-[14px] h-[120px]" />
      ) : !data ? (
        <div className="vf-muted mt-[14px] text-[13px]">No song recognised yet.</div>
      ) : (
        <>
          <div className="mt-[14px] text-[15px] font-bold">{data.title}</div>
          <div className="vf-muted mb-[10px] mt-[2px]">{data.credit}</div>
          <ul className="m-0 flex list-none flex-col gap-[6px] p-0">
            {data.stanzas.map((first, i) => (
              <li key={first}>
                <button
                  type="button"
                  aria-current={i === active ? 'true' : undefined}
                  onClick={() =>
                    show({
                      kind: 'lyrics',
                      song: data.title,
                      stanzaIndex: i,
                      stanzaLabel: `Stanza ${i + 1}`,
                      lines: (lyrics?.[i] ?? first).split('\n'),
                    })
                  }
                  className={cx(
                    'block w-full truncate rounded-[8px] border-0 px-[10px] py-[8px] text-left font-[inherit] text-[13px]',
                    i === active ? 'bg-deep text-white' : 'bg-page text-navy hover:bg-active',
                  )}
                >
                  Stanza {i + 1} · {first}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function RecentActivity() {
  const activity = useConsole((s) => s.activity);
  const show = useConsole((s) => s.show);
  return (
    <Card className="hidden h-[250px] flex-1 overflow-hidden lg:block">
      <div className="vf-title mb-[6px]">Recent activity</div>
      {activity.length === 0 ? <div className="vf-muted text-[13px]">Nothing shown yet.</div> : null}
      <ul className="m-0 list-none p-0">
        {activity.slice(0, 3).map((a) => (
          <li key={a.id} className="flex items-center border-t border-line py-[10px]">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-semibold">{a.label}</div>
              <div className="vf-muted">{a.meta}</div>
            </div>
            <button
              type="button"
              className={cx(textLinkClass, 'border-0 bg-transparent p-0 text-[12px]')}
              onClick={() => a.item.kind !== 'none' && show(a.item)}
            >
              Show again
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
