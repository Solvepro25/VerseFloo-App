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
  obs: `${urls.site}/obs`,
} as const;

export const appLinks = {
  signIn: `${urls.app}/sign-in`,
  /** Free trial starts at Set up (design 12: "Step 1 of 2 · Your details"), then the email code. */
  startTrial: `${urls.app}/setup`,
  startTrialWithPlan: (plan: string) => `${urls.app}/setup?plan=${encodeURIComponent(plan)}`,
} as const;

/**
 * API mode. "live" (the default) talks to the VerseFloo API. "mock" uses the demo adapters and is for
 * development and tests only: it never fakes payments, email, speech or Bible text.
 * NEXT_PUBLIC_USE_MOCKS=true is still accepted as an alias for mock mode.
 */
export const apiMode: 'live' | 'mock' = process.env.NEXT_PUBLIC_API_MODE === 'mock' || process.env.NEXT_PUBLIC_USE_MOCKS === 'true' ? 'mock' : 'live';
export const useMocks = apiMode === 'mock';

/** WebSocket base (wss://api.versefloo.com). Falls back to the API URL with ws(s)://. */
export const wsUrl = (process.env.NEXT_PUBLIC_WS_URL ?? process.env.NEXT_PUBLIC_REALTIME_URL ?? urls.api.replace(/^http/, 'ws')).replace(/\/$/, '');

export const contact = {
  support: brand.supportEmail,
  /** Transactional sender used by the API. Never shown as a reply address. */
  noReply: 'no-reply@versefloo.com',
} as const;

export const pricing = {
  trial: { days: 7, hours: 1, bibleVersions: 1, versionCode: 'KJV' },
} as const;

export type PlanId = 'starter' | 'growth' | 'ministry';

/**
 * Plan STRUCTURE only (names, allowances, features) used while the API is loading or unreachable.
 * There are deliberately no prices here: prices live in the database, are edited by Super Admins in
 * "Plans and pricing" and are read from GET /v1/public/plans. Without a published price a plan shows
 * "Price not available yet" and cannot be bought.
 */
export const planStructure: ReadonlyArray<{ id: PlanId; name: string; hours: number; versions: number | 'all'; features: readonly string[]; popular?: boolean }> = [
  { id: 'starter', name: 'Starter', hours: 12, versions: 5, features: ['12 talk hours each month', '5 Bible versions', 'Unlimited songs from the shared library', 'One active device'] },
  { id: 'growth', name: 'Growth', hours: 30, versions: 15, popular: true, features: ['30 talk hours each month', '15 Bible versions', 'Unlimited songs from the shared library', 'One active device'] },
  { id: 'ministry', name: 'Ministry', hours: 80, versions: 'all', features: ['80 talk hours each month (fair use)', 'All available Bible versions', 'Unlimited songs from the shared library', 'One active device'] },
];

/** Shown wherever a plan has no published price. */
export const PRICE_UNAVAILABLE = 'Price not available yet';
