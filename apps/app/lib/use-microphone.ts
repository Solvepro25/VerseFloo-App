'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type MicPermission = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unsupported';

/** Microphone permission state (Permissions API where available). */
export function useMicPermission() {
  const [state, setState] = useState<MicPermission>('unknown');
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setState('unsupported');
      return;
    }
    let status: PermissionStatus | null = null;
    const update = () => status && setState(status.state as MicPermission);
    navigator.permissions
      ?.query({ name: 'microphone' as PermissionName })
      .then((s) => {
        status = s;
        update();
        s.addEventListener('change', update);
      })
      .catch(() => setState('prompt'));
    return () => status?.removeEventListener('change', update);
  }, []);
  return [state, setState] as const;
}

/**
 * Opens the microphone and reports a live level per bar (0..1) for the waveform.
 * Audio never leaves the browser here: streaming to the speech service happens in the
 * backend transport, and nothing is recorded (design 39: "We do not keep recordings").
 */
export function useMicrophone(bars = 13) {
  const [levels, setLevels] = useState<number[]>(() => Array(bars).fill(0));
  const [active, setActive] = useState(false);
  const [error, setError] = useState<'denied' | 'unavailable' | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);

  const stop = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void ctxRef.current?.close();
    ctxRef.current = null;
    setActive(false);
    setLevels(Array(bars).fill(0));
  }, [bars]);

  const start = useCallback(
    async (deviceId?: string) => {
      setError(null);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : true,
        });
        streamRef.current = stream;
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctx();
        ctxRef.current = ctx;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteFrequencyData(data);
          const step = Math.floor(data.length / bars) || 1;
          const next = Array.from({ length: bars }, (_, i) => {
            let sum = 0;
            for (let j = 0; j < step; j++) sum += data[i * step + j] ?? 0;
            return Math.min(1, sum / step / 160);
          });
          setLevels(next);
          rafRef.current = requestAnimationFrame(tick);
        };
        tick();
        setActive(true);
        return true;
      } catch (e) {
        const name = (e as DOMException)?.name;
        setError(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable');
        stop();
        return false;
      }
    },
    [bars, stop],
  );

  useEffect(() => stop, [stop]);
  return { levels, active, error, start, stop };
}

/** Keeps the screen awake while listening (design 39: "We keep the screen awake while you listen"). */
export function useWakeLock(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = () =>
      navigator.wakeLock
        .request('screen')
        .then((l) => {
          if (cancelled) void l.release();
          else lock = l;
        })
        .catch(() => {});
    void acquire();
    const onVisible = () => document.visibilityState === 'visible' && void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release();
    };
  }, [enabled]);
}

/** Available audio inputs for the Settings "Input device" select. */
export function useAudioInputs() {
  const [inputs, setInputs] = useState<Array<{ id: string; label: string }>>([]);
  useEffect(() => {
    const load = () =>
      navigator.mediaDevices
        ?.enumerateDevices()
        .then((ds) =>
          setInputs(
            ds.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId || 'default', label: d.label || (i === 0 ? 'Built-in microphone' : `Microphone ${i + 1}`) })),
          ),
        )
        .catch(() => {});
    void load();
    navigator.mediaDevices?.addEventListener?.('devicechange', load);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', load);
  }, []);
  return inputs;
}
