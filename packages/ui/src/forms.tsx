import { Children, cloneElement, isValidElement, useId, type InputHTMLAttributes, type ReactElement, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cx } from './primitives';

/**
 * Design ".f" field: 12px muted label above its control.
 * The label is associated by id (not by wrapping) so a select's options or the error text never
 * leak into the control's accessible name; errors and hints are linked with aria-describedby.
 */
export function Field({
  label,
  error,
  hint,
  className,
  children,
  htmlFor,
}: {
  label: ReactNode;
  error?: string | undefined;
  hint?: ReactNode;
  className?: string;
  /** Use when the control already has its own id. */
  htmlFor?: string;
  children: ReactNode;
}) {
  const auto = useId();
  const only = Children.count(children) === 1 && isValidElement(children) ? (children as ReactElement<{ id?: string; 'aria-describedby'?: string }>) : null;
  const id = htmlFor ?? only?.props.id ?? auto;
  const descId = `${id}-desc`;
  const describedBy = error || hint ? descId : undefined;
  const control = only
    ? cloneElement(only, {
        id,
        'aria-describedby': [only.props['aria-describedby'], describedBy].filter(Boolean).join(' ') || undefined,
      })
    : children;
  return (
    <div className={cx('vf-field', className)}>
      <label htmlFor={id}>{label}</label>
      {control}
      {error ? (
        <span id={descId} className="vf-field-error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span id={descId} className="vf-muted mt-[4px] block">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

type WithRef<T, E> = T & { ref?: Ref<E>; invalid?: boolean };

export function Input({ invalid, className, ref, ...rest }: WithRef<InputHTMLAttributes<HTMLInputElement>, HTMLInputElement>) {
  return <input ref={ref} aria-invalid={invalid || undefined} className={className} {...rest} />;
}

export function Textarea({ invalid, className, ref, ...rest }: WithRef<TextareaHTMLAttributes<HTMLTextAreaElement>, HTMLTextAreaElement>) {
  return <textarea ref={ref} aria-invalid={invalid || undefined} className={className} {...rest} />;
}

export function Select({ invalid, className, ref, children, ...rest }: WithRef<SelectHTMLAttributes<HTMLSelectElement>, HTMLSelectElement>) {
  return (
    <select ref={ref} aria-invalid={invalid || undefined} className={className} {...rest}>
      {children}
    </select>
  );
}

/** Standalone search box (".f" input without a visible label). */
export function SearchInput({
  label,
  className,
  inputClassName,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: string; inputClassName?: string }) {
  return (
    <div className={cx('vf-field m-0', className)}>
      <input type="search" aria-label={label} className={cx('m-0! bg-white', inputClassName)} {...rest} />
    </div>
  );
}

/** Design checkbox row is a plain native checkbox styled with the accent colour. */
export function Checkbox({ label, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return (
    <label className={cx('flex cursor-pointer items-start gap-[10px] text-[14px]', className)}>
      <input type="checkbox" className="mt-[2px] h-[16px] w-[16px] flex-none accent-navy" {...rest} />
      <span>{label}</span>
    </label>
  );
}
