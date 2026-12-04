/**
 * HTTP adapter for the VerseFloo API (versefloo-api, OpenAPI at /docs). Function names are kept from
 * the original service layer; paths follow the API contract (docs/API.md). Every response is
 * validated with the shared Zod schemas.
 */
import { z } from 'zod';
import { urls } from '@versefloo/config';
import {
  Account,
  AudienceLink,
  BibleVersion,
  CheckoutResponse,
  ConsoleStatus,
  Contribution,
  DataExport,
  DeviceState,
  ObsAuthorization,
  ObsConnections,
  ObsDecision,
  ObsLatestRelease,
  PaymentStatus,
  Plan,
  Receipt,
  SendCodeResponse,
  ServiceItem,
  ServiceStats,
  ServiceSummary,
  Song,
  SongFollow,
  SongSearchResult,
  SongSummary,
  Subscription,
  TermsStatus,
  VerifyCodeResponse,
  Verse,
  VerseSuggestion,
  apiRequest,
} from '@versefloo/api-types';
import { deviceId, deviceLabel } from '@/lib/device';
import { liveState } from '@/lib/live-client';
import type { AccountService, AuthService, BillingService, ConsoleService, LibraryService, ObsService, Usage } from './types';

const api = <T extends z.ZodTypeAny>(path: string, schema: T, opts?: Parameters<typeof apiRequest>[3]) => apiRequest(urls.api, path, schema, opts);
const Void = z.unknown().transform(() => undefined);
const post = (action: string, body: unknown = {}) => ({ method: 'POST' as const, body, action });

const Me = z.object({ terms: TermsStatus });
const MySongs = z.object({ set: z.array(SongSummary), contributions: z.array(Contribution) });
const UsageSchema = z.object({
  usedSeconds: z.number(),
  allowanceSeconds: z.number(),
  remainingSeconds: z.number(),
  hoursUsed: z.number(),
  hoursIncluded: z.number(),
  cycleStart: z.string(),
  cycleEnd: z.string(),
  warning: z.enum(['none', 'eighty', 'exhausted']),
  canStartSession: z.boolean(),
}) satisfies z.ZodType<Usage>;

export const httpAuth: AuthService = {
  sendCode: (body) => {
    switch (body.intent) {
      case 'trial':
        return api('/v1/auth/otp/resend', SendCodeResponse, post('Sending a code', { email: body.email, purpose: 'signup' }));
      case 'switch-device':
        return api('/v1/devices/switch/start', SendCodeResponse, post('Sending a code'));
      case 'delete-data':
        return api('/v1/data/delete/start', SendCodeResponse, post('Sending a code'));
      default:
        return api('/v1/auth/login/start', SendCodeResponse, post('Sending a code', { email: body.email }));
    }
  },
  verifyCode: (body) =>
    api(body.intent === 'trial' ? '/v1/auth/signup/verify' : '/v1/auth/login/verify', VerifyCodeResponse, post('Verifying your code', { email: body.email, code: body.code, deviceId: deviceId(), deviceLabel: deviceLabel() })),
  signOut: () => api('/v1/auth/logout', Void, post('Signing out')),
};

export const httpAccount: AccountService = {
  getAccount: () => api('/v1/account', Account),
  setup: (body) => api('/v1/auth/signup/start', SendCodeResponse, post('Setting up your account', body)),
  updateSettings: (body) => api('/v1/account', Account, { method: 'PUT', body, action: 'Saving settings' }),
  getSubscription: () => api('/v1/billing/overview', Subscription),
  getDevice: () => api('/v1/devices/current', DeviceState),
  switchDevice: (code) => api('/v1/devices/switch/confirm', Void, post('Switching device', { code })),
  requestEmergencySwitch: () => api('/v1/devices/emergency-switch', DeviceState, post('Requesting an emergency switch')),
  cancelEmergencySwitch: () => api('/v1/devices/emergency-switch/cancel', DeviceState, post('Cancelling the request')),
  getTerms: async () => (await api('/v1/auth/me', Me)).terms,
  acceptTerms: (version) => api('/v1/auth/terms/accept', Void, post('Accepting the terms', { version })),
  getExport: () => api('/v1/data/export/latest', DataExport),
  requestExport: () => api('/v1/data/export', DataExport, post('Requesting an export')),
  deleteData: (code) => api('/v1/data/delete/confirm', Void, post('Deleting your data', { code, confirm: true })),
  getUsage: () => api('/v1/usage', UsageSchema),
  sendSupportMessage: (message) => api('/v1/support/messages', z.object({ id: z.string(), receivedAt: z.string() }), post('Sending your message', { message })),
};

export const httpObs: ObsService = {
  listConnections: () => api('/v1/obs/connections', ObsConnections),
  disconnect: (id) => api(`/v1/obs/connections/${encodeURIComponent(id)}`, Void, { method: 'DELETE', action: 'Disconnecting OBS Studio' }),
  disconnectAll: () => api('/v1/obs/connections', Void, { method: 'DELETE', action: 'Disconnecting OBS Studio' }),
  getAuthorization: (userCode) => api(`/v1/obs/device-authorization/status?userCode=${encodeURIComponent(userCode)}`, ObsAuthorization),
  decide: (userCode, decision) => api(`/v1/obs/device-authorization/${decision}`, ObsDecision, post('Connecting OBS Studio', { userCode })),
  getLatestRelease: async () => (await api('/v1/obs/releases/latest', ObsLatestRelease)).release,
};

export const httpBilling: BillingService = {
  listPlans: () => api('/v1/public/plans', z.array(Plan)),
  checkout: (body) => api('/v1/billing/checkout', CheckoutResponse, post('Starting payment', body)),
  getPaymentStatus: (ref) => api(`/v1/billing/payments/${encodeURIComponent(ref)}`, PaymentStatus),
  listReceipts: () => api('/v1/billing/receipts', z.array(Receipt)),
  changePlan: async (plan, billing) => {
    const r = await api('/v1/billing/change-plan', z.object({ reference: z.string().nullable(), authorizationUrl: z.string().nullable(), scheduledFor: z.string().nullable() }), post('Changing plan', { plan, billing }));
    // a downgrade is scheduled for the next renewal: no checkout, send the user back to Usage
    return { reference: r.reference ?? 'scheduled', authorizationUrl: r.authorizationUrl ?? `${window.location.origin}/usage?scheduled=${encodeURIComponent(r.scheduledFor ?? '')}` };
  },
  cancelSubscription: () => api('/v1/billing/cancel', Subscription, post('Cancelling your subscription')),
  resumeSubscription: () => api('/v1/billing/resume', Subscription, post('Resuming your subscription')),
  renew: () => api('/v1/billing/renew', CheckoutResponse, post('Renewing')),
  updatePaymentMethod: () => api('/v1/billing/update-payment', CheckoutResponse, post('Updating your card')),
};

export const httpLibrary: LibraryService = {
  searchSongs: (q) => {
    const p = new URLSearchParams({ rights: q.rights, page: String(q.page) });
    if (q.q) p.set('q', q.q);
    return api(`/v1/songs?${p}`, SongSearchResult);
  },
  getSong: (id) => api(`/v1/songs/${encodeURIComponent(id)}`, Song),
  addToSet: (id) => api(`/v1/songs/${encodeURIComponent(id)}/add`, SongSummary, post('Adding to your set')),
  removeFromSet: (id) => api(`/v1/songs/${encodeURIComponent(id)}/remove`, SongSummary, { method: 'DELETE', action: 'Removing from your set' }),
  submitSong: (body) => api('/v1/songs', Contribution, post('Submitting a song', body)),
  updateSong: (id, body) => api(`/v1/songs/${encodeURIComponent(id)}`, Song, { method: 'PUT', body, action: 'Saving the song' }),
  reportSong: (id, body) => api(`/v1/songs/${encodeURIComponent(id)}/report`, Void, post('Sending a report', body)),
  listContributions: async () => (await api('/v1/songs/mine', MySongs)).contributions,
  listSet: async () => (await api('/v1/songs/mine', MySongs)).set,
  listVersions: () => api('/v1/bibles', z.array(BibleVersion)),
  setVersionInUse: (code, inUse) => api(`/v1/bibles/${encodeURIComponent(code)}`, z.array(BibleVersion), { method: 'PATCH', body: { inUse }, action: 'Updating versions' }),
  setDefaultVersion: (code) => api('/v1/bibles/default', z.array(BibleVersion), { method: 'PUT', body: { code }, action: 'Changing default version' }),
  getVerse: (reference, version) => api(`/v1/bibles/${encodeURIComponent(version)}/passage?ref=${encodeURIComponent(reference)}`, Verse),
  listServices: () => api('/v1/history', z.object({ stats: ServiceStats, services: z.array(ServiceSummary) })),
  getServiceItems: (id) => api(`/v1/history/${encodeURIComponent(id)}`, z.array(ServiceItem)),
};

/**
 * The live console gets suggestions, song following and pipeline warnings over the live WebSocket
 * (lib/live-client.ts). These getters read the latest state that socket delivered.
 */
export const httpConsole: ConsoleService = {
  getSuggestions: async () => z.array(VerseSuggestion).parse(liveState().suggestions),
  getSongFollow: async () => (liveState().follow ? SongFollow.parse(liveState().follow) : null),
  getStatus: async () => ConsoleStatus.parse(liveState().status),
  getAudienceLink: () => api('/v1/audience-link', AudienceLink),
  resetAudienceLink: () => api('/v1/audience-link/reset', AudienceLink, post('Resetting the link')),
};
