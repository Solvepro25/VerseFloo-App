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
import type { AccountService, AuthService, BillingService, ConsoleService, LibraryService } from './types';

const api = <T extends z.ZodTypeAny>(path: string, schema: T, opts?: Parameters<typeof apiRequest>[3]) => apiRequest(urls.api, path, schema, opts);
const Void = z.unknown().transform(() => undefined);

export const httpAuth: AuthService = {
  sendCode: (body) => api('/v1/auth/code', SendCodeResponse, { method: 'POST', body, action: 'Sending a code' }),
  verifyCode: (body) => api('/v1/auth/verify', VerifyCodeResponse, { method: 'POST', body, action: 'Verifying your code' }),
  signOut: () => api('/v1/auth/session', Void, { method: 'DELETE' }),
};

export const httpAccount: AccountService = {
  getAccount: () => api('/v1/account', Account),
  setup: (body) => api('/v1/account/setup', Account, { method: 'POST', body, action: 'Setting up your account' }),
  updateSettings: (body) => api('/v1/account', Account, { method: 'PUT', body, action: 'Saving settings' }),
  getSubscription: () => api('/v1/subscription', Subscription),
  getDevice: () => api('/v1/devices', DeviceState),
  switchDevice: (code) => api('/v1/devices/switch', Void, { method: 'POST', body: { code }, action: 'Switching device' }),
  requestEmergencySwitch: () => api('/v1/devices/emergency', DeviceState, { method: 'POST', body: {}, action: 'Requesting an emergency switch' }),
  cancelEmergencySwitch: () => api('/v1/devices/emergency', DeviceState, { method: 'DELETE', action: 'Cancelling the request' }),
  getTerms: () => api('/v1/terms/status', TermsStatus),
  acceptTerms: (version) => api('/v1/terms/accept', Void, { method: 'POST', body: { version }, action: 'Accepting the terms' }),
  getExport: () => api('/v1/account/export', DataExport),
  requestExport: () => api('/v1/account/export', DataExport, { method: 'POST', body: {}, action: 'Requesting an export' }),
  deleteData: (code) => api('/v1/account', Void, { method: 'DELETE', body: { code, confirm: true }, action: 'Deleting your data' }),
};

export const httpBilling: BillingService = {
  listPlans: () => api('/v1/plans', z.array(Plan)),
  checkout: (body) => api('/v1/billing/checkout', CheckoutResponse, { method: 'POST', body, action: 'Starting payment' }),
  getPaymentStatus: (ref) => api(`/v1/billing/payments/${encodeURIComponent(ref)}`, PaymentStatus),
  listReceipts: () => api('/v1/billing/receipts', z.array(Receipt)),
  changePlan: (plan, billing) => api('/v1/billing/checkout', CheckoutResponse, { method: 'POST', body: { plan, billing }, action: 'Changing plan' }),
  cancelSubscription: () => api('/v1/subscription/cancel', Subscription, { method: 'POST', body: {}, action: 'Cancelling your subscription' }),
};

export const httpLibrary: LibraryService = {
  searchSongs: (q) => {
    const p = new URLSearchParams({ rights: q.rights, page: String(q.page) });
    if (q.q) p.set('q', q.q);
    return api(`/v1/songs?${p}`, SongSearchResult);
  },
  getSong: (id) => api(`/v1/songs/${encodeURIComponent(id)}`, Song),
  addToSet: (id) => api(`/v1/set/${encodeURIComponent(id)}`, SongSummary, { method: 'PUT', action: 'Adding to your set' }),
  removeFromSet: (id) => api(`/v1/set/${encodeURIComponent(id)}`, SongSummary, { method: 'DELETE', action: 'Removing from your set' }),
  submitSong: (body) => api('/v1/songs', Contribution, { method: 'POST', body, action: 'Submitting a song' }),
  reportSong: (id, body) => api(`/v1/songs/${encodeURIComponent(id)}/reports`, Void, { method: 'POST', body, action: 'Sending a report' }),
  listContributions: () => api('/v1/songs/mine', z.array(Contribution)),
  listSet: () => api('/v1/set', z.array(SongSummary)),
  listVersions: () => api('/v1/bible/versions', z.array(BibleVersion)),
  setVersionInUse: (code, inUse) => api(`/v1/bible/versions/${code}`, z.array(BibleVersion), { method: 'PATCH', body: { inUse }, action: 'Updating versions' }),
  setDefaultVersion: (code) => api('/v1/bible/default', z.array(BibleVersion), { method: 'PUT', body: { code }, action: 'Changing default version' }),
  getVerse: (reference, version) => api(`/v1/bible/verse?ref=${encodeURIComponent(reference)}&version=${encodeURIComponent(version)}`, Verse),
  listServices: () => api('/v1/services', z.object({ stats: ServiceStats, services: z.array(ServiceSummary) })),
  getServiceItems: (id) => api(`/v1/services/${encodeURIComponent(id)}/items`, z.array(ServiceItem)),
};

export const httpConsole: ConsoleService = {
  getSuggestions: () => api('/v1/console/suggestions', z.array(VerseSuggestion)),
  getSongFollow: () => api('/v1/console/song', SongFollow.nullable()),
  getStatus: () => api('/v1/console/status', ConsoleStatus),
  getAudienceLink: () => api('/v1/audience/link', AudienceLink),
  resetAudienceLink: () => api('/v1/audience/link', AudienceLink, { method: 'POST', body: {}, action: 'Resetting the link' }),
};
