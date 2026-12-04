/**
 * Response/request contracts shared with the frontends (mirrors packages/api-types in the
 * monorepo, extended with the fields this API adds: credits, price availability, usage).
 */
import { z } from 'zod';

export const Email = z.string().trim().toLowerCase().min(1, 'Enter your email').email('Enter a valid email').max(254);
export const OtpCode = z.string().regex(/^\d{6}$/, 'Enter the 6-digit code');
export const PlanId = z.enum(['starter', 'growth', 'ministry']);
export const Billing = z.enum(['monthly', 'annual']);
export const AudienceTheme = z.enum(['classic', 'light', 'high-contrast']);

export const DeviceHint = z.object({
  deviceId: z.string().min(8).max(128).optional(),
  deviceLabel: z.string().max(60).optional(),
});

export const Plan = z.object({
  id: PlanId,
  name: z.string(),
  /** Formatted price, or null when no published price is in effect (show "not available"). */
  monthlyPrice: z.string().nullable(),
  annualPrice: z.string().nullable(),
  monthlyAmountMinor: z.number().int().nullable(),
  annualAmountMinor: z.number().int().nullable(),
  currency: z.string(),
  available: z.object({ monthly: z.boolean(), annual: z.boolean() }),
  hours: z.number(),
  versions: z.union([z.number().int(), z.literal('all')]),
  features: z.array(z.string()),
  popular: z.boolean(),
  annualMonthsFree: z.number().int(),
});

export const Account = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  city: z.string(),
  country: z.string(),
  language: z.string(),
  defaultVersion: z.string(),
  licenceNumber: z.string(),
  initials: z.string(),
  reference: z.string(),
  theme: AudienceTheme,
  microphoneId: z.string().optional(),
});

export const SubscriptionStatus = z.enum(['trialing', 'trial-ended', 'active', 'grace', 'expired', 'paused']);
export const Subscription = z.object({
  status: SubscriptionStatus,
  state: z.enum(['TRIAL', 'ACTIVE', 'GRACE', 'EXPIRED', 'PAUSED', 'CANCELLED_PENDING_END']),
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
  pendingPlan: PlanId.nullable(),
});

export const Device = z.object({ label: z.string(), registered: z.boolean(), lastActive: z.string() });
export const DeviceState = z.object({
  current: Device,
  thisDevice: Device.nullable(),
  isThisDeviceActive: z.boolean(),
  switchesLeft: z.number().int(),
  switchesPerYear: z.number().int(),
  nextSwitchAt: z.string().nullable(),
  canSwitchNow: z.boolean(),
  reason: z.enum(['ok', 'yearly-limit', 'cooldown']),
  emergency: z.object({ requestedAt: z.string(), readyInMinutes: z.number().int() }).nullable(),
});

export const TermsStatus = z.object({ version: z.string(), effectiveAt: z.string(), changes: z.array(z.string()), mustAccept: z.boolean() });

export const Me = z.object({
  account: Account,
  subscription: Subscription,
  terms: TermsStatus,
  pendingDevice: z.boolean(),
});

export const SendCodeResponse = z.object({ sentTo: z.string(), resendInSeconds: z.number().int() });
export const VerifyCodeResponse = z.object({ next: z.enum(['setup', 'console', 'switch-device', 'terms-update', 'trial-started']) });

export const SongRights = z.enum(['public-domain', 'licensed', 'community', 'in-review']);
export const SongSummary = z.object({
  id: z.string(),
  title: z.string(),
  author: z.string(),
  credits: z.string().nullable(),
  language: z.string(),
  rights: SongRights,
  usedBy: z.number().int(),
  inSet: z.boolean(),
  mine: z.boolean(),
});
export const Song = SongSummary.extend({
  stanzas: z.array(z.string()),
  stanzaLabels: z.array(z.string()),
  status: z.enum(['pending', 'approved', 'rejected', 'removed']),
  displayCredits: z.boolean(),
  permissionSource: z.string().nullable(),
  canEdit: z.boolean(),
});
export const Contribution = z.object({
  id: z.string(),
  title: z.string(),
  author: z.string(),
  credits: z.string().nullable(),
  language: z.string(),
  status: z.enum(['in-review', 'approved', 'rejected']),
  note: z.string(),
  submittedAt: z.string(),
});
export const MySongs = z.object({ set: z.array(SongSummary), contributions: z.array(Contribution) });

export const BibleVersionView = z.object({
  code: z.string(),
  name: z.string(),
  language: z.string(),
  rights: z.enum(['public-domain', 'licensed']),
  copyright: z.string(),
  state: z.enum(['default', 'in-use', 'available', 'locked']),
  requiredPlan: z.string().nullable(),
});

export const Verse = z.object({ reference: z.string(), version: z.string(), versionName: z.string(), text: z.string(), copyright: z.string(), verified: z.boolean() });

export const PaymentStatus = z.object({
  reference: z.string(),
  status: z.enum(['pending', 'success', 'failed']),
  planLabel: z.string(),
  amount: z.string(),
  nextRenewal: z.string().nullable(),
});
export const Receipt = z.object({
  id: z.string(),
  number: z.string(),
  date: z.string(),
  plan: z.string(),
  amount: z.string(),
  status: z.enum(['paid', 'refunded', 'failed', 'pending']),
  downloadUrl: z.string().nullable(),
});
export const CheckoutResponse = z.object({ reference: z.string(), authorizationUrl: z.string().url() });

export const DataExport = z.object({ status: z.enum(['none', 'pending', 'ready', 'failed']), downloadUrl: z.string().nullable(), expiresInDays: z.number().int().nullable() });

export const Usage = z.object({
  usedSeconds: z.number().int(),
  allowanceSeconds: z.number().int(),
  remainingSeconds: z.number().int(),
  hoursUsed: z.number(),
  hoursIncluded: z.number(),
  cycleStart: z.string(),
  cycleEnd: z.string(),
  warning: z.enum(['none', 'eighty', 'exhausted']),
  canStartSession: z.boolean(),
});

export const AudienceLink = z.object({ code: z.string(), url: z.string().url(), wsUrl: z.string() });

const HexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Use a colour such as #FFFFFF');
/** Shared look of the OBS sources. Every field is optional: a source uses its own default for the rest. */
export const AppearanceSettings = z.strictObject({
  theme: AudienceTheme.optional(),
  lyricsTheme: AudienceTheme.optional(),
  fontFamily: z.string().trim().min(1).max(80).regex(/^[\p{L}\p{N} ._-]+$/u, 'Use a plain font name').optional(),
  fontSize: z.number().int().min(12).max(300).optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  textColor: HexColor.optional(),
  backgroundColor: HexColor.optional(),
  backgroundOpacity: z.number().min(0).max(1).optional(),
  lineSpacing: z.number().min(0.8).max(3).optional(),
  margin: z.number().int().min(0).max(500).optional(),
  transition: z.enum(['none', 'fade']).optional(),
  transitionMs: z.number().int().min(0).max(3000).optional(),
  showReference: z.boolean().optional(),
  showTranslation: z.boolean().optional(),
  showAttribution: z.boolean().optional(),
  showTitle: z.boolean().optional(),
  showCredits: z.boolean().optional(),
});

export const Presentation = z.object({ theme: AudienceTheme, microphoneId: z.string().max(200).optional(), autoShow: z.boolean(), language: z.string(), appearance: AppearanceSettings.optional() });

export const Ok = z.object({ ok: z.literal(true) });
