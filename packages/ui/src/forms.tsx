import type { InputHTMLAttributes, ReactNode, Ref, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { useId } from 'react';
import { cx } from './primitives';

/**
 * Design ".f" field: 12px muted label text wrapping its control.
 * Errors render under the control and are linked with aria-describedby.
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
  /** Pass when the child control is not a direct descendant (otherwise the wrapping <label> associates it). */
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <label className={cx('vf-field', className)} htmlFor={htmlFor}>
      {label}
      {children}
      {hint && !error ? <span className="vf-muted mt-[4px] block">{hint}</span> : null}
      {error ? (
        <span className="vf-field-error" role="alert">
          {error}
        </span>
      ) : null}
    </label>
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
  const id = useId();
  return (
    <label className={cx('vf-field m-0', className)} htmlFor={id}>
      <span className="sr-only">{label}</span>
      <input id={id} type="search" className={cx('m-0! bg-white', inputClassName)} {...rest} />
    </label>
  );
}

/** Design checkbox/toggle row is a plain native checkbox styled with accent colour. */
export function Checkbox({ label, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return (
    <label className={cx('flex cursor-pointer items-start gap-[10px] text-[14px]', className)}>
      <input type="checkbox" className="mt-[2px] h-[16px] w-[16px] flex-none accent-navy" {...rest} />
      <span>{label}</span>
    </label>
  );
}
