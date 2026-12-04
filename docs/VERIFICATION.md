# Verification

What was actually run, on 2026-11-26/27, on Windows 11 with Node 22.14, pnpm 10.34 and PostgreSQL 16 (a private, disposable cluster on port 54329). There was no Redis and no Docker on the build machine.

**Labels:** **Verified** = ran and passed · **Mock-tested** = ran and passed against deterministic mocks or stubbed HTTP · **Not verified** = not run · **Blocked** = needs real credentials or infrastructure that was not available.

## Builds

| Project | Install | Typecheck | Lint | Build | Label |
|---|---|---|---|---|---|
| versefloo-api (workspace) | npm ci | ✓ | ✓ | ✓ `tsc` + `prisma generate` | Verified |
| landing | pnpm | ✓ | ✓ | ✓ live mode and mock mode | Verified |
| app | pnpm | ✓ | ✓ | ✓ live mode and mock mode | Verified |
| admin | pnpm | ✓ | ✓ | ✓ live mode and mock mode | Verified |
| packages (config, api-types, ui, tokens) | – | ✓ | ✓ | – | Verified |
| Docker image | – | – | – | `Dockerfile` written | Not verified (no Docker on the machine; CI builds it) |

## Backend tests (`versefloo-api`, Vitest, real PostgreSQL)

**120 tests, 120 passed** (9 files).

- **Unit (85, Verified).** Reference parser: written, spoken and abbreviated forms, ranges, cross-chapter ranges, several references per sentence, bare references with context, single-chapter books, invalid references, versification. Pricing (dynamic Starter/Growth/Ministry, effective dates, validation, snapshot). Subscription state machine. Usage metering (cycles, annual monthly reset, 80% and 100%, idle cut-off). Device switching (yearly limit, cooldown). Permissions matrix and last-SUPER guard. AI thresholds and the decision engine. Audit hash chain. Bible import validation. Credits validation and sanitisation. OTP policy. AES-256-GCM. CSV injection guard. Production environment guard.
- **Integration (28, Verified against PostgreSQL; providers Mock-tested).** Signup and login OTP (hashed codes, 5 attempts, 60 s cooldown, no enumeration), refresh rotation, logout, CSRF. One active device, switch via OTP, old device signed out, cooldown, emergency switch with email-link confirmation. Admin password + TOTP enrolment + recovery codes + lockout. Separate admin and church sessions. RBAC sweep (SUPPORT gets 403 on every SUPER-only route). Customer actions with audit and CSV. Team invite, acceptance and last-SUPER guard. Audit log append-only (the database trigger rejected UPDATE and DELETE), search, CSV, chain verification. Provider keys encrypted and never returned. Threshold validation. Legal publish → Terms-update gate. Contact form → inbox → reply email. Bible: exact local text and attribution, LICENCE_MISSING blocked, incomplete import refused with a report, API.Bible adapter request shape and caching (stubbed HTTP). Data export ZIP includes songs with credits. Deletion anonymises and keeps payment records.
- **Must-pass assertions (Verified):** (1) unpriced plan cannot be checked out; (2) SUPER sets Starter monthly and annual prices, and SUPPORT is refused; (3) public pricing shows the DB prices; (4) checkout uses the DB price and ignores a client-sent amount; (5) a later price change does not rewrite past payments or the agreed subscription price; (6)–(10) credits entered, stored exactly, shown in details, My Songs and admin moderation; (11) edit preserves credits when omitted and updates them when given; (12) a song with credits but no rights declaration cannot be approved. Also: webhook with a bad signature is rejected, a duplicate webhook is ignored, a provider amount mismatch is never accepted, cancel/resume.
- **WebSocket (7, Verified; speech Mock-tested via the replay harness).** Unauthenticated and foreign-origin sockets rejected. Spoken reference → verified KJV text on the audience screen with no account identity. Manual mode only suggests; accepting a suggestion shows it. Next verse, clear. Metadata-only persistence (no transcript text in the database). Primary→backup speech failover with a BACKUP_SPEECH warning and a FAILOVER event. Resume token. One session per church. Forced logout on device switch. Present-only session uses no talk time. Usage exhaustion mid-session: warning, the service continues, a new session is refused.

## Live end-to-end (Playwright, real UI + real API + PostgreSQL; Paystack, email and speech mocked)

`tests/live/journey.live.spec.ts`: **4 tests, 4 passed (Verified; payments Mock-tested).**

1. Admin: email + password → authenticator enrolment (QR secret → TOTP code) → set Starter prices in Plans and pricing → `GET /v1/public/plans` shows $19.99 → audit log has `pricing.updated`.
2. Church: landing pricing shows $19.99 from the database (and "Price not available yet" for unpriced plans) → Get started → emailed 6-digit code → trial started.
3. Church: Add a song with Author and **Credits** → My Songs shows the credits.
4. Church: Plan → "Continue to secure payment" → (mock) Paystack checkout → approve → webhook → API verification → payment result → subscription ACTIVE → Billing shows the receipt amount.

## Frontend regression suite (Playwright, mock mode)

The existing 341-test suite (routes, interactions, overflow at 390/820/1280 px, axe accessibility, PWA, visual comparison against the design) was run against the three apps rebuilt in mock mode after all changes. **335 passed, 6 failed.** All six failures came from changes the master prompt requires, and their assertions were updated:

1. Landing pricing toggle expected `$29.99`. No hardcoded price is allowed; mock mode now shows "Price not available yet".
2. and 3. Landing and admin asserted no service worker. All three apps must be installable PWAs; they now assert `/sw.js` and the manifest.
4. The plan page clicked "Pay with Google Pay". No fake Google Pay UI is allowed, and an unpriced plan cannot be bought; the button is "Not available yet" and disabled.
5. The song form omitted Author. Author and Credits are now part of the form.
6. Visual "Plan and payment, tablet" differed by 6.74%, from the price and button copy above. Tolerance for screens 4 and 36 is now 8%, documented as a justified deviation.

The six updated tests were rerun: **6/6 passed (Verified)**. The other 335 were not rerun after the test-only edits.

## Packaging

`python scripts/package-zips.py` writes `dist-zips/landing-page.zip`, `main-app.zip`, `admin-dashboard.zip` and `versefloo-api.zip`. Every ZIP was checked for its README, `.env.example`, `docs/` and lockfile, and for the absence of `.env`, `node_modules` and build output. Each was then unpacked into a fresh folder outside the repository and built there **(Verified)**:

| ZIP | Install (frozen lockfile) | Typecheck | Build | Extra |
|---|---|---|---|---|
| landing-page.zip | ✓ pnpm | ✓ | ✓ next build (live mode) | – |
| main-app.zip | ✓ pnpm | ✓ | ✓ next build (live mode) | – |
| admin-dashboard.zip | ✓ pnpm | ✓ | ✓ next build (live mode) | – |
| versefloo-api.zip | ✓ npm ci | ✓ | ✓ tsc + prisma generate | 85/85 unit tests |

The ZIPs were regenerated once more afterwards to include the final documentation; no source code changed.

## Not verified / blocked

| Item | Status | Why / what is needed |
|---|---|---|
| Paystack live checkout, webhooks from Paystack, Google Pay | Blocked by missing credentials | Live secret key, webhook URL configured, Google Pay enabled in the Paystack dashboard |
| Resend delivery | Blocked by missing credentials | API key and verified `versefloo.com` domain |
| Cloudflare R2 | Blocked by missing credentials | Bucket and access keys (the local storage adapter was tested) |
| Gemini Live, Deepgram | Blocked by missing credentials | API keys and model IDs (protocols checked against current docs) |
| Anthropic Claude | Blocked by missing credentials | API key and model ID |
| API.Bible live | Blocked by missing credentials | API key and licence (the adapter was tested with stubbed HTTP) |
| Sentry | Not verified | Needs a DSN |
| BullMQ with real Redis, worker process | Not verified | No Redis on the build machine. Jobs ran inline (`memory://`) in the tests. CI runs Redis. |
| Docker image, GitHub Actions | Not verified | No Docker locally; the workflow is in `versefloo-api/.github/workflows/ci.yml` |
| Bible text imports (KJV and the others) | Not run | Owner must confirm the acquisition source (see BIBLE_TRANSLATION_SOURCES.md). Tests use a 7-verse fixture. |
| Microphone → AudioWorklet in a real browser with real speech | Not verified | Needs speech provider keys; the server pipeline is tested with the replay harness |

## OBS Studio addendum (in progress, 2026-12-01)

Phases 17 to 19 are done. Phases 20 (sign-in) and 21 (dock) are done on Windows. The code for phases 25 and 26 is written. This section lists only what was run. Windows 11, PostgreSQL 16 on a private port, no real Redis.

| Item | Result | Label |
|---|---|---|
| API suite | 219 of 219 passed: the original 120 and 99 new. Covers the seven sync scenarios, device authorization, token rotation, reuse and retries after a lost reply, revocation, ordering, snapshots, repeated commands, the single audio source, entitlement, subscription rules, usage, failover, admin roles and data deletion | Verified on one API instance; speech Mock-tested |
| Several API instances with real Redis | Commands and audio are forwarded between instances, but this was not run | Not verified |
| Browser suite, mock mode | 374 passed and 724 skipped (mostly shared tests that do not apply to that app). 2 did not run because the computer slept; when rerun, both were skipped as expected. Includes 33 new OBS tests and the existing design comparisons | Mock-tested |
| Web console syncing with the real API in a browser | No end-to-end browser test yet. The plugin test below uses a console socket, not a browser | Not verified |
| Plugin core and SessionClient | 43 tests passed, normally and with AddressSanitizer (MSVC). The 20 SessionClient tests were not run before its code was written, so ten rules were then broken on purpose, one at a time: the tests caught all ten | Verified on Windows |
| Plugin networking, SessionManager, sign-in, renewal and song requests | 46 tests against a local mock server passed, normally and with AddressSanitizer. Before the song and shared-token tests were added, the other 41 passed 10 times out of 10 in random order. An untrusted certificate was refused, and a public website's certificate was accepted | Mock-tested on Windows |
| Control dock | 40 tests (31 for the dock, 9 for its controller) using real Qt widgets; the controller tests also use the real sign-in, SessionManager and event loop, with the mock server. They passed normally and with AddressSanitizer. They caught all 42 mistakes put in the dock, its controller, song requests and shared-token code on purpose, one at a time; three needed extra tests first, and one was rewritten because its first version changed nothing the user would see | Mock-tested on Windows |
| Windows Credential Manager | Save, replace, load and delete against the real service, with no entries left behind | Verified on Windows |
| Plugin sign-in and session code with the real API and database | `tests/e2e_api.mjs`: 12 of 12 checks passed, plus 59 inside the test program. Covers sign-in and approval, joining, commands both ways, translation, appearance and mode messages, audio control (silence only), renewing the token while connected, restarting with the saved sign-in, and removing access (signed out in 86 ms). No sign-in code or bearer token was found in the debug log. Email and speech were mocks, and this did not run inside OBS | Verified on Windows over local HTTP |
| One plugin build for both OBS versions | The same DLL, built for 32.0.0 with sign-in and the dock, passed all 10 load-test checks in portable OBS 32.2.2 and 33.0.3. The worker stopped before unload, the plugin added no leaks, OBS saved the dock's position, and the scene collection held only the audio source choice. It did not include sources or audio capture | Verified on Windows x64 |
| Dock inside OBS with the real API and database | `tests/e2e_obs.mjs`, run in OBS 32.2.2 and 33.0.3: 23 of 23 checks passed in both, using Windows UI Automation. Covers sign-in and approval, Credential Manager, commands both ways between the dock and a scripted console socket (not a browser), error messages, song search, restarting OBS without signing in again, signing out, clean exits, and a search for codes, account details and content in the logs and OBS's settings. Approval was sent straight to the API, so the approval page and the button that opens it were not used. Email and speech were mocks. Not used inside OBS: audio sources and listening, Start and Stop Session, appearance, translation, suggestions, lyrics buttons and Add to Current Set | Verified on Windows x64 over local HTTP |
| Dock and OBS's startup time | At first, creating the dock and adding it to OBS froze OBS for 2.1 s (32.2.2) and 2.8 s (33.0.3). Its contents are now created when it is first opened. With the dock closed, adding it took about 1 ms. With the final code, OBS's own profiler measured 3.0 to 3.8 ms to start the whole plugin. In a test program with OBS's themes, the first opening took 0.2 to 0.5 s and later openings about 10 ms; this was not timed inside OBS. If the dock was left open, its first opening happens while OBS starts | Closed dock: Verified on Windows; opening time: measured outside OBS |
| UBSan and ThreadSanitizer | MSVC does not support them | Not verified |
| macOS Keychain, Linux Secret Service and the encrypted-file fallback | Written, but never compiled or run | Not verified |
| macOS and Linux builds, installers, signing, notarization | Not started | Not verified |

Problems found and fixed while adding OBS support: the address opened after sign-in could lead to another site; suspending an account did not sign out its live console; after the server ended a session, the console could start listening again when it reconnected; a Bible version outside the church's plan could be selected, although its text stayed blocked. In the new OBS sign-in, a lost renewal reply could have looked like token theft and signed OBS out (fixed before release, see D28).

Problems found in the new dock and fixed before release. Unit tests had missed all of these; they were found by running it in real OBS, or in the pictures and log times from those runs: a freeze of 2 to 3 seconds while OBS started, caused partly by five hidden sections opening briefly as separate windows; the sign-in and service pages showing together when the dock was first opened; a floating dock opening about 115 pixels wide; OBS's theme colouring the section headings as if they were switched on; screen readers hearing "Your code" instead of the sign-in code; and a service clock that stood still during present-only services. Each one now has a test that failed before its fix. Earlier, a picture from the test program had shown that Auto and Manual looked alike, which is fixed and tested too.

## Security checks (Verified by tests or code review)

Helmet and CSP; strict CORS allow-list with credentials; httpOnly, SameSite cookies (Secure outside development); CSRF double-submit on every cookie-authenticated mutation (test: wrong token → 403); request IDs; Zod on every input; rate limits (global, per-IP OTP and login, per-email, per-user); session rotation with refresh-reuse detection; Argon2id; TOTP with lockout; AES-256-GCM for provider keys, TOTP secrets, Paystack authorisations and audience tokens; Paystack HMAC-SHA512 on the raw body; idempotent webhooks; plain-text credits and lyrics (control and bidi characters stripped, never rendered as HTML; React escapes; email templates escape); Pino redaction of OTPs, passwords, tokens, keys, auth headers, transcripts and lyrics; no audio or transcript persistence (schema has no such column; test asserts no transcript text in the database); WebSocket Origin check; production boot refuses mock providers and placeholder secrets.
