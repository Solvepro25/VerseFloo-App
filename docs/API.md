# VerseFloo API

Generated from the OpenAPI 3.1 document served at `/docs` (`npm run openapi:export` writes `versefloo-api/openapi.json`). 149 operations.

Conventions: base path `/v1`, admin under `/v1/admin`; JSON in and out; errors are `{ "error": { "code", "message", "details"? } }` (`details.fields` carries per-field messages). Customer auth: httpOnly cookies `vf_session` + rotating `vf_refresh`; staff auth: `vf_admin_session` after password + TOTP. Mutations need the double-submit header `X-CSRF-Token` (value of `vf_csrf` / `vf_admin_csrf`). Money is integer minor units; timestamps are UTC ISO-8601. WebSockets: `GET /v1/live/ws` and `GET /v1/audience/ws` (see LIVE_PROTOCOL.md).

The OBS plugin sends `Authorization: Bearer <access token>`. Its tokens work only on routes marked obsToken, where cookies are ignored and no CSRF token is needed.

Auth column: public · userSession (church) · obsToken (authorised OBS connection) · adminSession (staff; route-level permission enforced server-side, see roles below).

## public

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/public/plans` | public | Active plans with published prices from the database (null = not available) |
| GET | `/v1/public/bible-versions` | public | Live Bible versions and attributions |
| GET | `/v1/public/landing-seo` | public | Landing page SEO settings |
| GET | `/v1/public/legal/{type}` | public | Current published legal page |
| GET | `/v1/public/health` | public | Liveness and readiness (database, Redis) |
| POST | `/v1/public/contact` | public | Landing contact form (appears in the admin support inbox) |

## auth

| Method | Path | Auth | Summary |
|---|---|---|---|
| POST | `/v1/auth/signup/start` | public | Start signup: details + consent, then email a 6-digit code |
| POST | `/v1/auth/signup/verify` | public | Verify the signup code: creates the account, device, session and 7-day trial |
| POST | `/v1/auth/otp/resend` | public | Resend the latest code (60-second cooldown) |
| POST | `/v1/auth/login/start` | public | Email a sign-in code |
| POST | `/v1/auth/login/verify` | public | Verify the sign-in code; checks the active device and terms |
| POST | `/v1/auth/refresh` | public | Rotate the session using the refresh cookie |
| POST | `/v1/auth/logout` | userSession | Sign out this session |
| GET | `/v1/auth/me` | userSession | Current account, subscription, terms status |
| POST | `/v1/auth/terms/accept` | userSession | Accept the latest published Terms |

## devices

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/devices/current` | userSession | Active device, this device, switch allowance and emergency status |
| GET | `/v1/devices/switch/availability` | userSession | Whether a self-service switch is allowed now |
| POST | `/v1/devices/switch/start` | userSession | Email a code to make this device the active device |
| POST | `/v1/devices/switch/confirm` | userSession | Confirm the switch with the emailed code |
| POST | `/v1/devices/emergency-switch` | userSession | Request an emergency switch (completes after the configured delay) |
| GET | `/v1/devices/emergency-switch` | userSession | Emergency switch status |
| POST | `/v1/devices/emergency-switch/cancel` | userSession | Cancel a pending emergency switch |
| GET | `/v1/devices/emergency-switch/confirm/{token}` | public | Confirm an emergency switch from the email link |

## account

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/account` | userSession | Church details |
| PUT | `/v1/account` | userSession | Update church details (email changes go through support) |
| GET | `/v1/settings/presentation` | userSession | Audience theme, microphone, auto-show, language |
| PUT | `/v1/settings/presentation` | userSession | Save presentation settings |

## usage

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/usage` | userSession | Talk-time used in the current cycle |
| GET | `/v1/usage/history` | userSession | Usage per cycle (last 12 cycles) |

## history

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/history` | userSession | Service history (metadata only; no transcripts are ever stored) |
| GET | `/v1/history/{id}` | userSession | What was shown in one service |

## billing

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/billing/overview` | userSession | Subscription, plan, usage and payment method |
| POST | `/v1/billing/checkout` | userSession | Start Paystack checkout at the published DB price |
| GET | `/v1/billing/payments/{reference}` | userSession | Payment status (verified server-side with Paystack) |
| GET | `/v1/billing/receipts` | userSession | Payment history and receipts |
| GET | `/v1/billing/receipts/{id}/download` | userSession | Redirect to a short-lived signed receipt URL |
| POST | `/v1/billing/change-plan` | userSession | Upgrade now (checkout) or schedule a downgrade for the next renewal |
| POST | `/v1/billing/cancel` | userSession | Cancel at the end of the current period |
| POST | `/v1/billing/resume` | userSession | Undo a cancellation before the period ends |
| POST | `/v1/billing/update-payment` | userSession | Save a new card (small verification charge, refunded) |
| POST | `/v1/billing/renew` | userSession | Renew an expired or grace-period plan (checkout at the current DB price) |
| POST | `/v1/billing/webhooks/paystack` | public | Paystack webhook (x-paystack-signature, HMAC-SHA512 of the raw body) |

## bibles

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/bibles` | userSession | Bible versions with state for this church |
| PUT | `/v1/bibles/default` | userSession | Set the default version |
| PATCH | `/v1/bibles/{code}` | userSession | Turn a version on or off for this church (within the plan limit) |
| GET | `/v1/bibles/{code}/passage` | userSession | Verified passage text (never AI-generated) |

## songs

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/songs` | userSession | Search the shared library (title, author, credits, lyrics) |
| POST | `/v1/songs` | userSession | Contribute a song (title, author, language, lyrics, credits, rights declaration) |
| GET | `/v1/songs/mine` | userSession | My set and my contributions (with credits) |
| GET | `/v1/songs/{id}` | userSession | Song details including credits |
| PUT | `/v1/songs/{id}` | userSession | Edit and resubmit your own song (credits preserved unless changed) |
| POST | `/v1/songs/{id}/add` | userSession | Add to my set |
| DELETE | `/v1/songs/{id}/remove` | userSession | Remove from my set |
| POST | `/v1/songs/{id}/report` | userSession | Report wrong lyrics, a rights problem or inappropriate content |

## audience

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/audience-link` | userSession | Audience screen link (create on first use) |
| POST | `/v1/audience-link/reset` | userSession | Rotate the audience token (open screens disconnect) |

## obs

| Method | Path | Auth | Summary |
|---|---|---|---|
| POST | `/v1/obs/device-authorization` | public | Start OBS sign-in: returns a device code, a user code and the approval page |
| POST | `/v1/obs/device-token` | public | Poll for tokens after approval, or rotate tokens with a refresh token |
| POST | `/v1/obs/revoke` | public | Disconnect: revoke the connection that owns this token |
| GET | `/v1/obs/device-authorization/status` | userSession | Details of an OBS sign-in request, for the approval page |
| POST | `/v1/obs/device-authorization/approve` | userSession | Approve an OBS sign-in request |
| POST | `/v1/obs/device-authorization/deny` | userSession | Deny an OBS sign-in request |
| GET | `/v1/obs/connections` | userSession | Connected OBS installations |
| DELETE | `/v1/obs/connections` | userSession | Disconnect every OBS installation |
| DELETE | `/v1/obs/connections/{id}` | userSession | Disconnect one OBS installation |
| GET | `/v1/obs/releases/latest` | public | Latest compatible plugin release, or null |
| GET | `/v1/obs/releases/compatibility` | public | Whether a plugin and OBS version are supported |
| GET | `/v1/obs/songs` | obsToken | Search approved songs for the dock |
| POST | `/v1/obs/songs/{id}/add-to-set` | obsToken | Add an approved song to the church's set |
| GET | `/v1/obs/sessions/current` | obsToken | The church's current live session, or null |
| POST | `/v1/obs/sessions/join` | obsToken | Join the current live session and get a resume token |
| POST | `/v1/obs/sessions/resume` | obsToken | Rejoin the same live session after a reconnect (single-use token) |
| POST | `/v1/obs/sessions/leave` | obsToken | Leave the live session |

Sign-in follows RFC 8628. `POST /v1/obs/device-token` takes `grantType` (`urn:ietf:params:oauth:grant-type:device_code` with `deviceCode`, or `refresh_token` with `refreshToken`). While waiting, it returns 400 with `authorization_pending` or `slow_down`, and `details.interval` is the new minimum number of seconds between polls. Other results are `access_denied`, `expired_token` and `invalid_grant`. Each refresh token works once: using one again revokes the connection. To survive a lost reply, send a new random `rotationKey` (at least 32 bytes, in base64url) with every refresh, and save it **before** sending the request. If no reply arrives, send the same token and key again: the reply has the same new refresh token and a new access token. This stops working once the new refresh token has been used. A used token with a missing or different key still revokes the connection. Delete the key once the new token is saved. Live updates use `GET /v1/live/ws` (LIVE_PROTOCOL.md).

## data

| Method | Path | Auth | Summary |
|---|---|---|---|
| POST | `/v1/data/export` | userSession | Request a data export (includes songs and credits) |
| GET | `/v1/data/export/latest` | userSession | Latest export status and short-lived download link |
| POST | `/v1/data/delete/start` | userSession | Email a code to confirm deleting all data |
| POST | `/v1/data/delete/confirm` | userSession | Delete the account (code + explicit confirmation). Irreversible. |

## support

| Method | Path | Auth | Summary |
|---|---|---|---|
| POST | `/v1/support/messages` | userSession | Message support from inside the app |

## admin-auth

| Method | Path | Auth | Summary |
|---|---|---|---|
| POST | `/v1/admin/auth/login` | public | Email + password + authenticator code (code ignored until enrolment) |
| POST | `/v1/admin/auth/recovery` | public | Sign in with a single-use recovery code (password still required) |
| POST | `/v1/admin/auth/totp` | adminSession | Start authenticator enrolment (QR URI + recovery codes) |
| POST | `/v1/admin/auth/totp/confirm` | adminSession | Confirm enrolment with the first code |
| GET | `/v1/admin/auth/me` | adminSession | Current staff session |
| DELETE | `/v1/admin/auth/session` | adminSession | Sign out |
| GET | `/v1/admin/auth/sessions` | adminSession | My active sessions |
| DELETE | `/v1/admin/auth/sessions/{id}` | adminSession | Revoke one of my sessions |
| POST | `/v1/admin/auth/accept-invite` | public | Accept an invitation: set name and password, then enrol an authenticator |

## admin

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/admin/overview` | adminSession | Subscriptions, verified revenue, trials, conversion, expiring, recent payments |
| GET | `/v1/admin/customers` | adminSession | Customers: search, filter, sort, paginate |
| GET | `/v1/admin/customers/export` | adminSession | Customers CSV export |
| GET | `/v1/admin/customers/{id}` | adminSession | Customer details: account, subscription, devices, payments, usage |
| POST | `/v1/admin/customers/{id}/actions` | adminSession | Reset device, extend, grant hours, grant/end trial, suspend/unsuspend |
| GET | `/v1/admin/payments` | adminSession | Payments with verified totals, failures, refunds, webhook errors |
| GET | `/v1/admin/payments/export` | adminSession | Payments CSV export |
| POST | `/v1/admin/payments/{reference}/reverify` | adminSession | Re-verify a payment with Paystack |
| POST | `/v1/admin/payments/{reference}/override` | adminSession | Manual verification override (reason required, amount unchanged) |

## admin-pricing

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/admin/pricing` | adminSession | Plans, prices (DB), billing, device and trial rules |
| PUT | `/v1/admin/pricing` | adminSession | Save plans and prices (SUPER only; audited; history recorded) |
| GET | `/v1/admin/pricing/history` | adminSession | Pricing change history |
| GET | `/v1/admin/coverage` | adminSession | Bible coverage matrix |
| PUT | `/v1/admin/coverage` | adminSession | Save coverage (versions with missing rights must stay off) |

## admin-bible

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/admin/bible/translations` | adminSession | Translations with source, rights, import status |
| PATCH | `/v1/admin/bible/translations/{code}` | adminSession | Activate (approve) or deactivate a translation |
| POST | `/v1/admin/bible/translations/{code}/import` | adminSession | Upload a translation export (JSON); validated and imported by a background job |
| GET | `/v1/admin/bible/sources/{code}` | adminSession | API.Bible configuration for a translation |
| PUT | `/v1/admin/bible/sources/{code}` | adminSession | Save translation ID, cache policy, attribution, licence |
| POST | `/v1/admin/bible/sources/{code}/test` | adminSession | Run reference tests against the source |

## admin-songs

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/admin/songs/reviews` | adminSession | Moderation queue with credits and rights declaration |
| POST | `/v1/admin/songs/reviews/{id}` | adminSession | Approve, reject or remove (approval needs the rights declaration, whatever the credits say) |
| GET | `/v1/admin/songs/takedowns` | adminSession | Takedown requests |
| POST | `/v1/admin/songs/takedowns/{id}` | adminSession | Remove the song or reject the request |

## admin-support

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/admin/support/messages` | adminSession | Support inbox |
| PATCH | `/v1/admin/support/messages/{id}` | adminSession | Mark handled / new |
| POST | `/v1/admin/support/messages/{id}/reply` | adminSession | Reply by email (Resend) and mark handled |
| GET | `/v1/admin/support/export` | adminSession | Support inbox CSV |

## admin-site

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/admin/seo` | adminSession | Landing SEO |
| PUT | `/v1/admin/seo` | adminSession | Save landing SEO |
| PUT | `/v1/admin/seo/image` | adminSession | Replace the share image (1200×630 PNG/JPEG/WebP) |
| GET | `/v1/admin/legal/{slug}` | adminSession | Legal page draft and versions |
| PUT | `/v1/admin/legal/{slug}/draft` | adminSession | Save the draft (Markdown) |
| GET | `/v1/admin/legal/{slug}/preview` | adminSession | Draft text for preview |
| POST | `/v1/admin/legal/{slug}/publish` | adminSession | Publish the draft (Terms with "ask to accept" triggers the Terms-update gate) |

## admin-platform

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/admin/providers` | adminSession | Speech and reasoning providers, model IDs, thresholds (keys never returned) |
| PUT | `/v1/admin/providers` | adminSession | Save providers, model IDs and thresholds |
| POST | `/v1/admin/providers/test` | adminSession | Connection tests for speech (primary, fallback) and reasoning |
| PUT | `/v1/admin/keys/{slot}` | adminSession | Replace a provider key (stored AES-256-GCM encrypted; never returned) |
| GET | `/v1/admin/languages` | adminSession | Presentation languages |
| PUT | `/v1/admin/languages` | adminSession | Enable languages (only if evaluated and provider-supported) |
| POST | `/v1/admin/languages/evaluate` | adminSession | Queue the language evaluation job |
| GET | `/v1/admin/health` | adminSession | API, database, Redis, WebSockets, providers, webhooks, latency, errors |
| POST | `/v1/admin/health/errors/{id}/resolve` | adminSession | Mark a system error resolved |
| GET | `/v1/admin/jobs` | adminSession | Queue counts (tasks, maintenance, dead letter) |
| GET | `/v1/admin/audit` | adminSession | Audit log (search, filter, paginate) |
| GET | `/v1/admin/audit/export` | adminSession | Audit log CSV |
| GET | `/v1/admin/audit/verify` | adminSession | Verify the audit hash chain |

## admin-team

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/admin/staff` | adminSession | Admins and pending invitations |
| POST | `/v1/admin/staff` | adminSession | Invite an admin (email with a 72-hour link) |
| POST | `/v1/admin/staff/{id}/resend` | adminSession | Resend an invitation |
| PATCH | `/v1/admin/staff/{id}` | adminSession | Change role or disable (never the last Super Admin) |
| POST | `/v1/admin/staff/{id}/reset-2fa` | adminSession | Reset two-step verification (re-enrol on next sign-in) |

## admin-obs

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/admin/obs/overview` | adminSession | OBS connections, versions, latency and recent errors |
| GET | `/v1/admin/obs/connections` | adminSession | OBS connections, newest activity first |
| POST | `/v1/admin/obs/connections/{id}/revoke` | adminSession | Revoke a compromised OBS connection |
| GET | `/v1/admin/obs/events` | adminSession | Recent OBS connection events and errors |
| GET | `/v1/admin/obs/releases` | adminSession | All plugin releases, including drafts |
| POST | `/v1/admin/obs/releases` | adminSession | Add a plugin release |
| PATCH | `/v1/admin/obs/releases/{id}` | adminSession | Edit, publish, deprecate or disable a release |
| PUT | `/v1/admin/obs/policy` | adminSession | Set the minimum plugin version and the compatibility notice |

## dev

| Method | Path | Auth | Summary |
|---|---|---|---|
| GET | `/v1/dev/outbox` | public | Mock email outbox (development only) |

## Admin roles (enforced in the API)

Both SUPER and SUPPORT: view customers and payments, reset device, extend, grant hours, re-verify payments, moderate songs and takedowns, support inbox, system health.
SUPER only: pricing, plans and coverage, Bible translations and sources, provider settings and keys, languages, payment override, legal pages, landing SEO, admin team, audit log, suspend and trial actions. SUPPORT can never change prices or payment amounts; an override can never change an amount.

OBS: both roles can view connections, events and releases, and can revoke a connection. Only SUPER can manage releases, the minimum plugin version and the compatibility notice.

## Error codes

`validation` 422 · `unauthenticated` 401 · `forbidden` 403 · `csrf` 403 · `not_found` 404 · `conflict` 409 · `price_unavailable` 409 · `device_switch_required` 409 · `locked` 423 · `payment_required` 402 · `rate_limited` 429 · `provider_unavailable` 503 · `internal` 500. · `authorization_pending`, `slow_down`, `access_denied`, `expired_token`, `invalid_grant` 400 · `plugin_version_unsupported` 409 · `obs_connection_limit` 409
