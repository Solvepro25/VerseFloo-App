'use client';

import { useRef } from 'react';
import { cx } from '@versefloo/ui';

/**
 * Six single-digit boxes (design 28 / 20 / 30). Typing advances, Backspace goes back,
 * pasting a whole code fills every box. The next empty box gets the green focus border.
 */
export function OtpInput({
  value,
  onChange,
  size = 'lg',
  invalid,
  disabled,
  autoFocus,
  idPrefix = 'otp',
}: {
  value: string;
  onChange: (v: string) => void;
  size?: 'lg' | 'md';
  invalid?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  idPrefix?: string;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? '');
  const setAt = (i: number, d: string) => {
    const next = digits.slice();
    next[i] = d;
    onChange(next.join('').slice(0, 6));
  };
  const focus = (i: number) => refs.current[Math.max(0, Math.min(5, i))]?.focus();
  const firstEmpty = digits.findIndex((d) => !d);
  return (
    <div className="flex justify-center gap-[6px] sm:gap-[10px]" role="group" aria-label="6-digit code">
      {digits.map((d, i) => (
        <input
          key={i}
          id={`${idPrefix}-${i}`}
          ref={(el) => {
            refs.current[i] = el;
          }}
          aria-label={`Digit ${i + 1}`}
          aria-invalid={invalid || undefined}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          maxLength={1}
          value={d}
          disabled={disabled}
          autoFocus={autoFocus && i === 0}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '');
            if (v.length > 1) {
              onChange((digits.slice(0, i).join('') + v).slice(0, 6));
              focus(i + v.length);
              return;
            }
            setAt(i, v);
            if (v) focus(i + 1);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !d) {
              e.preventDefault();
              setAt(i - 1, '');
              focus(i - 1);
            } else if (e.key === 'ArrowLeft') focus(i - 1);
            else if (e.key === 'ArrowRight') focus(i + 1);
          }}
          onPaste={(e) => {
            const v = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
            if (v) {
              e.preventDefault();
              onChange(v);
              focus(v.length);
            }
          }}
          className={cx(
            'box-border min-w-0 flex-1 rounded-[12px] p-0 text-center font-bold text-navy outline-none sm:flex-none',
            size === 'lg' ? 'h-[64px] max-w-[52px] text-[26px] sm:w-[52px]' : 'h-[58px] max-w-[48px] text-[24px] sm:w-[48px]',
            invalid
              ? 'border-2 border-danger'
              : i === (firstEmpty === -1 ? -2 : firstEmpty)
                ? 'border-2 border-success'
                : 'border border-input focus:border-2 focus:border-success',
          )}
        />
      ))}
    </div>
  );
}
