import { cx } from '@versefloo/ui';

/** Resting bar heights from design 0 (px). Live levels scale between 6px and 36px. */
export const DESIGN_BARS = [10, 18, 28, 14, 34, 22, 12, 26, 10, 20, 30, 16, 8];

export function Waveform({ levels, live, bars = DESIGN_BARS.length, className }: { levels?: number[]; live?: boolean; bars?: number; className?: string }) {
  const heights = DESIGN_BARS.slice(0, bars).map((h, i) => (live && levels ? Math.round(6 + (levels[i] ?? 0) * 30) : h));
  return (
    <div aria-hidden="true" className={cx('vf-wave flex h-[36px] items-center gap-[4px]', className)}>
      {heights.map((h, i) => (
        <span key={i} className="w-[5px] rounded-[3px] bg-success" style={{ height: h }} />
      ))}
    </div>
  );
}
