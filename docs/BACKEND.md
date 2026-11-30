# Backend contract (superseded)

> Superseded by `API.md` (generated from the versefloo-api OpenAPI document). Kept for history: this is the contract the frontends were first built against. Paths changed as listed in `DECISIONS.md` D5.

The three frontends talk to one HTTP API at `NEXT_PUBLIC_API_URL`. Every request and response body is defined as a Zod schema in `packages/api-types` (`app.ts`, `admin.ts`, `support.ts`, `common.ts`). The typed client is `apiRequest()` in `packages/api-types/src/client.ts`: the frontends validate every response with these schemas, so the backend should import the same package or mirror it exactly.

## Conventions

- **Base path:** `/v1`. JSON in and out, UTF-8.
- **Auth:** httpOnly, `Secure`, `SameSite=Lax` session cookies set by the API on `.versefloo.com`. The frontends send `credentials: 'include'` and never see or store a token.
  - Customers: cookie `vf_session` (name configurable via `SESSION_COOKIE_NAME`), set by `POST /v1/auth/verify`.
  - Staff: cookie `vf_admin_session` (`ADMIN_SESSION_COOKIE_NAME`), set by `POST /v1/admin/auth/login` or `/recovery`.
  - Next.js middleware only checks that the cookie exists. The API must validate the session and role on **every** request.
- **CORS:** allow the origins `https://versefloo.com`, `https://app.versefloo.com` and `https://admin.versefloo.com` with credentials.
- **Errors:** any non-2xx response returns the `ApiError` envelope:
  `{ "error": { "code": "string", "message": "human readable", "fields"?: { "<field>": "message" } } }`.
  The UI shows `message`, and shows `fields` next to inputs. Codes used by the UI: `unauthenticated` (401), `forbidden` (403), `not_found` (404), `validation` (422), `rate_limited` (429), `conflict` (409), `payment_required` (402).
- **Auditing:** every admin write must add an `AuditEntry` (admin, action, target, change, IP). Audit entries are immutable.

Auth column legend: **public** = no session · **user** = customer session · **staff** = any admin · **super** = Super Admin only.

## Public

| Method | Path | Auth | Request | Response | Notes |
|---|---|---|---|---|---|
| POST | `/v1/support/messages` | public | `ContactRequest` {name, email, message} | `ContactResponse` {id, receivedAt} | Landing contact form. Rate-limit by IP. Appears in admin Support inbox. |

## Customer app: auth and account

| Method | Path | Auth | Request | Response | Errors |
|---|---|---|---|---|---|
| POST | `/v1/auth/code` | public | `SendCodeRequest` {email, intent: signin\|trial\|switch-device\|delete-data, plan?} | `SendCodeResponse` {sentTo, resendInSeconds} | 429 |
| POST | `/v1/auth/verify` | public | `VerifyCodeRequest` {email, code: 6 digits} | `VerifyCodeResponse` {next: setup\|console\|switch-device\|terms-update\|trial-started}; **sets session cookie** | 422 wrong or expired code, 429 |
| DELETE | `/v1/auth/session` | user | – | 204 | |
| POST | `/v1/account/setup` | public | `SetupRequest` (AccountDetails + acceptTerms: true) | `Account` | 409 email exists. Creates a pending account; the code from `/auth/code` (intent `trial`) completes it. |
| GET | `/v1/account` | user | – | `Account` | |
| PUT | `/v1/account` | user | `SettingsUpdate` | `Account` | 422 |
| GET | `/v1/subscription` | user | – | `Subscription` (status trialing\|trial-ended\|active\|grace\|expired\|paused, hours, versions, dates, price) | |
| POST | `/v1/subscription/cancel` | user | – | `Subscription` (autoRenew false) | Access continues to `renewsAt`. |
| GET | `/v1/devices` | user | – | `DeviceState` | |
| POST | `/v1/devices/switch` | user | `{code}` | 204 | 409 switch not available yet (UI redirects to `/switch-device/unavailable`), 422 code |
| POST | `/v1/devices/emergency` | user | – | `DeviceState` (emergency set) | Waits 24 h and emails the old device's address. |
| DELETE | `/v1/devices/emergency` | user | – | `DeviceState` | |
| GET | `/v1/terms/status` | user | – | `TermsStatus` {version, effectiveAt, changes[], mustAccept} | The UI routes to `/terms-update` when `mustAccept`. |
| POST | `/v1/terms/accept` | user | `{version}` | 204 | |
| GET | `/v1/account/export` | user | – | `DataExport` {status none\|pending\|ready, downloadUrl, expiresInDays} | |
| POST | `/v1/account/export` | user | – | `DataExport` (pending) | Email a signed link when ready. |
| DELETE | `/v1/account` | user | `DeleteDataRequest` {code, confirm: true} | 204, clears cookie | Irreversible. Code from `/auth/code` intent `delete-data`. Keep payment records as the law requires. |

## Customer app: plans and billing (Paystack)

| Method | Path | Auth | Request | Response | Notes |
|---|---|---|---|---|---|
| GET | `/v1/plans` | public | – | `Plan[]` | Source of truth for prices (admin "Plans and pricing"). |
| POST | `/v1/billing/checkout` | user | `CheckoutRequest` {plan, billing} | `CheckoutResponse` {reference, authorizationUrl} | Initialise a Paystack transaction (Google Pay channel). The client redirects to `authorizationUrl`. Callback URL: `https://app.versefloo.com/payment-result?reference=…`. |
| GET | `/v1/billing/payments/:reference` | user | – | `PaymentStatus` {status pending\|success\|failed, planLabel, amount, nextRenewal} | Must verify with Paystack server-side. The UI polls every 2.5 s while `pending`. A payment counts **only** when verified by the API (webhook or verify call). |
| GET | `/v1/billing/receipts` | user | – | `Receipt[]` (downloadUrl signed, short-lived) | |
| POST | `/v1/paystack/webhook` | Paystack signature | Paystack event | 200 | Verify `x-paystack-signature` (HMAC SHA-512). Failures show in admin Overview and System health. |

## Customer app: library and console

| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| GET | `/v1/songs?q&rights&page` | user | `SongQuery` | `SongSearchResult` {items: SongSummary[], total, catalogueSize} |
| GET | `/v1/songs/:id` | user | – | `Song` (with stanzas) |
| POST | `/v1/songs` | user | `SongSubmission` {title, language, lyrics, rightsConfirmed: true} | `Contribution` (status in-review) |
| GET | `/v1/songs/mine` | user | – | `Contribution[]` |
| POST | `/v1/songs/:id/reports` | user | `SongReport` {reason, details?} | 204 |
| GET | `/v1/set` | user | – | `SongSummary[]` |
| PUT / DELETE | `/v1/set/:id` | user | – | `SongSummary` |
| GET | `/v1/bible/versions` | user | – | `BibleVersion[]` (state default\|in-use\|available\|locked) |
| PATCH | `/v1/bible/versions/:code` | user | `{inUse: boolean}` | `BibleVersion[]` (422 over plan limit) |
| PUT | `/v1/bible/default` | user | `{code}` | `BibleVersion[]` |
| GET | `/v1/bible/verse?ref&version` | user | – | `Verse` {reference, version, text, verified} (licensed text, never AI-generated) |
| GET | `/v1/services` | user | – | `{stats: ServiceStats, services: ServiceSummary[]}` |
| GET | `/v1/services/:id/items` | user | – | `ServiceItem[]` |
| GET | `/v1/console/suggestions` | user | – | `VerseSuggestion[]` |
| GET | `/v1/console/song` | user | – | `SongFollow \| null` |
| GET | `/v1/console/status` | user | – | `ConsoleStatus` {usingBackupSpeech, bibleSourceUnavailable, paraphrasePaused, speechSupportedForLanguage} |
| GET | `/v1/audience/link` | user | – | `AudienceLink` {code, url} |
| POST | `/v1/audience/link` | user | – | `AudienceLink` (new code; disconnects open screens) |

### Speech and realtime

- **Microphone audio** is streamed by the console to the speech pipeline over a WebSocket (not part of this frontend milestone; the console UI, permission handling, wake lock and level meter are done). Suggestions and song-following state arrive over the same socket. `GET /v1/console/*` are the polling fallbacks above.
- **Audience transport:** `NEXT_PUBLIC_REALTIME_URL` → `wss://…/audience/:code`. Each frame is one JSON `AudienceMessage` (`scripture` · `lyrics` · `waiting` · `theme` · `presence` · `sync-request`), validated with the shared schema. The console's socket is authenticated by the session cookie; projector sockets are authorised by the unguessable code only and may only receive. Without a realtime URL, the frontends use `BroadcastChannel` (same browser only) behind the same `AudienceTransport` interface (`apps/app/lib/audience-transport.ts`).

## Admin

All paths are under `/v1/admin`. **staff** = Super or Support Admin, **super** = Super Admin only (matrix on design screen 66; `apps/admin/lib/permissions.ts`).

| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| POST | `/auth/login` | public | `AdminLoginRequest` {email, password, code (TOTP)} | `AdminSession` {staff, needsTotpSetup}; sets staff cookie |
| POST | `/auth/recovery` | public | `RecoveryLoginRequest` {email, recoveryCode} | `AdminSession` (each recovery code works once) |
| POST | `/auth/totp` | staff (setup pending) | – | `TotpSetup` {otpauthUrl, recoveryCodes[]} |
| POST | `/auth/totp/confirm` | staff | `{code}` | 204 |
| GET | `/auth/me` | staff | – | `AdminSession` |
| DELETE | `/auth/session` | staff | – | 204 |
| GET | `/overview` | staff | – | `Overview` {kpis, revenueWeekly[], tiers, attention} |
| GET | `/customers` | staff | – | `CustomerList` {items, total} |
| POST | `/customers/:id/actions` | staff / **super** for suspend, grant-trial, end-trial | `CustomerAction` (reset-device · extend{days} · grant-hours{hours} · grant-trial{days} · end-trial · suspend{reason}) | `Customer` |
| GET | `/payments` | staff | – | `PaymentList` {items, kpis} |
| POST | `/payments/:reference/override` | **super** | `PaymentOverrideRequest` {reference, reason ≥10 chars, checkedInPaystack: true} | `AdminPayment` |
| GET / PUT | `/pricing` | **super** | `PricingSettings` | `PricingSettings` |
| GET / PUT | `/coverage` | **super** | `Coverage` | `Coverage` (versions with rights `missing` must stay off) |
| GET | `/bible/translations` | **super** | – | `Translation[]` |
| PATCH | `/bible/translations/:code` | **super** | `{on}` | `Translation[]` |
| POST | `/bible/translations/:code/import` | **super** | multipart: `file` (USFM/OSIS/USX), `licence` | 202 |
| GET / PUT | `/bible/sources/:code` | **super** | `BibleSource` | `BibleSource` |
| POST | `/bible/sources/:code/test` | **super** | – | `BibleSource` (tests updated) |
| GET | `/songs/reviews` | staff | – | `SongReview[]` |
| POST | `/songs/reviews/:id` | staff | `{decision: approve\|reject\|remove}` | 204 |
| GET | `/songs/takedowns` | staff | – | `Takedown[]` |
| POST | `/songs/takedowns/:id` | staff | `{decision: remove\|reject, notes}` | 204 |
| GET / PUT | `/providers` | **super** | `ProviderSettings` | `ProviderSettings` |
| POST | `/providers/test` | **super** | – | `{ok, details}` |
| PUT | `/keys/:slot` (speech\|reasoning\|bible) | **super** | `{key}` | 204. Store encrypted; never return the key. |
| GET | `/support/messages` | staff | – | `SupportMessage[]` |
| PATCH | `/support/messages/:id` | staff | `{status: handled}` | 204 |
| GET / PUT | `/languages` | **super** | `LanguageRow[]` | `LanguageRow[]` (a language may be enabled only if listed by a provider and its test passed) |
| POST | `/languages/evaluate` | **super** | – | 202 |
| GET | `/staff` | **super** | – | `Staff[]` |
| POST | `/staff` | **super** | `{email, role}` | `Staff` (invite email) |
| POST | `/staff/:id/reset-2fa` | **super** | – | 204 |
| GET / PUT | `/seo` | **super** | `SeoSettings` | `SeoSettings` |
| PUT | `/seo/image` | **super** | multipart `image` (1200×630) | 204 |
| GET | `/legal/:slug` (privacy\|terms\|refund) | **super** | – | `LegalDraft` |
| PUT | `/legal/:slug/draft` | **super** | `{body (Markdown), emailUsers, askToAccept, effectiveDate}` | `LegalDraft` |
| POST | `/legal/:slug/publish` | **super** | – | `LegalDraft`. Publishing writes the landing content (or triggers a rebuild) and, if `askToAccept`, flips `TermsStatus.mustAccept` for customers. |
| GET | `/health` | staff | – | `Health` |
| GET | `/audit` | **super** | – | `AuditEntry[]` |

## Mock mode (`NEXT_PUBLIC_USE_MOCKS=true` or no `NEXT_PUBLIC_API_URL`)

Each app selects a mock adapter that implements the same interface (`apps/*/services`).

- **Reads** return the demo data from the design screens.
- **Reversible customer preferences** (Bible versions in use, default version, your set, settings) update in-memory demo state for the tab.
- **Never faked** (each throws `NotConnectedError`, shown as "Not connected to backend"):
  - code verification, sign-out, payment checkout and status, plan change and cancellation;
  - device switch and emergency switch, terms acceptance, data export and deletion;
  - song submission and reports, the contact form;
  - **every admin write** (overrides, moderation, account actions, settings, keys, invites, publishing) and admin sign-in.
- `sendCode` and `setup` succeed in demo mode (they only record a pending email), so the flow can be walked up to the code screen. The UI says "Demo mode: no email was sent."
