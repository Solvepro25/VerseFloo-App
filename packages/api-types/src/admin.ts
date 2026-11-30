/**
 * Contract for the admin console (admin.versefloo.com). Staff authenticate with email +
 * password + TOTP; the API sets an httpOnly staff session cookie. See docs/BACKEND.md.
 */
import { z } from 'zod';
import { Email } from './common';

export const StaffRole = z.enum(['super', 'support']);
export type StaffRole = z.infer<typeof StaffRole>;

export const Staff = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  initials: z.string(),
  role: StaffRole,
  twoFactor: z.enum(['enabled', 'pending']),
  lastActive: z.string(),
  status: z.enum(['active', 'disabled', 'invited']).optional(),
});
export type Staff = z.infer<typeof Staff>;

/* ───────────── Auth ───────────── */

export const TotpCode = z.string().transform((s) => s.replace(/\s+/g, '')).pipe(z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator'));
/** The code is required once an authenticator is set up; on the very first sign-in it is left empty and enrolment follows. */
export const AdminLoginRequest = z.object({ email: Email, password: z.string().min(1, 'Enter your password'), code: z.union([z.literal(''), TotpCode]).optional() });
export type AdminLoginRequest = z.input<typeof AdminLoginRequest>;
export const RecoveryLoginRequest = z.object({
  email: Email,
  recoveryCode: z.string().trim().regex(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/i, 'Recovery codes look like A7K2-9QX4'),
});
export type RecoveryLoginRequest = z.infer<typeof RecoveryLoginRequest>;
export const TotpSetup = z.object({ otpauthUrl: z.string(), recoveryCodes: z.array(z.string()) });
export type TotpSetup = z.infer<typeof TotpSetup>;
export const AdminSession = z.object({ staff: Staff, needsTotpSetup: z.boolean() });
export type AdminSession = z.infer<typeof AdminSession>;

/* ───────────── Overview ───────────── */

export const Kpi = z.object({ label: z.string(), value: z.string(), note: z.string(), tone: z.enum(['good', 'neutral', 'warn', 'bad']) });
export type Kpi = z.infer<typeof Kpi>;
export const Overview = z.object({
  kpis: z.array(Kpi),
  revenueWeekly: z.array(z.number()),
  tiers: z.array(z.object({ name: z.string(), count: z.number(), label: z.string() })),
  attention: z.array(z.object({ tone: z.enum(['warn', 'bad']), text: z.string(), href: z.string(), action: z.string() })),
});
export type Overview = z.infer<typeof Overview>;

/* ───────────── Customers ───────────── */

export const CustomerStatus = z.enum(['trial', 'active', 'expired', 'suspended']);
export const Customer = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  location: z.string(),
  plan: z.string(),
  status: CustomerStatus,
  hoursUsed: z.number(),
  hoursIncluded: z.number(),
  lastActive: z.string(),
  renews: z.string(),
  device: z.string(),
  switchesLastYear: z.number().int(),
});
export type Customer = z.infer<typeof Customer>;
export const CustomerList = z.object({ items: z.array(Customer), total: z.number().int() });
export type CustomerList = z.infer<typeof CustomerList>;

export const CustomerAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('reset-device') }),
  z.object({ type: z.literal('extend'), days: z.number().int().min(1).max(365) }),
  z.object({ type: z.literal('grant-hours'), hours: z.number().min(0.5).max(500) }),
  z.object({ type: z.literal('grant-trial'), days: z.number().int().min(1).max(60) }),
  z.object({ type: z.literal('end-trial') }),
  z.object({ type: z.literal('suspend'), reason: z.string().trim().min(5) }),
]);
export type CustomerAction = z.infer<typeof CustomerAction>;

/* ───────────── Payments ───────────── */

export const PaymentStatusAdmin = z.enum(['verified', 'failed', 'pending', 'refunded']);
export const AdminPayment = z.object({
  reference: z.string(),
  customer: z.string(),
  plan: z.string(),
  amount: z.string(),
  status: PaymentStatusAdmin,
  date: z.string(),
  paystackRef: z.string(),
});
export type AdminPayment = z.infer<typeof AdminPayment>;
export const PaymentList = z.object({ items: z.array(AdminPayment), kpis: z.array(Kpi) });
export type PaymentList = z.infer<typeof PaymentList>;
export const PaymentOverrideRequest = z.object({
  reference: z.string(),
  reason: z.string().trim().min(10, 'Write a reason of at least 10 characters'),
  checkedInPaystack: z.literal(true, { error: 'Confirm you checked the payment in Paystack' }),
});
export type PaymentOverrideRequest = z.infer<typeof PaymentOverrideRequest>;

/* ───────────── Plans, coverage, content ───────────── */

/** Prices are major-unit strings edited in admin ("" = no price: the plan cannot be bought). */
export const PlanConfig = z.object({
  id: z.string(),
  name: z.string(),
  active: z.boolean(),
  hours: z.string(),
  versions: z.string(),
  monthly: z.string(),
  annual: z.string(),
  currency: z.string(),
  published: z.boolean().optional(),
  effectiveFrom: z.string().optional(),
  monthlyEffectiveFrom: z.string().nullable().optional(),
  annualEffectiveFrom: z.string().nullable().optional(),
  scheduled: z
    .object({ monthly: z.object({ amount: z.string(), effectiveFrom: z.string() }).nullable(), annual: z.object({ amount: z.string(), effectiveFrom: z.string() }).nullable() })
    .optional(),
  suggestedAnnual: z.string().nullable().optional(),
  features: z.array(z.string()).optional(),
  popular: z.boolean().optional(),
});
export const PricingHistoryEntry = z.object({ id: z.string(), at: z.string(), plan: z.string().nullable(), change: z.string(), before: z.unknown(), after: z.unknown(), effectiveFrom: z.string().nullable(), admin: z.string() });
export type PricingHistoryEntry = z.infer<typeof PricingHistoryEntry>;
export const PricingSettings = z.object({
  plans: z.array(PlanConfig),
  billing: z.object({ annualMonthsFree: z.string(), reminders: z.string(), graceDays: z.string() }),
  devices: z.object({ daysBetweenSwitches: z.string(), switchesPerYear: z.string(), emergencyDelayHours: z.string() }),
  trial: z.object({ enabled: z.boolean(), days: z.string(), hours: z.string(), versions: z.string(), startsPerDay: z.string() }),
});
export type PricingSettings = z.infer<typeof PricingSettings>;

export const CoverageRights = z.enum(['public-domain', 'recorded', 'missing']);
export const Coverage = z.object({
  tiers: z.array(z.object({ id: z.string(), name: z.string(), hours: z.string(), versionsAllowed: z.string() })),
  versions: z.array(z.object({ code: z.string(), name: z.string(), rights: CoverageRights, enabled: z.record(z.string(), z.boolean()) })),
});
export type Coverage = z.infer<typeof Coverage>;

export const Translation = z.object({
  code: z.string(),
  name: z.string(),
  source: z.enum(['local', 'api', 'none']),
  rights: CoverageRights,
  imported: z.string(),
  state: z.enum(['default', 'on', 'off']),
});
export type Translation = z.infer<typeof Translation>;

export const SongReview = z.object({
  id: z.string(),
  title: z.string(),
  author: z.string().optional(),
  /** Attribution entered by the contributor. Credits are not permission. */
  credits: z.string().nullable().optional(),
  language: z.string(),
  submittedBy: z.string(),
  contributorEmail: z.string().nullable().optional(),
  submittedAt: z.string(),
  reports: z.number().int(),
  takedowns: z.number().int().optional(),
  status: z.enum(['pending', 'reported', 'approved', 'rejected', 'removed']),
  rightsDeclared: z.boolean().optional(),
  rightsStatement: z.string().nullable().optional(),
  permissionSource: z.string().nullable().optional(),
  rights: z.enum(['public-domain', 'licensed', 'community']).optional(),
  revision: z.number().int().optional(),
  canApprove: z.boolean().optional(),
  lyrics: z.string(),
  checks: z.array(z.object({ label: z.string(), ok: z.boolean() })),
});
export type SongReview = z.infer<typeof SongReview>;

export const Takedown = z.object({
  id: z.string(),
  song: z.string(),
  language: z.string(),
  requester: z.string(),
  requesterEmail: z.string(),
  status: z.enum(['open', 'removed', 'rejected']),
  received: z.string(),
  summary: z.string(),
  request: z.string(),
  checks: z.array(z.object({ label: z.string(), ok: z.boolean() })),
});
export type Takedown = z.infer<typeof Takedown>;

export const ProviderSlot = z.object({
  enabled: z.boolean(),
  health: z.enum(['healthy', 'degraded', 'down', 'unknown']),
  primary: z.string(),
  fallback: z.string(),
  modelId: z.string(),
  fallbackModelId: z.string().optional(),
  keyLast4: z.string().nullable().optional(),
  keySource: z.string().optional(),
});
export const ProviderSettings = z.object({
  speech: ProviderSlot,
  reasoning: ProviderSlot,
  thresholds: z.object({ autoShow: z.number(), suggest: z.number(), songLock: z.number(), failoverLatencyMs: z.number().optional(), reasoningBudgetPerHour: z.number().optional() }),
  usage: z.array(z.object({ service: z.string(), calls: z.string(), errors: z.string() })),
  options: z.object({ speech: z.array(z.string()), reasoning: z.array(z.string()) }),
});
export type ProviderSettings = z.infer<typeof ProviderSettings>;

export const SupportMessage = z.object({ id: z.string(), name: z.string(), email: z.string(), message: z.string(), status: z.enum(['new', 'handled']), received: z.string(), receivedAt: z.string() });
export type SupportMessage = z.infer<typeof SupportMessage>;

export const LanguageRow = z.object({
  name: z.string(),
  code: z.string().optional(),
  isDefault: z.boolean(),
  gemini: z.enum(['listed', 'unverified', 'not-listed']),
  deepgram: z.enum(['listed', 'unverified', 'not-listed']),
  test: z.enum(['passed', 'failed', 'not-run']),
  enabled: z.boolean(),
});
export type LanguageRow = z.infer<typeof LanguageRow>;

export const SeoSettings = z.object({
  title: z.string().max(60, 'Keep the title under 60 characters'),
  description: z.string().max(160, 'Keep the description under 160 characters'),
  canonical: z.string().url('Enter a full URL'),
  verificationTag: z.string(),
  analyticsId: z.string(),
  indexable: z.boolean(),
});
export type SeoSettings = z.infer<typeof SeoSettings>;

export const LegalSlug = z.enum(['privacy', 'terms', 'refund']);
export type LegalSlug = z.infer<typeof LegalSlug>;
export const LegalDraft = z.object({
  slug: LegalSlug,
  title: z.string(),
  draftVersion: z.number().int(),
  body: z.string(),
  versions: z.array(z.object({ label: z.string(), date: z.string(), state: z.enum(['published', 'draft', 'old']) })),
  emailUsers: z.boolean(),
  askToAccept: z.boolean(),
  effectiveDate: z.string(),
});
export type LegalDraft = z.infer<typeof LegalDraft>;

export const Health = z.object({
  services: z.array(z.object({ name: z.string(), state: z.enum(['healthy', 'degraded', 'down']), detail: z.string() })),
  latency: z.object({ scripture: z.array(z.number()), lyrics: z.array(z.number()) }),
  errors: z.array(z.object({ id: z.string().optional(), time: z.string(), error: z.string(), state: z.enum(['retried', 'open', 'resolved']) })),
});
export type Health = z.infer<typeof Health>;

export const BibleSource = z.object({
  code: z.string(),
  provider: z.string(),
  translationId: z.string(),
  cachePolicy: z.string(),
  refreshLimit: z.string(),
  attribution: z.string(),
  tests: z.array(z.object({ passage: z.string(), result: z.enum(['passed', 'failed']), ms: z.number() })),
  usage: z.object({ calls: z.number(), limit: z.number() }),
  checklist: z.array(z.object({ label: z.string(), ok: z.boolean() })),
});
export type BibleSource = z.infer<typeof BibleSource>;

export const AuditEntry = z.object({ id: z.string(), time: z.string(), admin: z.string(), action: z.string(), target: z.string(), change: z.string(), ip: z.string() });
export type AuditEntry = z.infer<typeof AuditEntry>;
