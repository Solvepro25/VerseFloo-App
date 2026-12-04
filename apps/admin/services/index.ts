/**
 * Admin service layer. One interface; HTTP adapter for the real API, mock adapter for demo mode.
 * Mock rule: reads return the design's demo data; EVERY write (settings, overrides, moderation,
 * account actions, provider tests, auth) throws NotConnectedError. Nothing is faked.
 */
import { z } from 'zod';
import { urls, useMocks } from '@versefloo/config';
import {
  AdminPayment,
  AdminSession,
  AuditEntry,
  BibleSource,
  Coverage,
  Customer,
  CustomerList,
  Health,
  LanguageRow,
  LegalDraft,
  NotConnectedError,
  ObsAdminConnections,
  ObsAdminEvent,
  ObsAdminOverview,
  ObsAdminRelease,
  ObsPolicy,
  Overview,
  PaymentList,
  PricingHistoryEntry,
  PricingSettings,
  ProviderSettings,
  SeoSettings,
  SongReview,
  Staff,
  SupportMessage,
  Takedown,
  TotpSetup,
  Translation,
  apiRequest,
  type AdminLoginRequest,
  type CustomerAction,
  type LegalSlug,
  type ObsReleaseInput,
  type PaymentOverrideRequest,
  type RecoveryLoginRequest,
  type StaffRole,
} from '@versefloo/api-types';
import { demo } from './mock-data';

export interface AdminService {
  // auth
  login(input: AdminLoginRequest): Promise<AdminSession>;
  loginWithRecovery(input: RecoveryLoginRequest): Promise<AdminSession>;
  startTotpSetup(): Promise<TotpSetup>;
  confirmTotpSetup(code: string): Promise<void>;
  me(): Promise<AdminSession>;
  signOut(): Promise<void>;
  // reads
  overview(): Promise<Overview>;
  customers(): Promise<CustomerList>;
  payments(): Promise<PaymentList>;
  pricing(): Promise<PricingSettings>;
  coverage(): Promise<Coverage>;
  translations(): Promise<Translation[]>;
  songReviews(): Promise<SongReview[]>;
  takedowns(): Promise<Takedown[]>;
  providers(): Promise<ProviderSettings>;
  inbox(): Promise<SupportMessage[]>;
  languages(): Promise<LanguageRow[]>;
  team(): Promise<Staff[]>;
  seo(): Promise<SeoSettings>;
  legal(slug: LegalSlug): Promise<LegalDraft>;
  health(): Promise<Health>;
  bibleSource(code: string): Promise<BibleSource>;
  audit(): Promise<AuditEntry[]>;
  obsOverview(): Promise<ObsAdminOverview>;
  obsConnections(): Promise<ObsAdminConnections>;
  obsEvents(): Promise<ObsAdminEvent[]>;
  obsReleases(): Promise<ObsAdminRelease[]>;
  // writes
  customerAction(id: string, action: CustomerAction): Promise<Customer>;
  overridePayment(input: PaymentOverrideRequest): Promise<AdminPayment>;
  savePricing(input: PricingSettings): Promise<PricingSettings>;
  saveCoverage(input: Coverage): Promise<Coverage>;
  setTranslation(code: string, on: boolean): Promise<Translation[]>;
  importTranslation(code: string, file: File, licence: File | null): Promise<void>;
  reviewSong(id: string, decision: 'approve' | 'reject' | 'remove', reason?: string): Promise<void>;
  pricingHistory(): Promise<PricingHistoryEntry[]>;
  reverifyPayment(reference: string): Promise<AdminPayment>;
  replySupport(id: string, body: string): Promise<void>;
  resolveHealthError(id: string): Promise<void>;
  updateStaff(id: string, change: { role?: StaffRole; status?: 'active' | 'disabled' }): Promise<Staff>;
  resendInvite(id: string): Promise<void>;
  acceptInvite(input: { token: string; name: string; password: string }): Promise<AdminSession>;
  decideTakedown(id: string, decision: 'remove' | 'reject', notes: string): Promise<void>;
  saveProviders(input: ProviderSettings): Promise<ProviderSettings>;
  testProviders(): Promise<{ ok: boolean; details: string }>;
  replaceKey(slot: 'speech' | 'reasoning' | 'bible', key: string): Promise<void>;
  markHandled(id: string): Promise<void>;
  saveLanguages(rows: LanguageRow[]): Promise<LanguageRow[]>;
  runLanguageEvaluation(): Promise<void>;
  inviteStaff(email: string, role: StaffRole): Promise<Staff>;
  resetStaff2fa(id: string): Promise<void>;
  saveSeo(input: SeoSettings): Promise<SeoSettings>;
  replaceShareImage(file: File): Promise<void>;
  saveLegalDraft(slug: LegalSlug, body: string, opts: { emailUsers: boolean; askToAccept: boolean; effectiveDate: string }): Promise<LegalDraft>;
  publishLegal(slug: LegalSlug): Promise<LegalDraft>;
  saveBibleSource(input: BibleSource): Promise<BibleSource>;
  testBibleSource(code: string): Promise<BibleSource>;
  revokeObsConnection(id: string, reason: string): Promise<void>;
  saveObsPolicy(input: ObsPolicy): Promise<ObsPolicy>;
  createObsRelease(input: ObsReleaseInput): Promise<ObsAdminRelease>;
  updateObsRelease(id: string, input: ObsReleaseInput): Promise<ObsAdminRelease>;
}

const api = <T extends z.ZodTypeAny>(path: string, schema: T, opts?: Parameters<typeof apiRequest>[3]) => apiRequest(urls.api, `/v1/admin${path}`, schema, opts);
const Void = z.unknown().transform(() => undefined);
const put = (action: string, body: unknown) => ({ method: 'PUT' as const, body, action });
const post = (action: string, body: unknown = {}) => ({ method: 'POST' as const, body, action });

const http: AdminService = {
  login: ({ code, ...b }) => api('/auth/login', AdminSession, post('Signing in', { ...b, ...(code ? { code } : {}) })),
  loginWithRecovery: (b) => api('/auth/recovery', AdminSession, post('Signing in with a recovery code', b)),
  startTotpSetup: () => api('/auth/totp', TotpSetup, post('Starting authenticator setup')),
  confirmTotpSetup: (code) => api('/auth/totp/confirm', Void, post('Confirming the authenticator', { code })),
  me: () => api('/auth/me', AdminSession),
  signOut: () => api('/auth/session', Void, { method: 'DELETE', action: 'Signing out' }),
  overview: () => api('/overview', Overview),
  customers: () => api('/customers', CustomerList),
  payments: () => api('/payments', PaymentList),
  pricing: () => api('/pricing', PricingSettings),
  coverage: () => api('/coverage', Coverage),
  translations: () => api('/bible/translations', z.array(Translation)),
  songReviews: () => api('/songs/reviews', z.array(SongReview)),
  takedowns: () => api('/songs/takedowns', z.array(Takedown)),
  providers: () => api('/providers', ProviderSettings),
  inbox: () => api('/support/messages', z.array(SupportMessage)),
  languages: () => api('/languages', z.array(LanguageRow)),
  team: () => api('/staff', z.array(Staff)),
  seo: () => api('/seo', SeoSettings),
  legal: (slug) => api(`/legal/${slug}`, LegalDraft),
  health: () => api('/health', Health),
  bibleSource: (code) => api(`/bible/sources/${encodeURIComponent(code)}`, BibleSource),
  audit: async () => (await api('/audit?pageSize=200', z.object({ items: z.array(AuditEntry) }))).items,
  customerAction: (id, a) => api(`/customers/${encodeURIComponent(id)}/actions`, Customer, post('Updating the customer', a)),
  overridePayment: (b) => api(`/payments/${encodeURIComponent(b.reference)}/override`, AdminPayment, post('Overriding the payment', b)),
  savePricing: (b) => api('/pricing', PricingSettings, put('Saving pricing', b)),
  saveCoverage: (b) => api('/coverage', Coverage, put('Saving coverage', b)),
  setTranslation: (code, on) => api(`/bible/translations/${code}`, z.array(Translation), { method: 'PATCH', body: { on }, action: 'Updating the translation' }),
  importTranslation: async (code, file, licence) => {
    if (!urls.api) throw new NotConnectedError('Importing a version');
    const fd = new FormData();
    fd.set('file', file);
    if (licence) fd.set('licence', licence);
    const res = await fetch(`${urls.api}/v1/admin/bible/translations/${code}/import`, { method: 'POST', body: fd, credentials: 'include' });
    if (!res.ok) throw new Error(`Import failed (${res.status})`);
  },
  reviewSong: (id, decision, reason) => api(`/songs/reviews/${id}`, Void, post('Reviewing the song', { decision, ...(reason ? { reason } : {}) })),
  pricingHistory: () => api('/pricing/history', z.array(PricingHistoryEntry)),
  reverifyPayment: (ref) => api(`/payments/${encodeURIComponent(ref)}/reverify`, AdminPayment, post('Re-verifying with Paystack')),
  replySupport: (id, body) => api(`/support/messages/${id}/reply`, Void, post('Sending the reply', { body })),
  resolveHealthError: (id) => api(`/health/errors/${id}/resolve`, Void, post('Resolving the error')),
  updateStaff: (id, change) => api(`/staff/${encodeURIComponent(id)}`, Staff, { method: 'PATCH', body: change, action: 'Updating the admin' }),
  resendInvite: (id) => api(`/staff/${encodeURIComponent(id)}/resend`, Void, post('Resending the invitation')),
  acceptInvite: (b) => api('/auth/accept-invite', AdminSession, post('Accepting the invitation', b)),
  decideTakedown: (id, decision, notes) => api(`/songs/takedowns/${id}`, Void, post('Deciding the takedown', { decision, notes })),
  saveProviders: (b) => api('/providers', ProviderSettings, put('Saving providers', b)),
  testProviders: () => api('/providers/test', z.object({ ok: z.boolean(), details: z.string() }), post('Testing the connection')),
  replaceKey: (slot, key) => api(`/keys/${slot}`, Void, put('Replacing the key', { key })),
  markHandled: (id) => api(`/support/messages/${id}`, Void, { method: 'PATCH', body: { status: 'handled' }, action: 'Marking as handled' }),
  saveLanguages: (rows) => api('/languages', z.array(LanguageRow), put('Saving languages', rows)),
  runLanguageEvaluation: () => api('/languages/evaluate', Void, post('Running the evaluation')),
  inviteStaff: (email, role) => api('/staff', Staff, post('Inviting an admin', { email, role })),
  resetStaff2fa: (id) => api(`/staff/${id}/reset-2fa`, Void, post('Resetting two-step verification')),
  saveSeo: (b) => api('/seo', SeoSettings, put('Saving SEO', b)),
  replaceShareImage: async (file) => {
    if (!urls.api) throw new NotConnectedError('Replacing the image');
    const fd = new FormData();
    fd.set('image', file);
    const res = await fetch(`${urls.api}/v1/admin/seo/image`, { method: 'PUT', body: fd, credentials: 'include' });
    if (!res.ok) throw new Error(`Upload failed (${res.status})`);
  },
  saveLegalDraft: (slug, body, opts) => api(`/legal/${slug}/draft`, LegalDraft, put('Saving the draft', { body, ...opts })),
  publishLegal: (slug) => api(`/legal/${slug}/publish`, LegalDraft, post('Publishing')),
  saveBibleSource: (b) => api(`/bible/sources/${b.code}`, BibleSource, put('Saving the Bible source', b)),
  testBibleSource: (code) => api(`/bible/sources/${code}/test`, BibleSource, post('Running tests')),
  obsOverview: () => api('/obs/overview', ObsAdminOverview),
  obsConnections: () => api('/obs/connections?pageSize=100', ObsAdminConnections),
  obsEvents: async () => (await api('/obs/events', z.object({ items: z.array(ObsAdminEvent) }))).items,
  obsReleases: async () => (await api('/obs/releases', z.object({ items: z.array(ObsAdminRelease) }))).items,
  revokeObsConnection: (id, reason) => api(`/obs/connections/${encodeURIComponent(id)}/revoke`, Void, post('Revoking the connection', { reason })),
  saveObsPolicy: (b) => api('/obs/policy', ObsPolicy, put('Saving the version rules', b)),
  createObsRelease: (b) => api('/obs/releases', ObsAdminRelease, post('Saving the release', b)),
  updateObsRelease: (id, b) => api(`/obs/releases/${encodeURIComponent(id)}`, ObsAdminRelease, { method: 'PATCH', body: b, action: 'Updating the release' }),
};

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const read = <T>(v: T) => async () => {
  await wait();
  return structuredClone(v);
};
const refuse = (action: string) => async (): Promise<never> => {
  await wait(150);
  throw new NotConnectedError(action);
};

const mock: AdminService = {
  login: refuse('Signing in'),
  loginWithRecovery: refuse('Signing in with a recovery code'),
  startTotpSetup: read({ otpauthUrl: 'otpauth://totp/VerseFloo%20Admin:demo?secret=DEMO&issuer=VerseFloo', recoveryCodes: ['A7K2-9QX4', 'M3B8-1ZP6', 'T5C9-4HW2', 'R6D1-8YN7'] }),
  confirmTotpSetup: refuse('Confirming the authenticator'),
  me: read({ staff: demo.team[0]!, needsTotpSetup: false }),
  signOut: refuse('Signing out'),
  overview: read(demo.overview),
  customers: read({ items: demo.customers, total: 7904 }),
  payments: read({ items: demo.payments, kpis: demo.paymentKpis }),
  pricing: read(demo.pricing),
  coverage: read(demo.coverage),
  translations: read(demo.translations),
  songReviews: read(demo.songReviews),
  takedowns: read(demo.takedowns),
  providers: read(demo.providers),
  inbox: read(demo.inbox),
  languages: read(demo.languages),
  team: read(demo.team),
  seo: read(demo.seo),
  legal: async (slug) => {
    await wait();
    return structuredClone(demo.legal[slug]);
  },
  health: read(demo.health),
  bibleSource: async (code) => {
    await wait();
    return { ...structuredClone(demo.bibleSource), code };
  },
  audit: read(demo.audit),
  customerAction: refuse('Updating the customer'),
  overridePayment: refuse('Overriding the payment'),
  savePricing: refuse('Saving pricing'),
  saveCoverage: refuse('Saving coverage'),
  setTranslation: refuse('Updating the translation'),
  importTranslation: refuse('Importing a version'),
  reviewSong: refuse('Reviewing the song'),
  pricingHistory: read([] as PricingHistoryEntry[]),
  reverifyPayment: refuse('Re-verifying with Paystack'),
  replySupport: refuse('Sending the reply'),
  resolveHealthError: refuse('Resolving the error'),
  updateStaff: refuse('Updating the admin'),
  resendInvite: refuse('Resending the invitation'),
  acceptInvite: refuse('Accepting the invitation'),
  decideTakedown: refuse('Deciding the takedown'),
  saveProviders: refuse('Saving providers'),
  testProviders: refuse('Testing the connection'),
  replaceKey: refuse('Replacing the key'),
  markHandled: refuse('Marking as handled'),
  saveLanguages: refuse('Saving languages'),
  runLanguageEvaluation: refuse('Running the evaluation'),
  inviteStaff: refuse('Inviting an admin'),
  resetStaff2fa: refuse('Resetting two-step verification'),
  saveSeo: refuse('Saving SEO'),
  replaceShareImage: refuse('Replacing the image'),
  saveLegalDraft: refuse('Saving the draft'),
  publishLegal: refuse('Publishing'),
  saveBibleSource: refuse('Saving the Bible source'),
  testBibleSource: refuse('Running tests'),
  obsOverview: read(demo.obs.overview),
  obsConnections: read(demo.obs.connections),
  obsEvents: read(demo.obs.events),
  obsReleases: read(demo.obs.releases),
  revokeObsConnection: refuse('Revoking the connection'),
  saveObsPolicy: refuse('Saving the version rules'),
  createObsRelease: refuse('Saving the release'),
  updateObsRelease: refuse('Updating the release'),
};

export const isDemo = useMocks || !urls.api;
export const adminService: AdminService = isDemo ? mock : http;
