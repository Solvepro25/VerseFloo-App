# Frontend page inventory

Every page that exists in the three VerseFloo Next.js applications, taken from the `page.tsx` files on branch `feature/frontend` (commit `e8e1363`, 2026-11-25). Nothing here was re-converted from HTML: these are the existing App Router pages.

**Spec names and real paths.** The master prompt calls the apps `landing-page/`, `main-app/` and `admin-dashboard/`. In this monorepo they live at `apps/landing`, `apps/app` and `apps/admin`. Per the prompt's rule "inspect the actual directory structure and adapt to it", the folders were kept and only the ZIP files use the prompt's names (see `DECISIONS.md` D1).

Route groups in parentheses, such as `(account)`, do not appear in the URL.

## landing-page (`apps/landing`, versefloo.com)

| # | Route | File | Purpose |
|---|---|---|---|
| L1 | `/` | `app/page.tsx` | Home. One long page with anchored sections: hero, `#features`, `#how-it-works`, `#bible-versions`, `#pricing`, `#faq`, `#support` (contact form). The header links to each section. |
| L2 | `/privacy` | `app/privacy/page.tsx` | Privacy policy (Markdown in `content/legal/privacy.md`). |
| L3 | `/terms` | `app/terms/page.tsx` | Terms of service (`content/legal/terms.md`). |
| L4 | `/refund` | `app/refund/page.tsx` | Refund policy (`content/legal/refund.md`). |
| L5 | any unknown path | `app/not-found.tsx` | Branded 404. |
| L6 | `/sitemap.xml`, `/robots.txt`, `/opengraph-image` | metadata routes | SEO. |

The prompt lists "register, verify-email/OTP, login, device switching, trial started/ended and terms-update gate" under the landing site. These pages already exist in the customer app (rows A1–A9 below), because the session cookie belongs to `app.versefloo.com`. The landing CTAs link to them. They were not moved (`DECISIONS.md` D2).

## main-app (`apps/app`, app.versefloo.com)

| # | Route | File | Purpose |
|---|---|---|---|
| A1 | `/setup` | `(onboarding)/setup/page.tsx` | Get started, step 1 of 2: church details and consent to Terms/Privacy. Accepts `?plan=`. |
| A2 | `/confirm-email` | `(auth)/confirm-email/page.tsx` | Step 2 of 2: enter the 6-digit email code (signup or sign-in), resend with cooldown. |
| A3 | `/sign-in` | `(auth)/sign-in/page.tsx` | Sign in: email, then code. |
| A4 | `/trial-started` | `(onboarding)/trial-started/page.tsx` | Free trial started (7 days, 1 talk hour, KJV). |
| A5 | `/trial-ended` | `(onboarding)/trial-ended/page.tsx` | Trial ended: choose a plan. |
| A6 | `/plan` | `(onboarding)/plan/page.tsx` | Plan and payment: plan + monthly/annual, hand-off to Paystack checkout. |
| A7 | `/payment-result` | `(onboarding)/payment-result/page.tsx` | Payment result: polls the payment status until verified by the API. |
| A8 | `/switch-device` | `(account)/switch-device/page.tsx` | Existing-device check and switch: code, emergency switch. |
| A9 | `/switch-device/unavailable` | `(account)/switch-device/unavailable/page.tsx` | Switch not available yet (cooldown or yearly limit). |
| A10 | `/terms-update` | `(account)/(shell)/terms-update/page.tsx` | Terms-update gate: list of changes, accept to continue. |
| A11 | `/account/status` | `(account)/account/status/page.tsx` | Account and subscription states (trial ended, grace, expired, paused). |
| A12 | `/console` | `(console)/(shell)/console/page.tsx` | Live console (the app dashboard): listen, suggestions, now showing, song following, controls. |
| A13 | `/console/first-run` | `(console)/(shell)/console/first-run/page.tsx` | First run and microphone permission. |
| A14 | `/console/status` | `(console)/(shell)/console/status/page.tsx` | Console warnings and degraded modes. |
| A15 | `/audience-link` | `(console)/audience-link/page.tsx` | Audience link management: link, QR, copy, open, reset. |
| A16 | `/present/[code]` | `(console)/present/[code]/page.tsx` | Audience (projector) screen, opened from the link. Read-only. |
| A17 | `/audience/[mode]` | `(console)/audience/[mode]/page.tsx` | Audience screen started in a given mode (`scripture`, `lyrics`, `waiting`). |
| A18 | `/songs` | `(library)/(shell)/songs/page.tsx` | Song library: search, rights filter, add to set, contribute a song. |
| A19 | `/songs/[id]` | `(library)/(shell)/songs/[id]/page.tsx` | Song details: stanzas, add/remove from set, report. |
| A20 | `/songs/mine` | `(library)/(shell)/songs/mine/page.tsx` | My songs: set and contributions with status. |
| A21 | `/bible-versions` | `(library)/(shell)/bible-versions/page.tsx` | Bible library and versions: in use, default, locked by plan. |
| A22 | `/history` | `(library)/(shell)/history/page.tsx` | Service history: stats and per-service items. |
| A23 | `/usage` | `(account)/(shell)/usage/page.tsx` | Usage and plan: hours used, change plan, cancel. |
| A24 | `/billing` | `(account)/(shell)/billing/page.tsx` | Billing and receipts. |
| A25 | `/settings` | `(account)/(shell)/settings/page.tsx` | Settings: church details, presentation (theme, microphone), device, support contact. |
| A26 | `/settings/data` | `(account)/(shell)/settings/data/page.tsx` | Export and delete data. |
| A27 | `/offline` | `app/offline/page.tsx` | PWA offline fallback. |
| A28 | `/sw.js` | `app/sw.js/route.ts` | Service worker (versioned per build). |

"Devices" and "support" from the prompt's list are sections of Settings (A25) plus the device pages A8/A9. There is no separate dashboard page: the console is the app's home (`/` redirects there).

## admin-dashboard (`apps/admin`, admin.versefloo.com)

| # | Route | File | Purpose | Role |
|---|---|---|---|---|
| D1 | `/login` | `login/page.tsx` | Email, password, authenticator code; recovery-code sign-in. | public |
| D2 | `/login/authenticator` | `login/authenticator/page.tsx` | Authenticator setup (QR) and recovery codes on first login. | staff (setup pending) |
| D3 | `/overview` | `(dashboard)/overview/page.tsx` | KPIs, weekly revenue, tiers, items needing attention. | staff |
| D4 | `/users` | `(dashboard)/users/page.tsx` | Customers list, search, filters and a detail panel with account actions. | staff (some actions super) |
| D5 | `/payments` | `(dashboard)/payments/page.tsx` | Payments list and KPIs. | staff |
| D6 | `/payments/override` | `(dashboard)/payments/override/page.tsx` | Manual payment override with reason. | super |
| D7 | `/plans` | `(dashboard)/plans/page.tsx` | Plans and pricing, billing, device and trial rules. | super |
| D8 | `/coverage` | `(dashboard)/coverage/page.tsx` | Bible coverage matrix (versions × plans). | super |
| D9 | `/bible-translations` | `(dashboard)/bible-translations/page.tsx` | Translations: source, rights, import, activation. | super |
| D10 | `/bible-source` | `(dashboard)/bible-source/page.tsx` | Bible API config for one translation (`?code=`): ID, cache, attribution, tests, usage. | super |
| D11 | `/songs` | `(dashboard)/songs/page.tsx` | Song catalogue: review queue, reported, all songs. | staff |
| D12 | `/takedowns` | `(dashboard)/takedowns/page.tsx` | Takedown requests. | staff |
| D13 | `/support` | `(dashboard)/support/page.tsx` | Support inbox. | staff |
| D14 | `/seo` | `(dashboard)/seo/page.tsx` | Landing SEO. | super |
| D15 | `/legal` | `(dashboard)/legal/page.tsx` | Legal pages: draft, versions, publish. | super |
| D16 | `/ai-providers` | `(dashboard)/ai-providers/page.tsx` | Speech and reasoning providers, model IDs, keys, thresholds, tests. | super |
| D17 | `/languages` | `(dashboard)/languages/page.tsx` | Presentation languages and evaluation. | super |
| D18 | `/health` | `(dashboard)/health/page.tsx` | System health. | staff |
| D19 | `/audit-log` | `(dashboard)/audit-log/page.tsx` | Audit log. | super |
| D20 | `/team` | `(dashboard)/team/page.tsx` | Admin team, invites, 2FA reset. | super |

Role column follows `apps/admin/lib/permissions.ts` (design screen 66). Totals: landing 4 pages (+404 and metadata routes), main app 26 pages (+offline, service worker), admin 20 pages.
