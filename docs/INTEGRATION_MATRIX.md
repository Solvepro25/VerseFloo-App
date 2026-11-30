# Integration matrix

Frontend screen → service function → backend endpoint. Status is updated as integration progresses.

Status legend: **Wired** (frontend HTTP adapter calls the endpoint; backend implements it) · **Tested (API tests)** (Vitest integration/WebSocket suite hits the endpoint, run 2026-11-27, 120/120 passing) · **Tested (E2E)** (Playwright live journey through the real UI, API and PostgreSQL, 4/4 passing). Live mode only; mock mode remains for development. Real third-party providers are mocked (see INTEGRATIONS.md).

| Screen | Service function | Endpoint | Status |
|---|---|---|---|
| L1 pricing | `pricingService.listPlans` | `GET /v1/public/plans` | Tested (E2E + API tests) |
| L1 contact | `supportService.sendMessage` | `POST /v1/public/contact` | Tested (API tests) · Wired |
| L2–L4 legal | `legalService.get` | `GET /v1/public/legal/:type` | Tested (API tests) · Wired |
| A1 setup | `accountService.setup` | `POST /v1/auth/signup/start` | Tested (E2E + API tests) |
| A2 confirm | `authService.verifyCode` | `POST /v1/auth/signup/verify` · `POST /v1/auth/login/verify` | Tested (E2E + API tests) |
| A2 resend | `authService.sendCode` | `POST /v1/auth/otp/resend` | Tested (API tests) · Wired |
| A3 sign in | `authService.sendCode(signin)` | `POST /v1/auth/login/start` | Tested (API tests) · Wired |
| all | session refresh | `POST /v1/auth/refresh` | Tested (API tests) · Wired |
| all | `authService.signOut` | `POST /v1/auth/logout` | Tested (API tests) · Wired |
| A10 terms | `accountService.getTerms` / `acceptTerms` | `GET /v1/auth/me` · `POST /v1/auth/terms/accept` | Tested (API tests) · Wired |
| A4/A5/A11/A23 | `accountService.getSubscription` | `GET /v1/billing/overview` | Tested (E2E + API tests) |
| A23 usage | `accountService.getUsage` | `GET /v1/usage` · `GET /v1/usage/history` | Tested (API tests) · Wired |
| A6 plan | `billingService.listPlans` / `checkout` | `GET /v1/public/plans` · `POST /v1/billing/checkout` | Tested (E2E + API tests) |
| A7 result | `billingService.getPaymentStatus` | `GET /v1/billing/payments/:reference` | Tested (E2E + API tests) |
| A23 | `changePlan` / `cancelSubscription` / `resume` | `POST /v1/billing/change-plan` · `/cancel` · `/resume` | Tested (API tests) · Wired |
| A11 | `renew` | `POST /v1/billing/renew` | Tested (API tests) · Wired |
| A24 | `listReceipts` / download / `updatePayment` | `GET /v1/billing/receipts` · `GET /v1/billing/receipts/:id/download` · `POST /v1/billing/update-payment` | Wired · API tested |
| — | Paystack webhook | `POST /v1/billing/webhooks/paystack` | Tested (API tests) · Wired |
| A8/A9 | `getDevice` | `GET /v1/devices/current` · `GET /v1/devices/switch/availability` | Tested (API tests) · Wired |
| A8 | `sendCode(switch-device)` / `switchDevice` | `POST /v1/devices/switch/start` · `/switch/confirm` | Tested (API tests) · Wired |
| A8 | emergency switch | `POST /v1/devices/emergency-switch` · `/cancel` · `GET /v1/devices/emergency-switch` · `GET .../confirm/:token` | Tested (API tests) · Wired |
| A25 | `getAccount` / `updateSettings` | `GET/PUT /v1/account` · `GET/PUT /v1/settings/presentation` | Tested (API tests) · Wired |
| A25 | in-app support | `POST /v1/support/messages` | Tested (API tests) · Wired |
| A26 | export | `POST /v1/data/export` · `GET /v1/data/export/latest` | Tested (API tests) · Wired |
| A26 | delete | `POST /v1/data/delete/start` · `/confirm` | Tested (API tests) · Wired |
| A18 | `searchSongs` | `GET /v1/songs` | Tested (E2E + API tests) |
| A18 | `submitSong` (with credits) | `POST /v1/songs` | Tested (E2E + API tests) |
| A19 | `getSong` / `updateSong` / `reportSong` | `GET /v1/songs/:id` · `PUT /v1/songs/:id` · `POST /v1/songs/:id/report` | Tested (API tests) · Wired |
| A18/A19 | `addToSet` / `removeFromSet` | `POST /v1/songs/:id/add` · `DELETE /v1/songs/:id/remove` | Tested (API tests) · Wired |
| A20 | `listSet` / `listContributions` | `GET /v1/songs/mine` | Tested (E2E + API tests) |
| A21 | versions | `GET /v1/bibles` · `PUT /v1/bibles/default` · `PATCH /v1/bibles/:code` | Tested (API tests) · Wired |
| A12 | `getVerse` | `GET /v1/bibles/:code/passage` | Tested (API tests) · Wired |
| A22 | history | `GET /v1/history` · `GET /v1/history/:id` | Tested (API tests) · Wired |
| A12 | live console | `GET /v1/live/ws` (WebSocket) | Tested (API tests) · Wired |
| A15 | audience link | `GET /v1/audience-link` · `POST /v1/audience-link/reset` | Tested (API tests) · Wired |
| A16/A17 | projector | `GET /v1/audience/ws?token=` (WebSocket, read-only) | Tested (API tests) · Wired |
| D1/D2 | admin auth | `/v1/admin/auth/{login,recovery,totp,totp/confirm,me,session}` | Tested (E2E + API tests) |
| D3 | overview | `GET /v1/admin/overview` | Tested (API tests) · Wired |
| D4 | users | `GET /v1/admin/customers` · `GET .../customers.csv` · `POST .../customers/:id/actions` | Tested (API tests) · Wired |
| D5/D6 | payments | `GET /v1/admin/payments` · `.csv` · `POST .../:reference/reverify` · `POST .../:reference/override` | Tested (API tests) · Wired |
| D7 | pricing | `GET/PUT /v1/admin/pricing` · `GET /v1/admin/pricing/history` | Tested (E2E + API tests) |
| D8 | coverage | `GET/PUT /v1/admin/coverage` | Tested (API tests) · Wired |
| D9 | translations | `GET/PATCH /v1/admin/bible/translations` · `POST .../:code/import` | Wired · API tested |
| D10 | Bible source | `GET/PUT /v1/admin/bible/sources/:code` · `POST .../test` · `PUT /v1/admin/keys/bible` | Wired · API tested |
| D11 | song moderation | `GET /v1/admin/songs/reviews` · `POST .../reviews/:id` | Tested (API tests) · Wired |
| D12 | takedowns | `GET /v1/admin/songs/takedowns` · `POST .../takedowns/:id` | Tested (API tests) · Wired |
| D13 | support | `GET /v1/admin/support/messages` · `PATCH .../:id` · `POST .../:id/reply` | Tested (API tests) · Wired |
| D14 | SEO | `GET/PUT /v1/admin/seo` · `PUT /v1/admin/seo/image` | Wired · API tested |
| D15 | legal | `GET /v1/admin/legal/:slug` · `PUT .../draft` · `POST .../publish` | Tested (API tests) · Wired |
| D16 | providers | `GET/PUT /v1/admin/providers` · `POST .../test` · `PUT /v1/admin/keys/:slot` | Tested (API tests) · Wired |
| D17 | languages | `GET/PUT /v1/admin/languages` · `POST .../evaluate` | Wired · API tested |
| D18 | health | `GET /v1/admin/health` · `POST /v1/admin/health/errors/:id/resolve` | Wired · API tested |
| D19 | audit | `GET /v1/admin/audit` · `.csv` · `GET /v1/admin/audit/verify` | Tested (E2E + API tests) |
| D20 | team | `GET/POST /v1/admin/staff` · `PATCH .../:id` · `POST .../:id/reset-2fa` · `POST .../:id/resend` | Wired · API tested |
