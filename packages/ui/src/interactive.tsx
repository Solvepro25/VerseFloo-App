'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button, cx } from './primitives';
import { IconCheck, IconClose, IconAlert } from './icons';

/* ───────────── Segmented control ───────────── */

export type SegmentedOption<T extends string> = { value: T; label: ReactNode };

/**
 * Two design variants:
 *  - "soft"    (console Auto/Manual): #F3EFE9 track, white selected chip, muted others
 *  - "outline" (landing Monthly/Annual): white track with border, navy selected chip
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  variant = 'soft',
  className,
  itemClassName,
}: {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (v: T) => void;
  label: string;
  variant?: 'soft' | 'outline';
  className?: string;
  itemClassName?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = (i + (e.key === 'ArrowRight' ? 1 : -1) + options.length) % options.length;
    const opt = options[next];
    if (opt) {
      onChange(opt.value);
      refs.current[next]?.focus();
    }
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx(
        'box-border flex text-center text-[13px] font-semibold',
        variant === 'soft' ? 'h-[36px] rounded-[10px] bg-active p-[3px]' : 'inline-flex h-[44px] rounded-[12px] border border-input bg-white p-[3px]',
        className,
      )}
    >
      {options.map((o, i) => {
        const selected = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
            className={cx(
              'border-0 font-semibold',
              variant === 'soft'
                ? cx('flex-1 rounded-[8px]', selected ? 'bg-white text-navy' : 'bg-transparent text-muted')
                : cx('flex items-center rounded-[9px] px-[16px]', selected ? 'bg-navy text-white' : 'bg-transparent text-muted'),
              itemClassName,
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ───────────── Switch (settings toggles) ───────────── */

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative h-[24px] w-[42px] flex-none rounded-[999px] border-0 p-0 transition-colors',
        checked ? 'bg-success' : 'bg-input',
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          'absolute top-[3px] h-[18px] w-[18px] rounded-full bg-white transition-[left]',
          checked ? 'left-[21px]' : 'left-[3px]',
        )}
      />
    </button>
  );
}

/* ───────────── Toasts ───────────── */

export type ToastKind = 'success' | 'error' | 'info';
type ToastItem = { id: number; kind: ToastKind; message: ReactNode; action?: { label: string; onClick: () => void } };
type ToastApi = {
  show: (message: ReactNode, opts?: { kind?: ToastKind; action?: ToastItem['action']; durationMs?: number }) => void;
  success: (message: ReactNode) => void;
  error: (message: ReactNode) => void;
};

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const show = useCallback<ToastApi['show']>(
    (message, opts) => {
      const id = ++seq.current;
      setItems((xs) => [...xs.slice(-3), { id, kind: opts?.kind ?? 'info', message, action: opts?.action }]);
      const ms = opts?.durationMs ?? (opts?.action ? 0 : 4500);
      if (ms > 0) window.setTimeout(() => dismiss(id), ms);
    },
    [dismiss],
  );
  const api = useMemo<ToastApi>(
    () => ({ show, success: (m) => show(m, { kind: 'success' }), error: (m) => show(m, { kind: 'error' }) }),
    [show],
  );
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(16px+env(safe-area-inset-bottom))] z-[100] flex flex-col items-center gap-[8px] px-[16px] max-md:bottom-[calc(84px+env(safe-area-inset-bottom))]"
      >
        {items.map((t) => (
          <div
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto flex max-w-[480px] items-center gap-[10px] rounded-[12px] bg-navy px-[16px] py-[12px] text-[14px] text-white shadow-[0_8px_24px_rgba(27,35,64,.25)]"
          >
            <span className={cx('flex', t.kind === 'success' ? 'text-[#7fd3b9]' : t.kind === 'error' ? 'text-pink-300' : 'text-mist')}>
              {t.kind === 'error' ? <IconAlert size={18} /> : <IconCheck size={18} />}
            </span>
            <span className="flex-1">{t.message}</span>
            {t.action ? (
              <button
                type="button"
                className="border-0 bg-transparent p-0 text-[13px] font-semibold text-pink-300"
                onClick={() => {
                  t.action?.onClick();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            ) : null}
            <button type="button" aria-label="Dismiss" className="flex border-0 bg-transparent p-0 text-mist" onClick={() => dismiss(t.id)}>
              <IconClose size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}

/* ───────────── Dialog ───────────── */

/**
 * Modal dialog on the native <dialog> element (focus trap, Esc and inert background
 * come from the platform).
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={cx(
        'm-auto w-[calc(100%-32px)] max-w-[480px] rounded-[16px] border border-line bg-white p-0 text-navy backdrop:bg-[rgba(27,35,64,.58)]',
        className,
      )}
    >
      {open ? (
        <div className="p-[24px]">
          <h2 id={titleId} className="m-0 text-[18px] font-bold">
            {title}
          </h2>
          {description ? (
            <div id={descId} className="vf-muted mt-[6px] text-[14px] leading-[22px]">
              {description}
            </div>
          ) : null}
          {children ? <div className="mt-[16px]">{children}</div> : null}
          {footer ? <div className="mt-[20px] flex flex-wrap justify-end gap-[8px]">{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}

/** Confirmation dialog for destructive / irreversible row actions. */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  danger,
  busy,
  children,
  confirmDisabled,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  confirmDisabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="dark"
            className={danger ? 'border-danger! bg-danger!' : undefined}
            onClick={onConfirm}
            loading={busy}
            disabled={confirmDisabled}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

/* ───────────── Accordion item ───────────── */

export function Disclosure({
  summary,
  children,
  defaultOpen = false,
  className,
  summaryClassName,
  icon,
}: {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  summaryClassName?: string;
  icon?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className={className}>
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className={cx('flex w-full items-center justify-between gap-[12px] border-0 bg-transparent p-0 text-left font-[inherit] text-[inherit]', summaryClassName)}
        >
          <span>{summary}</span>
          <span className={cx('flex flex-none transition-transform', open && 'rotate-180')}>{icon}</span>
        </button>
      </h3>
      <div id={id} hidden={!open}>
        {children}
      </div>
    </div>
  );
}

/* ───────────── Copy helper ───────────── */

export function useCopy() {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      return true;
    } catch {
      return false;
    }
  }, []);
  return { copied, copy };
}
