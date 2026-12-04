/**
 * Mock adapters (NEXT_PUBLIC_USE_MOCKS=true). Demo data is taken from the design screens.
 *
 * Rules (docs/BACKEND.md, "Mock mode"):
 *  - Reads return demo data after a short delay so loading states are visible.
 *  - Reversible preferences (versions in use, your set, settings) update in-memory demo state only.
 *  - Auth verification, payments, plan changes, cancellation, device switches, data deletion,
 *    exports, song submissions/reports and terms acceptance are NEVER faked: they throw
 *    NotConnectedError so the UI shows "Not connected to backend".
 */
import { NotConnectedError, type Account, type BibleVersion, type Contribution, type DeviceState, type Plan, type SongSummary, type Subscription } from '@versefloo/api-types';
import { planStructure, urls } from '@versefloo/config';
import type { AccountService, AuthService, BillingService, ConsoleService, LibraryService, ObsService } from './types';

const initialsOf = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '··';
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const clone = <T>(v: T): T => structuredClone(v);
const refuse = (action: string): never => {
  throw new NotConnectedError(action);
};

const demo = {
  account: {
    id: 'acc_demo',
    name: 'Grace Chapel',
    email: 'pastor@gracechapel.org',
    city: 'Lagos',
    country: 'Nigeria',
    language: 'English',
    defaultVersion: 'KJV',
    licenceNumber: '',
    initials: 'GC',
    reference: 'ACC-3F82',
    theme: 'classic',
    microphoneId: 'default',
  } satisfies Account as Account,
  subscription: {
    status: 'active',
    plan: 'starter',
    billing: 'monthly',
    hoursUsed: 2.5,
    hoursIncluded: 12,
    versionsIncluded: 5,
    versionsInUse: 5,
    trialEndsAt: null,
    trialDaysLeft: null,
    renewsAt: 'Dec 7',
    graceUntil: null,
    cycleResetsAt: 'Dec 7',
    paymentMethod: 'Google Pay',
    autoRenew: true,
    price: null,
  } satisfies Subscription as Subscription,
  device: {
    current: { label: 'Chrome on Windows', registered: true, lastActive: 'today' },
    thisDevice: { label: 'Safari on iPad', registered: false, lastActive: 'now' },
    switchesLeft: 5,
    switchesPerYear: 6,
    nextSwitchAt: 'Dec 3',
    canSwitchNow: true,
    emergency: null,
  } satisfies DeviceState as DeviceState,
  versions: [
    { code: 'KJV', name: 'King James Version', language: 'English', rights: 'public-domain', copyright: 'King James Version · Public domain', state: 'default', requiredPlan: null },
    { code: 'NKJV', name: 'New King James Version', language: 'English', rights: 'licensed', copyright: 'New King James Version', state: 'in-use', requiredPlan: null },
    { code: 'NLT', name: 'New Living Translation', language: 'English', rights: 'licensed', copyright: 'New Living Translation', state: 'in-use', requiredPlan: null },
    { code: 'NIV', name: 'New International Version', language: 'English', rights: 'licensed', copyright: 'New International Version', state: 'in-use', requiredPlan: null },
    { code: 'ESV', name: 'English Standard Version', language: 'English', rights: 'licensed', copyright: 'English Standard Version', state: 'in-use', requiredPlan: null },
    { code: 'NASB', name: 'New American Standard Bible', language: 'English', rights: 'licensed', copyright: 'New American Standard Bible', state: 'locked', requiredPlan: 'Growth plan' },
    { code: 'AMP', name: 'Amplified Bible', language: 'English', rights: 'licensed', copyright: 'Amplified Bible', state: 'locked', requiredPlan: 'Growth plan' },
    { code: 'MSG', name: 'The Message', language: 'English', rights: 'licensed', copyright: 'The Message', state: 'locked', requiredPlan: 'Growth plan' },
  ] satisfies BibleVersion[] as BibleVersion[],
  songs: [
    { id: 'amazing-grace', title: 'Amazing Grace', author: 'John Newton', language: 'English', rights: 'public-domain', usedBy: 1204, inSet: true, mine: false },
    { id: 'great-is-thy-faithfulness', title: 'Great Is Thy Faithfulness', author: 'Thomas Chisholm', language: 'English', rights: 'licensed', usedBy: 982, inSet: false, mine: false },
    { id: 'how-great-thou-art', title: 'How Great Thou Art', author: 'Stuart K. Hine', language: 'English', rights: 'licensed', usedBy: 1010, inSet: false, mine: false },
    { id: 'olorun-oba', title: 'Ọlọ́run Ọba', author: 'Yoruba worship', language: 'Yoruba', rights: 'community', usedBy: 38, inSet: false, mine: false },
    { id: 'nothing-but-the-blood', title: 'Nothing but the Blood', author: 'Your upload', language: 'English', rights: 'in-review', usedBy: 0, inSet: false, mine: true },
    { id: 'abide-with-me', title: 'Abide with Me', author: 'Henry F. Lyte', language: 'English', rights: 'public-domain', usedBy: 874, inSet: false, mine: false },
  ] satisfies SongSummary[] as SongSummary[],
  stanzas: {
    'amazing-grace': [
      'Amazing grace! How sweet the sound,\nThat saved a wretch like me!\nI once was lost, but now am found;\nWas blind, but now I see.',
      '’Twas grace that taught my heart to fear,\nAnd grace my fears relieved;\nHow precious did that grace appear\nThe hour I first believed.',
    ],
  } as Record<string, string[]>,
  contributions: [
    { id: 'c1', title: 'Nothing but the Blood', language: 'English', status: 'in-review', note: 'Waiting for review' },
    { id: 'c2', title: 'Ọlọ́run Ọba', language: 'Yoruba', status: 'approved', note: 'Used by 38 churches' },
    { id: 'c3', title: 'My Church Anthem', language: 'English', status: 'rejected', note: 'Rights not confirmed. Edit and resubmit.' },
  ] satisfies Contribution[] as Contribution[],
};

/** Public-domain KJV text used by the mock verse lookup (previous / next verse). */
const KJV: Record<string, string> = {
  'John 3:15': 'That whosoever believeth in him should not perish, but have eternal life.',
  'John 3:16': 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.',
  'John 3:17': 'For God sent not his Son into the world to condemn the world; but that the world through him might be saved.',
  'Psalm 23:1': 'The LORD is my shepherd; I shall not want.',
  'Psalm 23:2': 'He maketh me to lie down in green pastures: he leadeth me beside the still waters.',
  'Romans 8:28': 'And we know that all things work together for good to them that love God, to them who are the called according to his purpose.',
  'Romans 8:29': 'For whom he did foreknow, he also did predestinate to be conformed to the image of his Son, that he might be the firstborn among many brethren.',
};

/** Lets the demo show trial / grace / expired states: ?demo=trial etc. is read once by DemoState. */
export function setDemoSubscription(kind: 'active' | 'trialing' | 'trial-ended' | 'grace' | 'expired' | 'paused') {
  const s = demo.subscription;
  s.status = kind;
  if (kind === 'trialing' || kind === 'trial-ended') {
    Object.assign(s, { plan: null, hoursUsed: kind === 'trialing' ? 0.4 : 0.8, hoursIncluded: 1, versionsIncluded: 1, versionsInUse: 1, trialEndsAt: 'Nov 14', trialDaysLeft: kind === 'trialing' ? 5 : 0, renewsAt: null, paymentMethod: null, price: null });
  } else {
    Object.assign(s, { plan: 'starter', hoursUsed: 2.5, hoursIncluded: 12, versionsIncluded: 5, versionsInUse: 5, trialEndsAt: null, trialDaysLeft: null, renewsAt: 'Dec 7', graceUntil: kind === 'grace' ? 'Nov 14' : null, paymentMethod: 'Google Pay', price: null });
  }
}

export const mockAuth: AuthService = {
  async sendCode(input) {
    await wait();
    // No email is actually sent in demo mode; the UI says so.
    return { sentTo: input.email, resendInSeconds: 42 };
  },
  verifyCode: async () => refuse('Verifying your code'),
  signOut: async () => refuse('Signing out'),
};

export const mockAccount: AccountService = {
  async getAccount() {
    await wait();
    return clone(demo.account);
  },
  async setup(input) {
    // Records the pending details. Demo mode sends no email and verification is refused.
    await wait();
    const { acceptTerms: _accepted, ...details } = input;
    Object.assign(demo.account, details, { initials: initialsOf(details.name) });
    return { sentTo: input.email, resendInSeconds: 60 };
  },
  async updateSettings(input) {
    await wait();
    Object.assign(demo.account, input);
    return clone(demo.account);
  },
  async getSubscription() {
    await wait();
    return clone(demo.subscription);
  },
  async getDevice() {
    await wait();
    return clone(demo.device);
  },
  switchDevice: async () => refuse('Switching device'),
  requestEmergencySwitch: async () => refuse('Requesting an emergency switch'),
  cancelEmergencySwitch: async () => refuse('Cancelling the request'),
  async getTerms() {
    await wait();
    return { version: '2026-12-01', effectiveAt: 'Dec 1, 2026', changes: ['The free trial is now described.', 'Device switch limits are clearer.'], mustAccept: true };
  },
  acceptTerms: async () => refuse('Accepting the terms'),
  async getExport() {
    await wait();
    return { status: 'ready', downloadUrl: null, expiresInDays: 7 };
  },
  requestExport: async () => refuse('Requesting an export'),
  deleteData: async () => refuse('Deleting your data'),
  async getUsage() {
    await wait();
    const s = demo.subscription;
    return { usedSeconds: Math.round(s.hoursUsed * 3600), allowanceSeconds: Math.round(s.hoursIncluded * 3600), remainingSeconds: Math.round((s.hoursIncluded - s.hoursUsed) * 3600), hoursUsed: s.hoursUsed, hoursIncluded: s.hoursIncluded, cycleStart: '', cycleEnd: '', warning: 'none' as const, canStartSession: true };
  },
  sendSupportMessage: async () => refuse('Sending your message'),
};

/** Demo plans have no prices: prices exist only in the database (admin "Plans and pricing"). */
const planList: Plan[] = planStructure.map((p) => ({
  id: p.id,
  name: p.name,
  monthlyPrice: null,
  annualPrice: null,
  available: { monthly: false, annual: false },
  hours: p.hours,
  versions: p.versions,
  features: [...p.features],
  popular: p.popular,
}));

export const mockBilling: BillingService = {
  async listPlans() {
    await wait();
    return clone(planList);
  },
  checkout: async () => refuse('Starting payment'),
  getPaymentStatus: async () => refuse('Checking your payment'),
  async listReceipts() {
    await wait();
    return [
      { id: 'r5', date: 'Nov 7', plan: 'Starter', amount: 'Demo amount', status: 'paid', downloadUrl: null },
      { id: 'r4', date: 'Oct 7', plan: 'Starter', amount: 'Demo amount', status: 'paid', downloadUrl: null },
      { id: 'r3', date: 'Sep 7', plan: 'Starter', amount: 'Demo amount', status: 'paid', downloadUrl: null },
      { id: 'r2', date: 'Aug 7', plan: 'Starter', amount: 'Demo amount', status: 'refunded', downloadUrl: null },
      { id: 'r1', date: 'Jul 7', plan: 'Starter', amount: 'Demo amount', status: 'paid', downloadUrl: null },
    ];
  },
  changePlan: async () => refuse('Changing plan'),
  cancelSubscription: async () => refuse('Cancelling your subscription'),
  resumeSubscription: async () => refuse('Resuming your subscription'),
  renew: async () => refuse('Renewing'),
  updatePaymentMethod: async () => refuse('Updating your card'),
};

export const mockLibrary: LibraryService = {
  async searchSongs({ q, rights }) {
    await wait();
    const needle = (q ?? '').trim().toLowerCase();
    const items = demo.songs.filter((s) => {
      const okRights = rights === 'all' || s.rights === rights;
      const lyrics = (demo.stanzas[s.id] ?? []).join(' ').toLowerCase();
      const okQ = !needle || s.title.toLowerCase().includes(needle) || s.author.toLowerCase().includes(needle) || lyrics.includes(needle);
      return okRights && okQ;
    });
    return { items: clone(items), total: items.length, catalogueSize: 48200 };
  },
  async getSong(id) {
    await wait();
    const s = demo.songs.find((x) => x.id === id);
    if (!s) throw new Error('Song not found');
    return { ...clone(s), stanzas: demo.stanzas[id] ?? [] };
  },
  async addToSet(id) {
    await wait(150);
    const s = demo.songs.find((x) => x.id === id);
    if (!s) throw new Error('Song not found');
    s.inSet = true;
    return clone(s);
  },
  async removeFromSet(id) {
    await wait(150);
    const s = demo.songs.find((x) => x.id === id);
    if (!s) throw new Error('Song not found');
    s.inSet = false;
    return clone(s);
  },
  submitSong: async () => refuse('Submitting a song'),
  updateSong: async () => refuse('Saving the song'),
  reportSong: async () => refuse('Sending a report'),
  async listContributions() {
    await wait();
    return clone(demo.contributions);
  },
  async listSet() {
    await wait();
    return clone(demo.songs.filter((s) => s.inSet));
  },
  async listVersions() {
    await wait();
    return clone(demo.versions);
  },
  async setVersionInUse(code, inUse) {
    await wait(150);
    const v = demo.versions.find((x) => x.code === code);
    if (v && v.state !== 'default' && v.state !== 'locked') v.state = inUse ? 'in-use' : 'available';
    return clone(demo.versions);
  },
  async setDefaultVersion(code) {
    await wait(150);
    for (const v of demo.versions) {
      if (v.state === 'default') v.state = 'in-use';
      if (v.code === code && v.state !== 'locked') v.state = 'default';
    }
    demo.account.defaultVersion = code;
    return clone(demo.versions);
  },
  async getVerse(reference, version) {
    await wait(120);
    const text = KJV[reference];
    if (!text) throw new Error(`${reference} is not in the demo text`);
    // demo data only holds KJV text; other versions are labelled but show KJV wording
    return { reference, version, text, verified: version === 'KJV' };
  },
  async listServices() {
    await wait();
    return {
      stats: { hoursUsed: 2.5, hoursIncluded: 12, resetsAt: 'Dec 7', services: 6, itemsShown: 48 },
      services: [
        { id: 's5', day: 'Sun, Nov 2', time: '10:02', length: '1 h 12 m', hours: 1.2, scriptures: 14, songs: 6 },
        { id: 's4', day: 'Wed, Oct 29', time: '18:30', length: '48 m', hours: 0.8, scriptures: 9, songs: 4 },
        { id: 's3', day: 'Sun, Oct 26', time: '10:00', length: '1 h 05 m', hours: 1.1, scriptures: 12, songs: 5 },
        { id: 's2', day: 'Wed, Oct 22', time: '18:28', length: '41 m', hours: 0.7, scriptures: 7, songs: 3 },
        { id: 's1', day: 'Sun, Oct 19', time: '10:04', length: '1 h 18 m', hours: 1.3, scriptures: 15, songs: 7 },
      ],
    };
  },
  async getServiceItems() {
    await wait(150);
    return [
      { label: 'John 3:16 · KJV', time: '10:08' },
      { label: 'Amazing Grace · stanza 1', time: '10:21' },
      { label: 'Romans 8:28 · KJV', time: '10:44' },
      { label: 'Psalm 23:1 · KJV', time: '10:52' },
    ];
  },
};

let audienceCode = 'K7F2-93QA';
export const mockConsole: ConsoleService = {
  async getSuggestions() {
    await wait();
    return [
      { id: 'sg1', reference: 'Psalm 23:1', confidence: 0.82, quote: 'The Lord is my shepherd' },
      { id: 'sg2', reference: 'Romans 8:28', confidence: 0.71, quote: null },
    ];
  },
  async getSongFollow() {
    await wait();
    return {
      songId: 'amazing-grace',
      title: 'Amazing Grace',
      credit: 'John Newton · Public domain',
      confidence: 0.94,
      stanzas: ['Amazing grace, how sweet the sound', '’Twas grace that taught my heart to fear', 'Through many dangers, toils and snares'],
      current: 1,
    };
  },
  async getStatus() {
    await wait();
    return { usingBackupSpeech: false, bibleSourceUnavailable: false, paraphrasePaused: false, speechSupportedForLanguage: demo.account.language !== 'Yoruba' && demo.account.language !== 'Hausa' && demo.account.language !== 'Igbo' };
  },
  async getAudienceLink() {
    await wait();
    return { code: audienceCode, url: `${urls.app}/present/${audienceCode}` };
  },
  async resetAudienceLink() {
    // Resetting only rotates the demo code locally; real screens are disconnected by the API.
    await wait();
    audienceCode = Math.random().toString(36).slice(2, 6).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    return { code: audienceCode, url: `${urls.app}/present/${audienceCode}` };
  },
};

/** One example connection. Nothing is ever approved, disconnected or released in demo mode. */
const demoObsClient = { clientName: 'Sound desk PC', os: 'windows', osVersion: '11', arch: 'x64', obsVersion: '32.2.2', pluginVersion: '1.0.0' };
export const mockObs: ObsService = {
  async listConnections() {
    await wait();
    return { items: [{ ...demoObsClient, id: 'demo-obs', online: true, latencyMs: 42, createdAt: '2026-11-29T09:00:00.000Z', lastActiveAt: '2026-11-30T10:42:00.000Z' }], limit: 5 };
  },
  async disconnect() {
    await wait();
    throw new NotConnectedError('Disconnecting OBS Studio');
  },
  async disconnectAll() {
    await wait();
    throw new NotConnectedError('Disconnecting OBS Studio');
  },
  async getAuthorization() {
    await wait();
    return { ...demoObsClient, status: 'pending', requestedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString() };
  },
  async decide() {
    await wait();
    throw new NotConnectedError('Connecting OBS Studio');
  },
  async getLatestRelease() {
    await wait();
    return null;
  },
};
