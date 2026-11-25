/**
 * Single source of truth for brand, contact details and cross-app URLs.
 *
 * Values the owner has not supplied yet are kept as the bracketed placeholder from the
 * design (e.g. "[SUPPORT PHONE]") so they are visibly flagged in the UI. Every one is listed
 * in docs/PLACEHOLDERS.md and can be set through the NEXT_PUBLIC_* variables below.
 */

/** Returns the env value when set, otherwise the visible design placeholder. */
export function placeholder(token: string, value: string | undefined): string {
  return value && value.trim() !== '' ? value : token;
}

/** True when a value is still an unresolved design placeholder like "[DATE]". */
export function isPlaceholder(value: string): boolean {
  return /^\[[A-Z][^\]]*\]$/.test(value.trim());
}

export const brand = {
  name: 'VerseFloo',
  logoLetter: 'V',
  domain: 'versefloo.com',
  appDomain: 'app.versefloo.com',
  supportEmail: 'support@versefloo.com',
  tagline: 'Bible scriptures and worship lyrics on your church screen, automatically.',
  /** Legal entity shown in the footer and legal pages. */
  companyName: placeholder('[COMPANY NAME]', process.env.NEXT_PUBLIC_COMPANY_NAME),
  supportPhone: placeholder('[SUPPORT PHONE]', process.env.NEXT_PUBLIC_SUPPORT_PHONE),
  helpCentreUrl: placeholder('[HELP CENTRE LINK]', process.env.NEXT_PUBLIC_HELP_CENTRE_URL),
  copyrightYear: 2026,
} as const;

/** Cross-app URLs. Never hardcode another app's origin; always read it from here. */
export const urls = {
  site: (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
  app: (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3001').replace(/\/$/, ''),
  /** Backend API base. Empty means "no backend configured". */
  api: (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/$/, ''),
} as const;

export const siteLinks = {
  privacy: `${urls.site}/privacy`,
  terms: `${urls.site}/terms`,
  refund: `${urls.site}/refund`,
} as const;

export const appLinks = {
  signIn: `${urls.app}/sign-in`,
  /** Sign-up starts at sign-in with intent=trial; the email code flow creates the account. */
  startTrial: `${urls.app}/sign-in?intent=trial`,
  startTrialWithPlan: (plan: string) => `${urls.app}/sign-in?intent=trial&plan=${encodeURIComponent(plan)}`,
} as const;

/** NEXT_PUBLIC_USE_MOCKS=true selects the mock service adapters. */
export const useMocks = process.env.NEXT_PUBLIC_USE_MOCKS === 'true';

export const pricing = {
  currency: 'USD',
  trial: { days: 7, hours: 1, bibleVersions: 1 },
} as const;

export type PlanId = 'starter' | 'growth' | 'ministry';

/**
 * Plan catalogue as shown in the design. Prices that the design leaves as "[YOUR PRICE]"
 * stay flagged until set (env or admin "Plans and pricing").
 */
export const plans: ReadonlyArray<{
  id: PlanId;
  name: string;
  monthly: string;
  annual: string;
  hours: number;
  features: readonly string[];
  popular?: boolean;
}> = [
  {
    id: 'starter',
    name: 'Starter',
    monthly: placeholder('$29.99', process.env.NEXT_PUBLIC_PRICE_STARTER_MONTHLY),
    annual: placeholder('[YOUR PRICE]', process.env.NEXT_PUBLIC_PRICE_STARTER_ANNUAL),
    hours: 12,
    features: ['12 talk hours each month', '5 Bible versions', 'Unlimited songs from the shared library', 'One active device'],
  },
  {
    id: 'growth',
    name: 'Growth',
    monthly: placeholder('[YOUR PRICE]', process.env.NEXT_PUBLIC_PRICE_GROWTH_MONTHLY),
    annual: placeholder('[YOUR PRICE]', process.env.NEXT_PUBLIC_PRICE_GROWTH_ANNUAL),
    hours: 30,
    popular: true,
    features: ['30 talk hours each month', '15 Bible versions', 'Unlimited songs from the shared library', 'One active device'],
  },
  {
    id: 'ministry',
    name: 'Ministry',
    monthly: placeholder('[YOUR PRICE]', process.env.NEXT_PUBLIC_PRICE_MINISTRY_MONTHLY),
    annual: placeholder('[YOUR PRICE]', process.env.NEXT_PUBLIC_PRICE_MINISTRY_ANNUAL),
    hours: 80,
    features: ['80 talk hours each month (fair use)', 'All available Bible versions', 'Unlimited songs from the shared library', 'One active device'],
  },
];
