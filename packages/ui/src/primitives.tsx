import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  CSSProperties,
  HTMLAttributes,
  ReactNode,
} from 'react';
import { brand } from '@versefloo/config';

/** Tiny className joiner (no dependency needed). */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/* ───────────── Logo ───────────── */

export function LogoMark({ size = 34, className }: { size?: number; className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cx('flex flex-none items-center justify-center rounded-[10px] bg-maroon font-bold text-white', className)}
      style={{ width: size, height: size }}
    >
      {brand.logoLetter}
    </div>
  );
}

export function Logo({
  tone = 'dark',
  showName = true,
  className,
  nameClassName,
}: {
  tone?: 'dark' | 'light';
  showName?: boolean;
  className?: string;
  nameClassName?: string;
}) {
  return (
    <div className={cx('flex items-center gap-[10px]', className)}>
      <LogoMark />
      {showName ? (
        <span className={cx('text-[18px] font-bold', tone === 'light' && 'text-white', nameClassName)}>{brand.name}</span>
      ) : (
        <span className="sr-only">{brand.name}</span>
      )}
    </div>
  );
}

/* ───────────── Button ───────────── */

export type ButtonVariant = 'outline' | 'dark' | 'light' | 'danger' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'xl';

const variantClass: Record<ButtonVariant, string> = {
  outline: '',
  dark: 'vf-btn-dark',
  light: 'border-white! bg-white! text-navy!',
  danger: 'text-danger!',
  ghost: 'border-transparent! bg-transparent!',
};
/** sm 34px · md 40px (design default) · lg 48px/12px radius/15px · xl 52px/12px radius/15px */
const sizeClass: Record<ButtonSize, string> = {
  sm: 'h-[34px]',
  md: '',
  lg: 'h-[48px] rounded-[12px] px-[24px] text-[15px]',
  xl: 'h-[52px] rounded-[12px] px-[24px] text-[15px]',
};

export function buttonClass(variant: ButtonVariant = 'outline', size: ButtonSize = 'md', block = false, className?: string) {
  return cx('vf-btn', variantClass[variant], sizeClass[size], block && 'w-full', className);
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  loading?: boolean;
};

export function Button({ variant, size, block, loading, className, children, type = 'button', disabled, ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClass(variant, size, block, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {children}
    </button>
  );
}

export type ButtonLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
};

/** An <a> styled as a button (for cross-app links; use next/link inside an app for internal routes). */
export function ButtonLink({ variant, size, block, className, ...rest }: ButtonLinkProps) {
  return <a className={buttonClass(variant, size, block, className)} {...rest} />;
}

/** The maroon text link used throughout the design ("Upgrade plan", "Show again", "View"). */
export const textLinkClass = 'text-[13px] font-semibold text-maroon no-underline hover:underline';

/* ───────────── Pill ───────────── */

export type Tone = 'green' | 'amber' | 'red' | 'rose' | 'blue' | 'neutral' | 'navy';
export const toneClass: Record<Tone, string> = {
  green: 'bg-green-bg text-green-fg',
  amber: 'bg-amber-bg text-amber-fg',
  red: 'bg-red-bg text-red-fg',
  rose: 'bg-rose-bg text-rose-fg',
  blue: 'bg-blue-bg text-blue-fg',
  neutral: 'bg-active text-muted-2',
  navy: 'bg-navy text-white',
};

export function Pill({ tone = 'neutral', className, ...rest }: HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) {
  return <span className={cx('vf-pill', toneClass[tone], className)} {...rest} />;
}

/** Status pill with the green dot ("Audience screen connected"). */
export function StatusDot({ color = '#0B7A5E', className }: { color?: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx('inline-block h-[8px] w-[8px] flex-none rounded-full', className)}
      style={{ background: color }}
    />
  );
}

/* ───────────── Card & text ───────────── */

export function Card({ as: Tag = 'div', className, ...rest }: HTMLAttributes<HTMLElement> & { as?: 'div' | 'section' | 'article' | 'aside' | 'li' | 'form' }) {
  return <Tag className={cx('vf-card', className)} {...rest} />;
}

export function Muted({ as: Tag = 'div', className, ...rest }: HTMLAttributes<HTMLElement> & { as?: 'div' | 'span' | 'p' }) {
  return <Tag className={cx('vf-muted', className)} {...rest} />;
}

export function Title({ as: Tag = 'span', className, ...rest }: HTMLAttributes<HTMLElement> & { as?: 'div' | 'span' | 'h2' | 'h3' }) {
  return <Tag className={cx('vf-title', className)} {...rest} />;
}

/** Page header used by every app/admin screen: h1 26px + 13px muted subtitle + actions. */
export function PageHeader({
  title,
  subtitle,
  actions,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('flex flex-wrap items-center gap-[12px]', className)}>
      <div className="min-w-0 flex-1">
        <h1 className="m-0 text-[26px] font-bold">{title}</h1>
        {subtitle ? <div className="vf-muted mt-[2px] text-[13px]">{subtitle}</div> : null}
      </div>
      {actions}
    </div>
  );
}

/* ───────────── Icon tile / avatar / progress ───────────── */

export function IconTile({
  tone = 'blue',
  size = 40,
  round = false,
  radius = 12,
  className,
  style,
  children,
}: {
  tone?: Tone | 'maroon' | 'deep' | 'soft';
  size?: number;
  round?: boolean;
  radius?: number;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const t =
    tone === 'maroon' ? 'bg-maroon text-white' : tone === 'deep' ? 'bg-deep text-white' : tone === 'soft' ? 'bg-active text-maroon' : toneClass[tone];
  return (
    <div
      aria-hidden="true"
      className={cx('flex flex-none items-center justify-center', t, className)}
      style={{ width: size, height: size, borderRadius: round ? '50%' : radius, ...style }}
    >
      {children}
    </div>
  );
}

export function Avatar({ initials, size = 40, bg = '#14284B', className }: { initials: string; size?: number; bg?: string; className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cx('flex flex-none items-center justify-center rounded-full text-[14px] font-semibold text-white', className)}
      style={{ width: size, height: size, background: bg }}
    >
      {initials}
    </div>
  );
}

export function Progress({
  value,
  height = 6,
  color = '#0B7A5E',
  track = '#E7E2DA',
  label,
  className,
}: {
  value: number;
  height?: number;
  color?: string;
  track?: string;
  label?: string;
  className?: string;
}) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={className}
      style={{ height, borderRadius: height / 2, background: track }}
    >
      <div style={{ width: `${pct}%`, height, borderRadius: height / 2, background: color }} />
    </div>
  );
}

/** Uppercase maroon eyebrow + 36px title + muted lead (landing section heads). */
export function SectionHead({
  eyebrow,
  title,
  lead,
  tone = 'light',
  className,
  id,
}: {
  eyebrow: string;
  title: ReactNode;
  lead?: ReactNode;
  tone?: 'light' | 'dark';
  className?: string;
  id?: string;
}) {
  return (
    // design: block height 190 (390) / 140 (820) / 110 (1280); title 26 / 30 / 36px
    <div className={cx('min-h-[190px] md:min-h-[140px] lg:min-h-[110px]', className)}>
      <div className={cx('mb-[8px] text-[13px] font-bold uppercase tracking-[.06em]', tone === 'dark' ? 'text-pink-300' : 'text-maroon')}>{eyebrow}</div>
      <h2 id={id} className={cx('m-0 text-[26px] font-bold leading-[1.2] md:text-[30px] lg:text-[36px]', tone === 'dark' ? 'text-white' : 'text-navy')}>
        {title}
      </h2>
      {lead ? <div className={cx('mt-[10px] text-[16px] leading-[24px]', tone === 'dark' ? 'text-mist' : 'text-muted')}>{lead}</div> : null}
    </div>
  );
}
