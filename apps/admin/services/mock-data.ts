/** Demo data for mock mode, taken from the admin design screens (43–74). */
import type {
  AdminPayment,
  AuditEntry,
  BibleSource,
  Coverage,
  Customer,
  Health,
  LanguageRow,
  LegalDraft,
  LegalSlug,
  ObsAdminConnections,
  ObsAdminEvent,
  ObsAdminOverview,
  ObsAdminRelease,
  Overview,
  PricingSettings,
  ProviderSettings,
  SeoSettings,
  SongReview,
  Staff,
  SupportMessage,
  Takedown,
  Translation,
} from '@versefloo/api-types';
import { brand, urls } from '@versefloo/config';

const domain = brand.domain;

const customers: Customer[] = [
  { id: 'c1', name: 'Grace Chapel', email: 'pastor@gracechapel.org', location: 'Lagos, Nigeria', plan: 'Starter', status: 'active', hoursUsed: 2.5, hoursIncluded: 12, lastActive: '2 min ago', renews: 'Dec 3, monthly', device: 'Chrome on Windows', switchesLastYear: 1 },
  { id: 'c2', name: 'Hope Assembly', email: 'admin@hopeassembly.org', location: 'Accra, Ghana', plan: 'Growth', status: 'active', hoursUsed: 11, hoursIncluded: 30, lastActive: '1 h ago', renews: 'Dec 7, monthly', device: 'Safari on Mac', switchesLastYear: 0 },
  { id: 'c3', name: 'Living Word Church', email: 'media@livingword.org', location: 'Abuja, Nigeria', plan: 'Ministry', status: 'active', hoursUsed: 46, hoursIncluded: 80, lastActive: '3 h ago', renews: 'Jan 6, annual', device: 'Edge on Windows', switchesLastYear: 2 },
  { id: 'c4', name: 'Redeemed Fellowship', email: 'office@redeemed.org', location: 'Ibadan, Nigeria', plan: 'Starter', status: 'expired', hoursUsed: 12, hoursIncluded: 12, lastActive: 'Oct 2', renews: '—', device: 'Chrome on Android', switchesLastYear: 0 },
  { id: 'c5', name: 'Mount Zion Parish', email: 'tech@mountzion.org', location: 'Nairobi, Kenya', plan: 'Growth', status: 'suspended', hoursUsed: 4, hoursIncluded: 30, lastActive: 'Sep 28', renews: '—', device: 'Chrome on Windows', switchesLastYear: 3 },
  { id: 'c6', name: 'Pastor James O.', email: 'james@example.org', location: 'Port Harcourt, Nigeria', plan: 'Trial', status: 'trial', hoursUsed: 0.6, hoursIncluded: 1, lastActive: 'Yesterday', renews: 'Trial ends Nov 14', device: 'Safari on iPad', switchesLastYear: 0 },
  { id: 'c7', name: 'City Light Church', email: 'av@citylight.org', location: 'Kumasi, Ghana', plan: 'Growth', status: 'active', hoursUsed: 19, hoursIncluded: 30, lastActive: 'Yesterday', renews: 'Dec 1, monthly', device: 'Chrome on Mac', switchesLastYear: 1 },
];

const payments: AdminPayment[] = [
  { reference: 'VF-8F2K41', customer: 'Grace Chapel', plan: 'Starter', amount: 'Demo amount', status: 'verified', date: 'Nov 7, 10:42', paystackRef: 'PSK_3k1…q9' },
  { reference: 'VF-7D0B93', customer: 'Hope Assembly', plan: 'Growth', amount: 'Demo amount', status: 'verified', date: 'Nov 7, 09:15', paystackRef: 'PSK_8a7…d2' },
  { reference: 'VF-6C4A22', customer: 'Faith Tabernacle', plan: 'Starter', amount: 'Demo amount', status: 'failed', date: 'Nov 6, 18:40', paystackRef: 'PSK_1m4…x7' },
  { reference: 'VF-5B9E10', customer: 'Living Word Church', plan: 'Ministry', amount: 'Demo amount', status: 'verified', date: 'Nov 6, 11:02', paystackRef: 'PSK_9z2…c4' },
  { reference: 'VF-4A1D07', customer: 'City Light Church', plan: 'Growth', amount: 'Demo amount', status: 'pending', date: 'Nov 6, 08:31', paystackRef: 'PSK_5t6…n1' },
  { reference: 'VF-3F8C55', customer: 'Pastor James O.', plan: 'Starter', amount: 'Demo amount', status: 'refunded', date: 'Nov 5, 15:20', paystackRef: 'PSK_2w3…k8' },
  { reference: 'VF-2E7B31', customer: 'Redeemed Fellowship', plan: 'Starter', amount: 'Demo amount', status: 'verified', date: 'Nov 3, 12:05', paystackRef: 'PSK_7p8…h3' },
];

const paymentKpis: Overview['kpis'] = [
  { label: 'Verified', value: '1,102', note: 'Last 30 days', tone: 'good' },
  { label: 'Failed', value: '17', note: '1.5% of attempts', tone: 'bad' },
  { label: 'Refunded', value: '4', note: 'Last 30 days', tone: 'neutral' },
  { label: 'Webhook errors', value: '2', note: 'Needs review', tone: 'warn' },
];

const overview: Overview = {
  kpis: [
    { label: 'Active subscriptions', value: '1,284', note: '+142 this month', tone: 'good' },
    { label: 'Verified revenue, 30 days', value: '$38,420', note: 'Successful payments only', tone: 'neutral' },
    { label: 'Trials started', value: '214', note: '31% convert to paid', tone: 'good' },
    { label: 'Expiring in 14 days', value: '63', note: 'Reminders sent', tone: 'warn' },
  ],
  // bar heights from the design chart (px of a 150px canvas)
  revenueWeekly: [60, 72, 66, 84, 78, 96, 90, 104, 98, 118, 112, 130],
  tiers: [
    { name: 'Starter', count: 842, label: '842' },
    { name: 'Growth', count: 351, label: '351' },
    { name: 'Ministry', count: 91, label: '91' },
    { name: 'Free trial', count: 96, label: '96 active' },
  ],
  attention: [
    { tone: 'warn', text: 'Speech provider latency is above target', href: '/health', action: 'Open' },
    { tone: 'bad', text: '2 payment webhook failures', href: '/payments', action: 'Review' },
    { tone: 'warn', text: '2 song takedown requests waiting', href: '/takedowns', action: 'Review' },
    { tone: 'warn', text: '7 trial sign-ups flagged for review', href: '/users?status=trial', action: 'Review' },
  ],
};

const pricing: PricingSettings = {
  plans: [
    { id: 'starter', name: 'Starter', active: true, hours: '12', versions: '5', monthly: '', annual: '', currency: 'USD' },
    { id: 'growth', name: 'Growth', active: true, hours: '30', versions: '15', monthly: '[YOUR PRICE]', annual: '[YOUR PRICE]', currency: 'USD' },
    { id: 'ministry', name: 'Ministry', active: true, hours: '80', versions: 'All', monthly: '[YOUR PRICE]', annual: '[YOUR PRICE]', currency: 'USD' },
  ],
  billing: { annualMonthsFree: '2', reminders: '7, 3, 1', graceDays: '7' },
  devices: { daysBetweenSwitches: '30', switchesPerYear: '6', emergencyDelayHours: '24' },
  trial: { enabled: true, days: '7', hours: '1', versions: '1', startsPerDay: '200' },
};

const on = (s: boolean, g: boolean, m: boolean, t: boolean) => ({ starter: s, growth: g, ministry: m, trial: t });
const coverage: Coverage = {
  tiers: [
    { id: 'starter', name: 'Starter', hours: '12', versionsAllowed: '5' },
    { id: 'growth', name: 'Growth', hours: '30', versionsAllowed: '15' },
    { id: 'ministry', name: 'Ministry', hours: '80', versionsAllowed: 'All' },
    { id: 'trial', name: 'Free trial', hours: '1', versionsAllowed: '1' },
  ],
  versions: [
    { code: 'KJV', name: 'King James Version', rights: 'public-domain', enabled: on(true, true, true, true) },
    { code: 'NKJV', name: 'New King James Version', rights: 'recorded', enabled: on(true, true, true, false) },
    { code: 'NLT', name: 'New Living Translation', rights: 'recorded', enabled: on(true, true, true, false) },
    { code: 'NIV', name: 'New International Version', rights: 'recorded', enabled: on(true, true, true, false) },
    { code: 'ESV', name: 'English Standard Version', rights: 'recorded', enabled: on(true, true, true, false) },
    { code: 'NASB', name: 'New American Standard', rights: 'missing', enabled: on(false, false, false, false) },
    { code: 'AMP', name: 'Amplified Bible', rights: 'recorded', enabled: on(false, true, true, false) },
    { code: 'MSG', name: 'The Message', rights: 'missing', enabled: on(false, false, false, false) },
    { code: 'GNT', name: 'Good News Translation', rights: 'recorded', enabled: on(false, true, true, false) },
    { code: 'CSB', name: 'Christian Standard Bible', rights: 'recorded', enabled: on(false, true, true, false) },
    { code: 'NET', name: 'New English Translation', rights: 'recorded', enabled: on(false, false, true, false) },
    { code: 'CEV', name: 'Contemporary English Version', rights: 'missing', enabled: on(false, false, false, false) },
    { code: 'NRSV', name: 'New Revised Standard Version', rights: 'missing', enabled: on(false, false, false, false) },
    { code: 'RSV', name: 'Revised Standard Version', rights: 'missing', enabled: on(false, false, false, false) },
  ],
};

const translations: Translation[] = [
  { code: 'KJV', name: 'King James Version', source: 'local', rights: 'public-domain', imported: 'v1 · Oct 3', state: 'default' },
  { code: 'NKJV', name: 'New King James Version', source: 'local', rights: 'recorded', imported: 'v1 · Oct 9', state: 'on' },
  { code: 'NLT', name: 'New Living Translation', source: 'local', rights: 'recorded', imported: 'v1 · Oct 9', state: 'on' },
  { code: 'NIV', name: 'New International Version', source: 'local', rights: 'recorded', imported: 'v1 · Oct 11', state: 'on' },
  { code: 'ESV', name: 'English Standard Version', source: 'local', rights: 'recorded', imported: 'v1 · Oct 11', state: 'on' },
  { code: 'NASB', name: 'New American Standard', source: 'local', rights: 'missing', imported: 'v1 · Oct 14', state: 'off' },
  { code: 'AMP', name: 'Amplified Bible', source: 'api', rights: 'recorded', imported: 'Not imported', state: 'off' },
  { code: 'MSG', name: 'The Message', source: 'none', rights: 'missing', imported: 'Not imported', state: 'off' },
];

const checks = (labels: string[]) => labels.map((label) => ({ label, ok: true }));
const songReviews: SongReview[] = [
  { id: 'r1', title: 'Nothing but the Blood', language: 'English', submittedBy: 'Grace Chapel', submittedAt: 'Nov 6', reports: 0, status: 'pending', lyrics: 'What can wash away my sin?\nNothing but the blood of Jesus;\nWhat can make me whole again?\nNothing but the blood of Jesus.', checks: checks(['Rights confirmed by uploader', 'No duplicate in the catalogue', 'No reports']) },
  { id: 'r2', title: 'Ọlọ́run Ọba', language: 'Yoruba', submittedBy: 'Hope Assembly', submittedAt: 'Nov 6', reports: 0, status: 'pending', lyrics: '', checks: checks(['Rights confirmed by uploader', 'No duplicate in the catalogue', 'No reports']) },
  { id: 'r3', title: 'Great Is Thy Faithfulness', language: 'English', submittedBy: 'Living Word Church', submittedAt: 'Nov 5', reports: 2, status: 'reported', lyrics: '', checks: [{ label: 'Rights confirmed by uploader', ok: true }, { label: 'No duplicate in the catalogue', ok: true }, { label: '2 reports', ok: false }] },
  { id: 'r4', title: 'Abide with Me', language: 'English', submittedBy: 'City Light Church', submittedAt: 'Nov 5', reports: 0, status: 'pending', lyrics: '', checks: checks(['Rights confirmed by uploader', 'No duplicate in the catalogue', 'No reports']) },
  { id: 'r5', title: 'Mo Ní Ọba Kan', language: 'Yoruba', submittedBy: 'Pastor James O.', submittedAt: 'Nov 4', reports: 0, status: 'pending', lyrics: '', checks: checks(['Rights confirmed by uploader', 'No duplicate in the catalogue', 'No reports']) },
  { id: 'r6', title: 'Come Thou Fount', language: 'English', submittedBy: 'Faith Tabernacle', submittedAt: 'Nov 4', reports: 0, status: 'pending', lyrics: '', checks: checks(['Rights confirmed by uploader', 'No duplicate in the catalogue', 'No reports']) },
];

const takedowns: Takedown[] = [
  {
    id: 't1',
    song: 'Great Is Thy Faithfulness',
    language: 'English',
    requester: 'Publisher rep.',
    requesterEmail: 'rights@publisher.example',
    status: 'open',
    received: 'Nov 6',
    summary: 'Community copy · 1 report',
    request: 'Request: remove this song. The lyrics are protected by copyright and were shared without permission.',
    checks: [
      { label: 'Requester contacted', ok: true },
      { label: 'Ownership not yet verified', ok: false },
    ],
  },
  {
    id: 't2',
    song: 'How Great Thou Art',
    language: 'English',
    requester: 'Rights holder',
    requesterEmail: 'legal@holder.example',
    status: 'open',
    received: 'Nov 5',
    summary: 'Licensed copy · 0 reports',
    request: 'Request: remove this song from the shared library.',
    checks: [
      { label: 'Requester contacted', ok: false },
      { label: 'Ownership not yet verified', ok: false },
    ],
  },
];

const providers: ProviderSettings = {
  speech: { enabled: true, health: 'healthy', primary: 'Gemini 3.5 Transcribe Live', fallback: 'Deepgram Nova-3 multilingual', modelId: '[MODEL ID]' },
  reasoning: { enabled: true, health: 'healthy', primary: 'Anthropic Claude Sonnet', fallback: 'None', modelId: '[MODEL ID]' },
  thresholds: { autoShow: 0.85, suggest: 0.6, songLock: 0.8 },
  usage: [
    { service: 'Speech', calls: '1,840 h', errors: '0.3%' },
    { service: 'Reasoning', calls: '412k', errors: '0.5%' },
  ],
  options: {
    speech: ['Gemini 3.5 Transcribe Live', 'Deepgram Nova-3 multilingual', 'None'],
    reasoning: ['Anthropic Claude Sonnet', 'None'],
  },
};

const inbox: SupportMessage[] = [
  { id: 'm1', name: 'Tunde A.', email: 'tunde@gracecenter.org', message: 'How do I add my church licence number? I cannot find where it goes.', status: 'new', received: 'Nov 7', receivedAt: 'Nov 7, 09:12' },
  { id: 'm2', name: 'Mary K.', email: 'mary@hopechurch.org', message: 'My code did not arrive', status: 'new', received: 'Nov 7', receivedAt: 'Nov 7, 08:40' },
  { id: 'm3', name: 'Pastor Sam', email: 'sam@citylight.org', message: `Can we use ${brand.name} on two screens?`, status: 'new', received: 'Nov 6', receivedAt: 'Nov 6, 19:03' },
  { id: 'm4', name: 'Ngozi E.', email: 'ngozi@livingword.org', message: 'Receipt for October', status: 'handled', received: 'Nov 5', receivedAt: 'Nov 5, 10:21' },
  { id: 'm5', name: 'Daniel O.', email: 'daniel@example.org', message: 'Song missing from the library', status: 'handled', received: 'Nov 4', receivedAt: 'Nov 4, 16:47' },
];

const L = (name: string, gemini: LanguageRow['gemini'], deepgram: LanguageRow['deepgram'], extra: Partial<LanguageRow> = {}): LanguageRow => ({
  name,
  isDefault: false,
  gemini,
  deepgram,
  test: 'not-run',
  enabled: false,
  ...extra,
});
const languages: LanguageRow[] = [
  L('English', 'listed', 'listed', { isDefault: true, test: 'passed', enabled: true }),
  L('French', 'listed', 'listed'),
  L('Spanish', 'listed', 'listed'),
  L('Portuguese', 'listed', 'listed'),
  L('Arabic', 'listed', 'unverified'),
  L('Mandarin', 'listed', 'unverified'),
  L('Hindi', 'listed', 'listed'),
  L('Swahili', 'unverified', 'unverified'),
  L('Yoruba', 'unverified', 'not-listed'),
  L('Hausa', 'unverified', 'not-listed'),
  L('Igbo', 'unverified', 'not-listed'),
];

const team: Staff[] = [
  { id: 's1', name: 'Ada O.', email: `ada@${domain}`, initials: 'AO', role: 'super', twoFactor: 'enabled', lastActive: 'Now' },
  { id: 's2', name: 'Tolu A.', email: `tolu@${domain}`, initials: 'TA', role: 'support', twoFactor: 'enabled', lastActive: '2 h ago' },
  { id: 's3', name: 'Chidi N.', email: `chidi@${domain}`, initials: 'CN', role: 'support', twoFactor: 'pending', lastActive: 'Never' },
];

const seo: SeoSettings = {
  title: `${brand.name}: your church presentation, automatically`,
  description: 'Let AI listen, understand and display Bible scriptures and worship lyrics on your church screen while you focus on the ministry.',
  canonical: `${urls.site}/`,
  verificationTag: '[YOUR TAG]',
  analyticsId: '[YOUR ID]',
  indexable: true,
};

const legalBody: Record<LegalSlug, { title: string; body: string }> = {
  privacy: {
    title: 'Privacy Policy',
    body: '## 1. What we collect\nAccount details you give us: name, email, city and country. Usage details such as talk hours.\n\n## 2. Audio\nAudio is processed live to find scriptures and songs. We do not store recordings.\n\n## 3. Who processes your audio\nThe speech and AI providers listed below receive audio while you are listening.\n\n## 4. Your choices\nYou can export or delete your data from Settings.',
  },
  terms: { title: 'Terms of Service', body: `## 1. Using ${brand.name}\n${brand.name} helps churches show Bible scriptures and song lyrics during services.` },
  refund: { title: 'Refund Policy', body: '## 1. Free trial\nYour 7-day free trial costs nothing.' },
};
const legal = Object.fromEntries(
  (Object.keys(legalBody) as LegalSlug[]).map((slug) => [
    slug,
    {
      slug,
      title: legalBody[slug].title,
      draftVersion: 4,
      body: legalBody[slug].body,
      versions: [
        { label: 'Published v3', date: 'Oct 12', state: 'published' },
        { label: 'Draft v4', date: '', state: 'draft' },
        { label: 'v2', date: 'Aug 30', state: 'old' },
      ],
      emailUsers: true,
      askToAccept: false,
      effectiveDate: 'Dec 1, 2026',
    } satisfies LegalDraft,
  ]),
) as Record<LegalSlug, LegalDraft>;

const health: Health = {
  services: [
    { name: 'API', state: 'healthy', detail: 'Healthy · 99.98%' },
    { name: 'Database', state: 'healthy', detail: 'Healthy' },
    { name: 'Redis', state: 'healthy', detail: 'Healthy' },
    { name: 'Live connections', state: 'healthy', detail: '212 open' },
    { name: 'Speech provider', state: 'degraded', detail: 'Slow · retrying' },
    { name: 'Reasoning provider', state: 'healthy', detail: 'Healthy' },
    { name: 'Bible database', state: 'healthy', detail: 'Healthy' },
    { name: 'Payment webhooks', state: 'down', detail: '2 failed' },
  ],
  // y positions from the design chart (170px canvas, lower = faster); converted to ms by the chart
  latency: { scripture: [110, 104, 112, 96, 100, 84, 92, 70, 76, 60], lyrics: [128, 122, 126, 118, 124, 112, 116, 108, 114, 104] },
  errors: [
    { time: '10:42', error: 'Speech provider timeout', state: 'retried' },
    { time: '10:38', error: 'Paystack webhook signature mismatch', state: 'open' },
    { time: '09:51', error: 'Bible import validation warning', state: 'resolved' },
    { time: '09:12', error: 'Speech provider timeout', state: 'retried' },
  ],
};

const bibleSource: BibleSource = {
  code: 'NIV',
  provider: 'API.Bible',
  translationId: '[ID FROM API.BIBLE]',
  cachePolicy: 'Cache up to 7 days',
  refreshLimit: '30 days (set by the provider)',
  attribution: '[COPYRIGHT NOTICE REQUIRED BY THE LICENCE]',
  tests: [
    { passage: 'John 3:16', result: 'passed', ms: 412 },
    { passage: 'Genesis 1:1', result: 'passed', ms: 389 },
    { passage: 'Psalm 23', result: 'passed', ms: 430 },
    { passage: 'Malachi 4 (numbering edge case)', result: 'passed', ms: 451 },
  ],
  usage: { calls: 3420, limit: 5000 },
  checklist: checks(['Licence recorded', 'Connection test passed', 'Test passages passed', 'Attribution set', 'Usage tracking (FUMS) data received']),
};

const audit: AuditEntry[] = [
  { id: 'a1', time: 'Nov 7, 10:51', admin: 'Ada O.', action: 'Price changed', target: 'Starter monthly', change: 'Demo: monthly price updated', ip: '102.89.x.x' },
  { id: 'a2', time: 'Nov 7, 09:30', admin: 'Tolu A.', action: 'Device reset', target: 'Grace Chapel', change: 'Cleared switch cooldown', ip: '102.89.x.x' },
  { id: 'a3', time: 'Nov 6, 17:12', admin: 'Ada O.', action: 'Version enabled', target: 'NIV', change: 'Off → On', ip: '102.89.x.x' },
  { id: 'a4', time: 'Nov 6, 15:40', admin: 'Tolu A.', action: 'Song removed', target: 'Great Is Thy Faithfulness', change: 'Takedown request', ip: '41.58.x.x' },
  { id: 'a5', time: 'Nov 6, 11:05', admin: 'Ada O.', action: 'Policy published', target: 'Privacy policy', change: 'v3 → v4 draft saved', ip: '102.89.x.x' },
  { id: 'a6', time: 'Nov 5, 16:22', admin: 'Ada O.', action: 'Key replaced', target: 'Speech provider', change: 'API key rotated', ip: '102.89.x.x' },
  { id: 'a7', time: 'Nov 5, 10:18', admin: 'Tolu A.', action: 'Subscription extended', target: 'Redeemed Fellowship', change: '+14 days', ip: '41.58.x.x' },
  { id: 'a8', time: 'Nov 4, 14:09', admin: 'Ada O.', action: 'Payment override', target: 'VF-4A1D07', change: 'Pending → Verified (reason added)', ip: '102.89.x.x' },
];

/** Made-up examples for demo mode. The release is an unpublished draft with no files. */
const obs: { overview: ObsAdminOverview; connections: ObsAdminConnections; events: ObsAdminEvent[]; releases: ObsAdminRelease[] } = {
  overview: {
    connections: 1,
    online: 1,
    averageLatencyMs: 42,
    pluginVersions: [{ label: '1.0.0', count: 1 }],
    obsVersions: [{ label: '32.2.2', count: 1 }],
    systems: [{ label: 'windows', count: 1 }],
    errors24h: [{ label: 'auth_failed: invalid_grant', count: 1 }],
    policy: { minimumPluginVersion: null, notice: null },
  },
  connections: {
    total: 1,
    items: [
      { id: 'demo-obs', userId: 'demo', church: 'Grace Chapel', clientName: 'Sound desk PC', os: 'windows', osVersion: '11', arch: 'x64', obsVersion: '32.2.2', pluginVersion: '1.0.0', online: true, latencyMs: 42, status: 'ACTIVE', revokedReason: null, createdAt: '2026-11-29T09:00:00.000Z', lastActiveAt: '2026-11-30T10:42:00.000Z' },
    ],
  },
  events: [
    { id: 'e1', at: '2026-11-30T10:40:00.000Z', kind: 'connected', code: null, userId: 'demo', connectionId: 'demo-obs', pluginVersion: '1.0.0', obsVersion: '32.2.2', os: 'windows' },
    { id: 'e2', at: '2026-11-30T09:12:00.000Z', kind: 'auth_failed', code: 'invalid_grant', userId: null, connectionId: null, pluginVersion: '1.0.0', obsVersion: '32.2.2', os: 'windows' },
  ],
  releases: [
    { id: 'demo-release', version: '0.9.0', support: 'SUPPORTED', published: false, minObsVersion: '32.0.0', maxObsVersion: null, notes: '', knownIssues: '', artifacts: [], publishedAt: null, createdAt: '2026-11-28T09:00:00.000Z', updatedAt: '2026-11-28T09:00:00.000Z' },
  ],
};

export const demo = { customers, payments, paymentKpis, overview, pricing, coverage, translations, songReviews, takedowns, providers, inbox, languages, team, seo, legal, health, bibleSource, audit, obs };
