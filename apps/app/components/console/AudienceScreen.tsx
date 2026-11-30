'use client';

import { useEffect, useState } from 'react';
import type { AudienceMessage, AudienceTheme } from '@versefloo/api-types';
import { brand } from '@versefloo/config';
import { SAMPLE } from '@/lib/audience-samples';
import { useAudienceSubscriber } from '@/lib/use-audience';

/** Scripture / lyrics backgrounds per audience theme (Settings, design 27). */
const THEMES: Record<AudienceTheme, { scripture: string; lyrics: string }> = {
  classic: { scripture: '#7A1F2B', lyrics: '#14284B' },
  light: { scripture: '#9B3A47', lyrics: '#2B4A7A' },
  'high-contrast': { scripture: '#5A0F1A', lyrics: '#0A1730' },
};

/**
 * Projector view (design 47 scripture · 49 lyrics · 51 waiting), 1280×720 canvas scaled to fit
 * any viewport with container query units (1cqw = 12.8px at design size). Letterboxed in black.
 */
export function AudienceScreen({ code, initial }: { code: string; initial: AudienceMessage | null }) {
  const { message, status, theme } = useAudienceSubscriber(code, initial);
  const t = THEMES[theme];
  const m = message && message.type !== 'presence' && message.type !== 'sync-request' && message.type !== 'theme' ? message : SAMPLE.waiting;

  // hide the cursor after 3 s of no movement (projector)
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let to = window.setTimeout(() => setIdle(true), 3000);
    const move = () => {
      setIdle(false);
      window.clearTimeout(to);
      to = window.setTimeout(() => setIdle(true), 3000);
    };
    window.addEventListener('mousemove', move);
    return () => {
      window.clearTimeout(to);
      window.removeEventListener('mousemove', move);
    };
  }, []);

  const bg = m.type === 'scripture' ? t.scripture : m.type === 'lyrics' ? t.lyrics : '#1B2340';
  return (
    <main
      className="fixed inset-0 flex items-center justify-center bg-black"
      style={{ cursor: idle ? 'none' : 'default' }}
      onDoubleClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())}
    >
      <div
        className="relative flex items-center justify-center overflow-hidden text-white"
        style={{ width: 'min(100vw, 177.78vh)', aspectRatio: '16 / 9', background: bg, containerType: 'size', fontFamily: 'Georgia, serif' }}
        aria-live="polite"
      >
        {m.type === 'scripture' ? (
          <>
            <p className="m-0 text-center" style={{ maxWidth: '81.25cqw', fontSize: '3.75cqw', lineHeight: 1.4 }}>
              {m.text}
            </p>
            <div className="absolute font-sans font-semibold" style={{ left: '5cqw', bottom: '7.78cqh', fontSize: '2.1875cqw' }}>
              {m.reference} · {m.version}
            </div>
            <div className="absolute font-sans text-pink-200" style={{ right: '5cqw', bottom: '8.61cqh', fontSize: '1.09cqw' }}>
              {m.copyright}
            </div>
          </>
        ) : m.type === 'lyrics' ? (
          <>
            <div className="absolute font-sans font-semibold text-mist" style={{ left: '5cqw', top: '7.22cqh', fontSize: '1.41cqw' }}>
              {m.song} · {m.stanzaLabel}
            </div>
            <p className="m-0 text-center" style={{ fontSize: '4.375cqw', lineHeight: 1.35 }}>
              {m.lines.map((l, i) => (
                <span key={i}>
                  {l}
                  {i < m.lines.length - 1 ? <br /> : null}
                </span>
              ))}
            </p>
            {m.credits ? (
              // shown only when the song's licence requires attribution (set by moderators); plain text
              <div className="absolute font-sans text-mist" style={{ right: '5cqw', bottom: '8.61cqh', fontSize: '1.09cqw' }}>
                {m.credits}
              </div>
            ) : null}
          </>
        ) : (
          <div className="text-center font-sans">
            <div
              className="mx-auto flex items-center justify-center bg-maroon font-bold text-white"
              style={{ width: '6.5625cqw', height: '6.5625cqw', borderRadius: '1.875cqw', fontSize: '3.4375cqw', marginBottom: '1.5625cqw' }}
            >
              {brand.logoLetter}
            </div>
            <div className="font-bold" style={{ fontSize: '3.125cqw' }}>
              {brand.name}
            </div>
            <div className="text-mist" style={{ fontSize: '1.5625cqw', marginTop: '0.78cqw' }}>
              Waiting for the service to begin
            </div>
          </div>
        )}
        {status !== 'open' ? (
          <div
            role="status"
            className="absolute rounded-[999px] bg-amber-bg font-sans font-semibold text-amber-fg"
            style={{ right: '2.5cqw', bottom: '3.89cqh', fontSize: '1.09cqw', padding: '0.625cqw 1.09cqw' }}
          >
            Reconnecting…
          </div>
        ) : null}
      </div>
    </main>
  );
}
