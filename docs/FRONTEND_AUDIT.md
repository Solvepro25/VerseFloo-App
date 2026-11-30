# Frontend audit

Phase 0 audit of the three existing VerseFloo Next.js apps, taken from the code on 2026-11-26. For each page it lists the components, interactions, frontend service calls, the backend endpoint each call needs (from the master prompt §8 and §14), and what was missing or assumed. Page IDs (L1, A1, D1 …) match `FRONTEND_PAGE_INVENTORY.md`. Gaps marked **GAP** were closed in later phases; see `INTEGRATION_MATRIX.md` for status.

## 1. Architecture found

| Area | Finding |
|---|---|
| Monorepo | pnpm 10 workspace: `apps/landing`, `apps/app`, `apps/admin`, plus `packages/ui` (primitives, icons), `packages/tokens` (CSS tokens, self-hosted Plus Jakarta Sans), `packages/config` (brand, URLs), `packages/api-types` (Zod schemas + `apiRequest` client), `tests` (Playwright). |
| Framework | Next.js 15.5 App Router, React 19, TypeScript strict, Tailwind CSS 4. |
| Libraries | React Hook Form + Zod resolvers, TanStack Query, Zustand (console store), `qrcode`. Framer Motion and Lucide React are **not** used: icons are a generated module from the design (`packages/ui/src/icons.tsx`) and motion is CSS. Kept as is (`DECISIONS.md` D6). |
| Service layer | One interface per area with an HTTP adapter and a mock adapter. App: `apps/app/services/{types,http,mock,index}.ts`; admin: `apps/admin/services/index.ts` + `mock-data.ts`; landing: `apps/landing/services/support.ts`. Selection: `NEXT_PUBLIC_USE_MOCKS=true` or no `NEXT_PUBLIC_API_URL` ⇒ mock. **GAP:** prompt requires `NEXT_PUBLIC_API_MODE=live` as default. |
| HTTP client | `apiRequest()` in `packages/api-types/src/client.ts`: `credentials: 'include'`, Zod-validates responses, maps the error envelope. **GAP:** no session refresh, no CSRF header, error envelope uses `fields` (prompt: `details`). |
| Auth state | Customer: httpOnly cookie checked by `middleware.ts` (presence only). Admin: `lib/session.tsx` (React context from `GET /auth/me`) + middleware. |
| Realtime | Audience transport interface (`apps/app/lib/audience-transport.ts`) with BroadcastChannel (same browser) and WebSocket (`NEXT_PUBLIC_REALTIME_URL`). Console microphone (`lib/use-microphone.ts`) does level metering only. **GAP:** no audio streaming, no live-session WebSocket client. |
| PWA | App only: `app/manifest.ts`, `app/sw.js/route.ts` (versioned SW, network-only for API, offline fallback `/offline`), `components/PwaManager.tsx`, icons under `app/icons`. **GAP:** landing and admin have no manifest or service worker. |
| Branding | `packages/config/src/index.ts` is the single brand module (VerseFloo, versefloo.com, support@versefloo.com). An ESLint rule blocks the old brand in string literals. **GAP:** no `no-reply@versefloo.com` constant; remaining placeholders `[COMPANY NAME]`, `[SUPPORT PHONE]`, `[HELP CENTRE LINK]` are owner values (see `PLACEHOLDERS.md`). |
| Pricing | **GAP (spec violation):** `packages/config` hardcodes Starter monthly `$29.99` and reads prices from `NEXT_PUBLIC_PRICE_*` env vars. Landing pricing and the app plan picker render these constants. Must come from `GET /v1/public/plans`. |
| Song credits | **GAP:** `SongSubmission` has title, language, lyrics, rightsConfirmed only. No author, credits or permission-source fields; no credits on detail, My Songs or admin review. |
| Sentry | **GAP:** not present in any app. |
| Responsive | Breakpoints: phone < 700 ≤ tablet < 1100 ≤ desktop (app/landing); admin sidebar → drawer below 1000 px. Tables scroll in their card. Verified earlier by Playwright overflow tests at 390/820/1280. |

## 2. User journeys (actual routes)

1. **Get started:** landing `/` → "Start free trial" (`appLinks.startTrial`) → app `/setup` (details + consent) → `/confirm-email` (6-digit code) → `/trial-started` → `/console` (live console) → `/audience-link` → `/present/[code]` on the projector → `/songs` → `/bible-versions` → `/usage` and `/billing` → `/settings`.
2. **Sign in:** landing header "Sign in" → app `/sign-in` (email) → `/confirm-email` (code) → existing-device check: if another device is active the API answers `next: switch-device` → `/switch-device` (code or emergency switch, or `/switch-device/unavailable`) → `/console`. If new terms are published the API answers `next: terms-update` → `/terms-update`.
3. **Admin:** `/login` (email, password, authenticator code; or recovery code) → first login: `/login/authenticator` (QR + recovery codes) → `/overview` → modules in the sidebar (filtered by role).

## 3. Page-by-page

### landing-page

| Page | Components | Interactions and validation | Service calls → endpoint | Missing or assumed |
|---|---|---|---|---|
| L1 `/` | `SiteHeader` (sticky, mobile menu), `Sections.tsx` (hero, features, how it works, Bible versions, pricing with monthly/annual toggle, FAQ accordion, support), `ContactForm` (RHF + `ContactRequest`), `SiteFooter` | Anchor nav, mobile menu, billing toggle, accordion, contact form (name, email, message ≥10) | `supportService.sendMessage` → `POST /v1/public/contact` | **GAP** prices from config instead of `GET /v1/public/plans`; no unavailable state. SEO metadata is static (admin "Landing SEO" not read). FAQ answers 2–6 are placeholders (owner copy). |
| L2–L4 legal | `LegalPage` (Markdown renderer, TOC) | None | none (static Markdown) | Published versions from admin "Legal pages" are not read. **GAP:** read `GET /v1/public/legal/:type`, fall back to bundled Markdown. |
| L5 404 | header/footer | Links home | – | – |

### main-app

| Page | Components | Interactions and validation | Service calls → endpoint | Missing or assumed |
|---|---|---|---|---|
| A1 `/setup` | `SetupForm`, `StandaloneShell` | RHF + `SetupRequest` (name, email, city, country, language, default version, licence no., consent unticked) | `accountService.setup` → `POST /v1/auth/signup/start` | Existing adapter posts to `/v1/account/setup` then `/v1/auth/code`; prompt has one `signup/start`. |
| A2 `/confirm-email` | `ConfirmEmail`, `OtpInput` | 6 boxes, paste, resend countdown 60 s | `authService.verifyCode` → `POST /v1/auth/signup/verify` or `/login/verify`; `sendCode` → `POST /v1/auth/otp/resend` | Device fingerprint not sent. **GAP:** add device label + fingerprint. |
| A3 `/sign-in` | `SignInForm` | Email validation | `authService.sendCode(signin)` → `POST /v1/auth/login/start` | – |
| A4/A5 trial | `AccountStates` | CTAs | `accountService.getSubscription` → `GET /v1/billing/overview` | – |
| A6 `/plan` | `PlanCheckout`, `PlanPicker` | Plan + interval, pay | `billingService.listPlans` → `GET /v1/public/plans`; `checkout` → `POST /v1/billing/checkout` | **GAP** unpriced plan must be disabled ("Price not available yet"). |
| A7 `/payment-result` | `AccountStates` | Polls every 2.5 s while pending | `getPaymentStatus` → `GET /v1/billing/payments/:reference` | – |
| A8/A9 switch device | `AccountStates`, `OtpInput` | Code, emergency request/cancel | `sendCode(switch-device)` → `POST /v1/devices/switch/start`; `switchDevice` → `POST /v1/devices/switch/confirm`; `getDevice` → `GET /v1/devices/current` + `GET /v1/devices/switch/availability`; emergency → `POST /v1/devices/emergency-switch`, `/cancel` | – |
| A10 `/terms-update` | `AccountStates` | Consent checkbox | `getTerms` → `GET /v1/auth/me` (terms block); `acceptTerms` → `POST /v1/auth/terms/accept` | – |
| A11 `/account/status` | `AccountStates` | Renew/upgrade links | `getSubscription` → `GET /v1/billing/overview`; renew → `POST /v1/billing/renew`; resume → `POST /v1/billing/resume` | – |
| A12 `/console` | `LiveConsole`, `Waveform`, `Warnings`, Zustand `console-store` | Speak now/stop, auto/manual, accept/dismiss suggestion, next/previous verse, clear, version switch, stanza next/previous, wake lock, audience presence | Polls `consoleService.getSuggestions/getSongFollow/getStatus` (`/v1/console/*`), `getVerse` | **GAP:** no live WebSocket (`/v1/live/ws`), no AudioWorklet PCM streaming, no usage ticks or forced logout handling. |
| A13 first run | `FirstRun` | Microphone permission states | – | – |
| A14 status | `Warnings` | – | live `warning` events | Driven by WebSocket after integration. |
| A15 `/audience-link` | `AudienceLink` | Copy, QR, open in new window, reset with confirm | `getAudienceLink` → `GET /v1/audience-link`; `resetAudienceLink` → `POST /v1/audience-link/reset` | – |
| A16/A17 projector | `AudienceScreen`, `use-audience` | Theme, waiting/reconnecting | Audience transport → `GET /v1/audience/ws?token=` (read-only) | Realtime URL env is `NEXT_PUBLIC_REALTIME_URL`; prompt names `NEXT_PUBLIC_WS_URL` (both accepted after integration). Credits line when rights require it: **GAP**. |
| A18 `/songs` | `SongLibrary` (search, rights filter, contribute dialog) | Debounced search, add/remove set, contribute form | `searchSongs` → `GET /v1/songs`; `addToSet` → `POST /v1/songs/:id/add`; `removeFromSet` → `DELETE /v1/songs/:id/remove`; `submitSong` → `POST /v1/songs` | **GAP:** form lacks author, Credits (label/placeholder/helper from §7), permission-source; language filter. |
| A19 `/songs/[id]` | `SongDetail` | Add/remove, report dialog (reason, details) | `getSong` → `GET /v1/songs/:id`; `reportSong` → `POST /v1/songs/:id/report` | **GAP:** credits not shown; edit/resubmit for own song (`PUT /v1/songs/:id`). |
| A20 `/songs/mine` | `MySongs` | Remove from set, view status | `listSet` + `listContributions` → `GET /v1/songs/mine` | **GAP:** credits column. |
| A21 `/bible-versions` | `BibleVersions` | Toggle in use, set default, locked by plan | `listVersions` → `GET /v1/bibles`; `setDefaultVersion` → `PUT /v1/bibles/default`; `setVersionInUse` → `PATCH /v1/bibles/:code` (extension) | – |
| A22 `/history` | `ServiceHistory` | Expand a service | `listServices` → `GET /v1/history`; `getServiceItems` → `GET /v1/history/:id` | – |
| A23 `/usage` | `AccountStates`/usage cards, `PlanPicker` | Change plan, cancel with confirm | `getSubscription` → `GET /v1/usage` + `/v1/billing/overview`; `changePlan` → `POST /v1/billing/change-plan`; `cancelSubscription` → `POST /v1/billing/cancel` | – |
| A24 `/billing` | `Billing` | Download receipt, update payment method | `listReceipts` → `GET /v1/billing/receipts`; download → `GET /v1/billing/receipts/:id/download`; `POST /v1/billing/update-payment` | **GAP:** update-payment button. |
| A25 `/settings` | `Settings` | RHF settings form, theme, microphone select, device card | `getAccount`/`updateSettings` → `GET/PUT /v1/account`; theme/mic → `GET/PUT /v1/settings/presentation` | Support contact is a mailto link; in-app support form → `POST /v1/support/messages`. |
| A26 `/settings/data` | `YourData`, `OtpInput` | Export, delete: code + checkbox + confirm dialog | `getExport` → `GET /v1/data/export/latest`; `requestExport` → `POST /v1/data/export`; `sendCode(delete-data)` → `POST /v1/data/delete/start`; `deleteData` → `POST /v1/data/delete/confirm` | – |

### admin-dashboard

All admin calls go through `adminService` (`apps/admin/services/index.ts`) to `/v1/admin/*`.

| Page | Components | Interactions | Service calls → endpoint | Missing or assumed |
|---|---|---|---|---|
| D1 `/login` | `LoginForm` | Email, password, TOTP; recovery tab | `login` → `POST /v1/admin/auth/login`; `loginWithRecovery` → `POST /v1/admin/auth/recovery` | Prompt flow is login > password > authenticator: one form with three fields covers it (design 43). |
| D2 authenticator | `Authenticator` (QR) | Scan, confirm code, save recovery codes | `startTotpSetup` → `POST /v1/admin/auth/totp`; `confirmTotpSetup` → `POST /v1/admin/auth/totp/confirm` | – |
| D3 overview | `Customers.tsx` (Overview) | Date range, attention links | `overview` → `GET /v1/admin/overview` | – |
| D4 users | `Customers.tsx` | Search, filter, detail panel, actions (reset device, extend, grant hours, grant/end trial, suspend) | `customers` → `GET /v1/admin/customers`; `customerAction` → `POST /v1/admin/customers/:id/actions` | **GAP:** server-side search/sort/paginate params, CSV export, unsuspend. |
| D5/D6 payments | `Customers.tsx` (Payments), `PaymentOverride` | Filter, override form (reason ≥10, checked in Paystack) | `payments` → `GET /v1/admin/payments`; `overridePayment` → `POST /v1/admin/payments/:reference/override` | **GAP:** reverify with Paystack, CSV. |
| D7 plans | `Pricing.tsx` | Edit plans, billing/device/trial rules | `pricing`/`savePricing` → `GET/PUT /v1/admin/pricing` | **GAP:** effective date, publication status, history list, annual discount stored as months free. |
| D8 coverage | `Pricing.tsx` (Coverage) | Toggle versions per tier | `coverage`/`saveCoverage` → `GET/PUT /v1/admin/coverage` | – |
| D9 translations | `Content.tsx` | Toggle on/off, import file + licence | `translations`, `setTranslation`, `importTranslation` → `/v1/admin/bible/translations*` | **GAP:** GitHub import job and status. |
| D10 Bible source | `Content.tsx` | Edit ID/cache/attribution, replace key, run tests | `bibleSource`, `saveBibleSource`, `testBibleSource`, `replaceKey(bible)` | – |
| D11 songs | `Content.tsx` | Tabs pending/reported/all; approve/reject/remove | `songReviews`, `reviewSong` → `/v1/admin/songs/reviews*` | **GAP:** credits, author, contributor, rights declaration, permission source not shown; approval must be refused without rights declaration. |
| D12 takedowns | `Content.tsx` | Remove/reject with notes | `takedowns`, `decideTakedown` | – |
| D13 support | `Site.tsx` | View, mark handled | `inbox`, `markHandled` | **GAP:** reply via Resend, CSV. |
| D14 SEO | `Site.tsx` | Edit fields, replace OG image | `seo`, `saveSeo`, `replaceShareImage` | – |
| D15 legal | `Site.tsx` | Draft, options, publish | `legal`, `saveLegalDraft`, `publishLegal` | – |
| D16 AI providers | `Platform.tsx` | Provider/model, thresholds, replace keys, test | `providers`, `saveProviders`, `testProviders`, `replaceKey` | – |
| D17 languages | `Platform.tsx` | Enable (only if listed + passed), evaluate | `languages`, `saveLanguages`, `runLanguageEvaluation` | – |
| D18 health | `Platform.tsx` | View | `health` → `GET /v1/admin/health` | **GAP:** resolve error. |
| D19 audit | `Platform.tsx` | Filter | `audit` → `GET /v1/admin/audit` | **GAP:** hash-chain verify, CSV, pagination. |
| D20 team | `Platform.tsx` | Invite, reset 2FA | `team`, `inviteStaff`, `resetStaff2fa` | **GAP:** change role, disable, resend invite; last-SUPER guard. |

## 4. Backend specification inspected

There was no separate "original backend specification" file in the repository (see memory note of 2026-11-24 and `DECISIONS.md` D3). The backend requirements were taken from:

1. `VERSEFLOO_MASTER_PROMPT.md` (§8–§16), the governing spec.
2. `docs/BACKEND.md`, the contract the frontends were built against (endpoints, auth cookies, error envelope, role matrix, mock rules).

Every functional, data, security, API and testing requirement from both is tracked in `VERIFICATION.md`.
