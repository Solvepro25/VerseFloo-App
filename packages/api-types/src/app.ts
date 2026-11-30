/**
 * Contract for the customer app (app.versefloo.com). Every schema here is documented with its
 * endpoint in docs/BACKEND.md. Auth is an httpOnly session cookie set by the API.
 */
import { z } from 'zod';
import { Email } from './common';

export const PlanId = z.enum(['starter', 'growth', 'ministry']);
export type PlanId = z.infer<typeof PlanId>;
export const Billing = z.enum(['monthly', 'annual']);
export type Billing = z.infer<typeof Billing>;

/* ───────────── Auth (email + 6-digit code, no password) ───────────── */

export const SendCodeRequest = z.object({
  email: Email,
  intent: z.enum(['signin', 'trial', 'switch-device', 'delete-data']).default('signin'),
  plan: PlanId.optional(),
});
export type SendCodeRequest = z.input<typeof SendCodeRequest>;
export const SendCodeResponse = z.object({ sentTo: z.string(), resendInSeconds: z.number().int() });
export type SendCodeResponse = z.infer<typeof SendCodeResponse>;

export const OtpCode = z.string().regex(/^\d{6}$/, 'Enter the 6-digit code');
export const VerifyCodeRequest = z.object({
  email: Email,
  code: OtpCode,
  /** 'trial' verifies a signup (creates the account); anything else signs in. */
  intent: z.enum(['signin', 'trial']).optional(),
  deviceId: z.string().optional(),
  deviceLabel: z.string().optional(),
});
export type VerifyCodeRequest = z.infer<typeof VerifyCodeRequest>;
/** Where the client goes after a successful verification. Sets the session cookie. */
export const VerifyCodeResponse = z.object({
  next: z.enum(['setup', 'console', 'switch-device', 'terms-update', 'trial-started']),
});
export type VerifyCodeResponse = z.infer<typeof VerifyCodeResponse>;

/* ───────────── Account ───────────── */

export const AudienceTheme = z.enum(['classic', 'light', 'high-contrast']);
export type AudienceTheme = z.infer<typeof AudienceTheme>;

export const AccountDetails = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(120),
  email: Email,
  city: z.string().trim().min(1, 'Enter your city').max(80),
  country: z.string().min(1, 'Choose a country'),
  language: z.string().min(1),
  defaultVersion: z.string().min(1),
  licenceNumber: z.string().trim().max(60).optional().or(z.literal('')),
});
export type AccountDetails = z.infer<typeof AccountDetails>;

export const SetupRequest = AccountDetails.extend({
  acceptTerms: z.literal(true, { error: 'Please accept the Terms of Service and Privacy Policy' }),
});
export type SetupRequest = z.infer<typeof SetupRequest>;

export const Account = AccountDetails.extend({
  id: z.string(),
  initials: z.string(),
  reference: z.string(),
  theme: AudienceTheme,
  microphoneId: z.string().optional(),
});
export type Account = z.infer<typeof Account>;

export const SettingsUpdate = AccountDetails.extend({ theme: AudienceTheme, microphoneId: z.string().optional() });
export type SettingsUpdate = z.infer<typeof SettingsUpdate>;

export const SubscriptionStatus = z.enum(['trialing', 'trial-ended', 'active', 'grace', 'expired', 'paused']);
export type SubscriptionStatus = z.infer<typeof SubscriptionStatus>;

export const Subscription = z.object({
  status: SubscriptionStatus,
  plan: PlanId.nullable(),
  billing: Billing,
  hoursUsed: z.number(),
  hoursIncluded: z.number(),
  versionsIncluded: z.number().int(),
  versionsInUse: z.number().int(),
  trialEndsAt: z.string().nullable(),
  trialDaysLeft: z.number().int().nullable(),
  renewsAt: z.string().nullable(),
  graceUntil: z.string().nullable(),
  cycleResetsAt: z.string().nullable(),
  paymentMethod: z.string().nullable(),
  autoRenew: z.boolean(),
  price: z.string().nullable(),
});
export type Subscription = z.infer<typeof Subscription>;

export const Device = z.object({
  label: z.string(),
  registered: z.boolean(),
  lastActive: z.string(),
});
export const DeviceState = z.object({
  current: Device,
  thisDevice: Device.nullable(),
  switchesLeft: z.number().int(),
  switchesPerYear: z.number().int(),
  nextSwitchAt: z.string().nullable(),
  canSwitchNow: z.boolean(),
  emergency: z.object({ requestedAt: z.string(), readyInMinutes: z.number().int() }).nullable(),
});
export type DeviceState = z.infer<typeof DeviceState>;

export const SwitchDeviceRequest = z.object({ code: OtpCode });

export const TermsStatus = z.object({
  version: z.string(),
  effectiveAt: z.string(),
  changes: z.array(z.string()),
  mustAccept: z.boolean(),
});
export type TermsStatus = z.infer<typeof TermsStatus>;

export const DataExport = z.object({
  status: z.enum(['none', 'pending', 'ready']),
  downloadUrl: z.string().nullable(),
  expiresInDays: z.number().int().nullable(),
});
export type DataExport = z.infer<typeof DataExport>;
export const DeleteDataRequest = z.object({ code: OtpCode, confirm: z.literal(true) });

/* ───────────── Plans, checkout, billing ───────────── */

/** GET /v1/public/plans. Prices come only from the database; null means "not available yet". */
export const Plan = z.object({
  id: PlanId,
  name: z.string(),
  monthlyPrice: z.string().nullable(),
  annualPrice: z.string().nullable(),
  monthlyAmountMinor: z.number().int().nullable().optional(),
  annualAmountMinor: z.number().int().nullable().optional(),
  currency: z.string().optional(),
  available: z.object({ monthly: z.boolean(), annual: z.boolean() }).optional(),
  hours: z.number(),
  versions: z.union([z.number().int(), z.literal('all')]),
  features: z.array(z.string()),
  popular: z.boolean().optional(),
  annualMonthsFree: z.number().int().optional(),
});
export type Plan = z.infer<typeof Plan>;

export const CheckoutRequest = z.object({ plan: PlanId, billing: Billing });
export type CheckoutRequest = z.infer<typeof CheckoutRequest>;
/** Paystack hand-off. The client redirects to authorizationUrl (Google Pay via Paystack). */
export const CheckoutResponse = z.object({ reference: z.string(), authorizationUrl: z.string().url() });
export type CheckoutResponse = z.infer<typeof CheckoutResponse>;

export const PaymentStatus = z.object({
  reference: z.string(),
  status: z.enum(['pending', 'success', 'failed']),
  planLabel: z.string(),
  amount: z.string(),
  nextRenewal: z.string().nullable(),
});
export type PaymentStatus = z.infer<typeof PaymentStatus>;

export const Receipt = z.object({
  id: z.string(),
  date: z.string(),
  plan: z.string(),
  amount: z.string(),
  status: z.enum(['paid', 'refunded', 'failed', 'pending']),
  number: z.string().optional(),
  downloadUrl: z.string().nullable(),
});
export type Receipt = z.infer<typeof Receipt>;

/* ───────────── Library ───────────── */

export const SongRights = z.enum(['public-domain', 'licensed', 'community', 'in-review']);
export type SongRights = z.infer<typeof SongRights>;

export const SongSummary = z.object({
  id: z.string(),
  title: z.string(),
  author: z.string(),
  /** Attribution (songwriter, copyright owner...). Plain text, never HTML; not legal permission. */
  credits: z.string().nullable().optional(),
  language: z.string(),
  rights: SongRights,
  usedBy: z.number().int(),
  inSet: z.boolean(),
  mine: z.boolean(),
});
export type SongSummary = z.infer<typeof SongSummary>;
export const Song = SongSummary.extend({
  stanzas: z.array(z.string()),
  stanzaLabels: z.array(z.string()).optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'removed']).optional(),
  displayCredits: z.boolean().optional(),
  permissionSource: z.string().nullable().optional(),
  canEdit: z.boolean().optional(),
});
export type Song = z.infer<typeof Song>;

export const SongQuery = z.object({
  q: z.string().optional(),
  rights: z.enum(['all', 'public-domain', 'licensed', 'community']).default('all'),
  page: z.number().int().min(1).default(1),
});
export type SongQuery = z.infer<typeof SongQuery>;
export const SongSearchResult = z.object({ items: z.array(SongSummary), total: z.number().int(), catalogueSize: z.number().int() });
export type SongSearchResult = z.infer<typeof SongSearchResult>;

export const CREDITS_MAX = 300;
export const SongSubmission = z.object({
  title: z.string().trim().min(1, 'Enter the song title').max(160),
  author: z.string().trim().min(1, 'Enter the author').max(160),
  language: z.string().trim().min(1, 'Enter the language'),
  lyrics: z.string().trim().min(10, 'Paste the lyrics'),
  /** Optional attribution, kept separate from the author and from the rights declaration. */
  credits: z.string().trim().max(CREDITS_MAX, 'Credits must be 300 characters or fewer').optional(),
  rightsConfirmed: z.literal(true, { error: 'Confirm you have the right to share these lyrics' }),
  permissionSource: z.string().trim().max(1000).optional(),
});
export type SongSubmission = z.infer<typeof SongSubmission>;

export const Contribution = z.object({
  id: z.string(),
  title: z.string(),
  author: z.string().optional(),
  credits: z.string().nullable().optional(),
  submittedAt: z.string().optional(),
  language: z.string(),
  status: z.enum(['in-review', 'approved', 'rejected']),
  note: z.string(),
});
export type Contribution = z.infer<typeof Contribution>;

export const SongReport = z.object({
  reason: z.enum(['wrong-lyrics', 'rights-removal', 'inappropriate']),
  details: z.string().trim().max(2000).optional(),
});
export type SongReport = z.infer<typeof SongReport>;

export const BibleVersion = z.object({
  code: z.string(),
  name: z.string(),
  language: z.string(),
  rights: z.enum(['public-domain', 'licensed']),
  copyright: z.string(),
  state: z.enum(['default', 'in-use', 'available', 'locked']),
  requiredPlan: z.string().nullable(),
});
export type BibleVersion = z.infer<typeof BibleVersion>;

export const Verse = z.object({ reference: z.string(), version: z.string(), versionName: z.string().optional(), copyright: z.string().optional(), text: z.string(), verified: z.boolean() });
export type Verse = z.infer<typeof Verse>;

export const ServiceSummary = z.object({
  id: z.string(),
  day: z.string(),
  time: z.string(),
  length: z.string(),
  hours: z.number(),
  scriptures: z.number().int(),
  songs: z.number().int(),
});
export type ServiceSummary = z.infer<typeof ServiceSummary>;
export const ServiceItem = z.object({ label: z.string(), time: z.string() });
export const ServiceStats = z.object({
  hoursUsed: z.number(),
  hoursIncluded: z.number(),
  resetsAt: z.string(),
  services: z.number().int(),
  itemsShown: z.number().int(),
});
export type ServiceStats = z.infer<typeof ServiceStats>;

/* ───────────── Live console ───────────── */

export const VerseSuggestion = z.object({
  id: z.string(),
  reference: z.string(),
  confidence: z.number().min(0).max(1),
  quote: z.string().nullable(),
});
export type VerseSuggestion = z.infer<typeof VerseSuggestion>;

export const SongFollow = z.object({
  songId: z.string(),
  title: z.string(),
  credit: z.string(),
  confidence: z.number(),
  stanzas: z.array(z.string()),
  current: z.number().int(),
});
export type SongFollow = z.infer<typeof SongFollow>;

/** Pipeline health shown as console warnings (design 46). */
export const ConsoleStatus = z.object({
  usingBackupSpeech: z.boolean(),
  bibleSourceUnavailable: z.boolean(),
  paraphrasePaused: z.boolean(),
  speechSupportedForLanguage: z.boolean(),
});
export type ConsoleStatus = z.infer<typeof ConsoleStatus>;

export const AudienceLink = z.object({ code: z.string(), url: z.string().url(), wsUrl: z.string().optional() });
export type AudienceLink = z.infer<typeof AudienceLink>;

/** What the projector shows. Sent over the audience transport (BroadcastChannel locally, realtime in production). */
export const AudienceMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('scripture'), text: z.string(), reference: z.string(), version: z.string(), versionName: z.string(), copyright: z.string() }),
  z.object({ type: z.literal('lyrics'), song: z.string(), stanzaLabel: z.string(), lines: z.array(z.string()), credits: z.string().optional() }),
  z.object({ type: z.literal('waiting') }),
  z.object({ type: z.literal('theme'), theme: AudienceTheme }),
  /** Sent every few seconds by each open projector view so the console can show "connected". */
  z.object({ type: z.literal('presence'), screenId: z.string() }),
  /** Sent by a projector when it opens, asking the console to re-send what is on screen. */
  z.object({ type: z.literal('sync-request') }),
]);
export type AudienceMessage = z.infer<typeof AudienceMessage>;
