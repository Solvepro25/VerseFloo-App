/**
 * Every design screen → the URL that renders it. Used by the route, overflow, a11y and visual
 * suites and by the final report. `path` may carry the review query (?states=all, ?demo=…)
 * that reproduces the exact design state with mock data.
 */
export type AppName = 'landing' | 'app' | 'admin';
export type ScreenRoute = { screen: number; app: AppName; path: string; name: string; expect404?: boolean };

export const ports: Record<AppName, number> = { landing: 3000, app: 3001, admin: 3002 };
export const baseUrl = (app: AppName) => process.env[`${app.toUpperCase()}_URL`] ?? `http://localhost:${ports[app]}`;

const L = (screen: number, path: string, name: string, extra: Partial<ScreenRoute> = {}): ScreenRoute => ({ screen, app: 'landing', path, name, ...extra });
const A = (screen: number, path: string, name: string): ScreenRoute => ({ screen, app: 'app', path, name });
const D = (screen: number, path: string, name: string): ScreenRoute => ({ screen, app: 'admin', path, name });

export const screens: ScreenRoute[] = [
  // landing (desktop / tablet / mobile share one route each)
  L(75, '/', 'Homepage, desktop'), L(76, '/', 'Homepage, tablet'), L(77, '/', 'Homepage, mobile'),
  L(78, '/privacy', 'Privacy policy, desktop'), L(79, '/privacy', 'Privacy policy, tablet'), L(80, '/privacy', 'Privacy policy, mobile'),
  L(81, '/terms', 'Terms of service, desktop'), L(82, '/terms', 'Terms of service, tablet'), L(83, '/terms', 'Terms of service, mobile'),
  L(84, '/refund', 'Refund policy, desktop'), L(85, '/refund', 'Refund policy, tablet'), L(86, '/refund', 'Refund policy, mobile'),
  L(87, '/this-page-does-not-exist', 'Page not found, desktop', { expect404: true }),
  L(88, '/this-page-does-not-exist', 'Page not found, tablet', { expect404: true }),
  L(89, '/this-page-does-not-exist', 'Page not found, mobile', { expect404: true }),
  // app: get started
  A(18, '/sign-in', 'Sign in, desktop'), A(24, '/sign-in', 'Sign in, tablet'),
  A(12, '/setup', 'Set up, first launch'), A(2, '/setup', 'Set up, tablet'),
  A(28, '/confirm-email', 'Confirm email, desktop'), A(3, '/confirm-email', 'Confirm email, tablet'),
  A(36, '/plan', 'Plan and payment, desktop'), A(4, '/plan', 'Plan and payment, tablet'),
  A(5, '/trial-started?demo=trialing', 'Free trial started, desktop'), A(8, '/trial-started?demo=trialing', 'Free trial started, tablet'),
  A(6, '/trial-ended?demo=trial-ended', 'Trial ended, desktop'), A(9, '/trial-ended?demo=trial-ended', 'Trial ended, tablet'),
  A(7, '/payment-result?states=all', 'Payment result, desktop'), A(10, '/payment-result?states=all', 'Payment result, tablet'),
  // app: console
  A(39, '/console/first-run?states=all', 'Console: first run and microphone, desktop'), A(54, '/console/first-run?states=all', 'Console: first run and microphone, tablet'),
  A(0, '/console?demo=active', 'Live console, desktop'), A(1, '/console?demo=active', 'Live console, tablet'),
  A(48, '/console?demo=trialing', 'Live console during the trial, desktop'), A(59, '/console?demo=trialing', 'Live console during the trial, tablet'),
  A(46, '/console/status?states=all', 'Console: warnings and degraded modes, desktop'), A(58, '/console/status?states=all', 'Console: warnings and degraded modes, tablet'),
  A(38, '/audience-link', 'Audience link, desktop'), A(53, '/audience-link', 'Audience link, tablet'),
  A(47, '/audience/scripture', 'Audience screen: scripture'), A(49, '/audience/lyrics', 'Audience screen: lyrics'), A(51, '/audience/waiting', 'Audience screen: waiting'),
  // app: library
  A(11, '/songs?demo=active', 'Song library, desktop'), A(17, '/songs?demo=active', 'Song library, tablet'),
  A(31, '/songs/amazing-grace', 'Song detail, desktop'), A(41, '/songs/amazing-grace', 'Song detail, tablet'),
  A(32, '/songs/mine', 'My songs, desktop'), A(42, '/songs/mine', 'My songs, tablet'),
  A(14, '/bible-versions?demo=active', 'Bible versions, desktop'), A(15, '/bible-versions?demo=active', 'Bible versions, tablet'),
  A(50, '/bible-versions?demo=trialing', 'Bible versions during the trial, desktop'), A(60, '/bible-versions?demo=trialing', 'Bible versions during the trial, tablet'),
  A(37, '/history?demo=active', 'Service history, desktop'), A(52, '/history?demo=active', 'Service history, tablet'),
  // app: account
  A(13, '/usage?demo=active', 'Usage and plan, desktop'), A(29, '/usage?demo=active', 'Usage and plan, tablet'),
  A(27, '/settings', 'Settings, desktop'), A(16, '/settings', 'Settings, tablet'),
  A(19, '/account/status?states=all', 'Account and subscription states, desktop'), A(33, '/account/status?states=all', 'Account and subscription states, tablet'),
  A(21, '/billing?demo=active', 'Billing and receipts, desktop'), A(34, '/billing?demo=active', 'Billing and receipts, tablet'),
  A(20, '/switch-device', 'Switch device, desktop'), A(25, '/switch-device', 'Switch device, tablet'),
  A(22, '/switch-device/unavailable?states=all', 'Switch not available, desktop'), A(26, '/switch-device/unavailable?states=all', 'Switch not available, tablet'),
  A(23, '/terms-update', 'Terms update, desktop'), A(35, '/terms-update', 'Terms update, tablet'),
  A(30, '/settings/data', 'Export and delete data, desktop'), A(40, '/settings/data', 'Export and delete data, tablet'),
  // admin
  D(43, '/login', 'Admin login'), D(72, '/login/authenticator', 'Admin: authenticator setup and recovery'),
  D(44, '/overview', 'Admin: Overview'), D(45, '/users', 'Admin: Users'), D(55, '/payments', 'Admin: Payments'),
  D(74, '/payments/override?ref=VF-4A1D07', 'Admin: payment override'), D(56, '/plans', 'Admin: Plans and pricing'),
  D(57, '/coverage', 'Admin: Coverage'), D(61, '/bible-translations', 'Admin: Bible translations'), D(62, '/songs', 'Admin: Song catalogue'),
  D(63, '/ai-providers', 'Admin: AI providers'), D(64, '/support', 'Admin: Support inbox'), D(65, '/languages', 'Admin: Languages'),
  D(66, '/team', 'Admin: Admin team'), D(67, '/seo', 'Admin: Landing SEO'), D(68, '/legal', 'Admin: Legal pages'),
  D(69, '/health', 'Admin: System health'), D(70, '/takedowns', 'Admin: Takedown requests'), D(71, '/bible-source?code=NIV', 'Admin: Bible source (API)'),
  D(73, '/audit-log', 'Admin: Audit log'),
];

/** Unique paths per app (a route renders several screens). */
export function routesFor(app: AppName): Array<{ path: string; expect404?: boolean }> {
  const seen = new Map<string, boolean | undefined>();
  for (const s of screens) if (s.app === app) seen.set(s.path, s.expect404);
  const extra: Record<AppName, string[]> = {
    landing: [],
    app: ['/offline', '/present/K7F2-93QA', '/console/first-run', '/console/status', '/payment-result', '/account/status', '/switch-device/unavailable'],
    admin: ['/songs?tab=all', '/legal?page=terms', '/legal?page=refund'],
  };
  for (const p of extra[app]) if (!seen.has(p)) seen.set(p, undefined);
  return [...seen].map(([path, expect404]) => ({ path, expect404 }));
}

export const WIDTHS = [360, 375, 390, 430, 768, 820, 1024, 1280, 1440, 1920] as const;
