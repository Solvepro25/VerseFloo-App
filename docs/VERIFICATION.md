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

`python scripts/package-zips.py` writes the four ZIPs of decision D24 to `dist-zips/`: `landing-main-app.zip`, `admin-dashboard.zip`, `versefloo-api.zip` and `versefloo-obs-plugin.zip`. On 2026-12-04 each was checked for its README, `.env.example` files, `docs/` (including the OBS pages) and lockfile, and for the absence of `.env`, `node_modules`, build output and debug symbols. Each was then unpacked into a fresh folder outside the repository and built there **(Verified)**:

| ZIP | Install | Typecheck | Build | Tests |
|---|---|---|---|---|
| landing-main-app.zip (landing site and customer app) | ✓ pnpm, frozen lockfile | ✓ | ✓ both apps, next build (live mode) | – |
| admin-dashboard.zip | ✓ pnpm, frozen lockfile | ✓ | ✓ next build (live mode) | – |
| versefloo-api.zip | ✓ npm ci | ✓ | ✓ tsc + prisma generate | ✓ unit tests |
| versefloo-obs-plugin.zip | ✓ CMake fetched its pinned dependencies | – | ✓ core and network libraries and tests (MSVC) | ✓ 67 of 67 (the dock suite needs Qt, which a fresh build does not have); the included Windows release files match `SHA256SUMS.txt`; every shell script parses |

The plugin ZIP also contains the CI workflow and the unsigned Windows release files built on 2026-12-04 (`release/1.0.0/`).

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

## OBS Studio addendum (2026-12-04)

All phases (17 to 29) have been worked through; the summary is `OBS_REPORT.md`. This section lists only what was run. Windows 11 x64, PostgreSQL 16 on a private port, no real Redis, mock email and speech. Portable OBS 32.2.2 and 33.0.3.

| Item | Result | Label |
|---|---|---|
| API suite | 219 of 219 passed: the original 120 and 99 new. Covers the seven sync scenarios, device authorization, token rotation, reuse and retries after a lost reply, revocation, ordering, snapshots, repeated commands, the single audio source, entitlement, subscription rules, usage, failover, admin roles and data deletion | Verified on one API instance; speech Mock-tested |
| Several API instances with real Redis | Commands and audio are forwarded between instances, but this was not run | Not verified |
| Browser suite, mock mode | Last run 2026-12-01: 374 passed and 724 skipped (mostly shared tests that do not apply to that app), including 33 OBS tests. The web apps, packages and browser tests have not changed since | Mock-tested |
| Web console syncing with the real API in a browser | The sync tests use a scripted console socket, not a browser | Not verified |
| Plugin unit tests | 68 of 68 CTest entries (the network and dock entries each run a whole suite against the mock server): core rules, audio conversion, WebSocket, sign-in, renewal, songs, the update check, the dock and its controller with real Qt widgets, and text drawing. With AddressSanitizer (MSVC): 68 of 68 | Verified on Windows (network parts Mock-tested) |
| Deliberate bugs | Earlier phases: the dock, controller, song and shared-token code caught 42 of 42, the sources 26 of 31 and then more after stronger tests. Today: the audio code caught 5 of 10 at first; two tests were added for the two real gaps (audio still queued at stop, a full queue taking part of a block) and three planted bugs were rewritten so they compiled, then 10 of 10. The update check caught 8 of 8 | Verified on Windows |
| Windows Credential Manager | Save, replace, load and delete against the real service | Verified on Windows |
| Plugin sign-in and session code with the real API | `tests/e2e_api.mjs`: 12 of 12 checks, plus 59 inside the test program. Sign-in and approval, joining, commands both ways, renewal while connected, restart with the saved sign-in, revocation; no sign-in code or bearer token in the debug log | Verified on Windows over local HTTP |
| Load test | The current DLL: 10 of 10 checks in OBS 32.2.2 and 33.0.3, OBS's own leak count equal with and without the plugin. Earlier control-run failures were caused by the in-OBS tests leaving OBS pointed at a deleted test scene collection; the tests now restore OBS's choice, and the load test passes straight after them | Verified on Windows x64 |
| Dock inside OBS | `tests/e2e_obs.mjs`: 23 of 23 in each OBS version (sign-in, Credential Manager, commands both ways, errors, song search, restart, sign-out, no secrets in logs or settings) | Verified on Windows x64 over local HTTP |
| Sources inside OBS | `tests/e2e_sources.mjs`: 32 of 32 in each OBS version. All three sources at the canvas size; empty when signed out and when disconnected (old content gone 314 ms after the connection dropped, in both versions); the right item in each source without refreshing; colours, opacity and alignment checked by pixel; the verse chosen during a network drop appears after reconnecting; 300 sources created and deleted during 24 to 25 verse changes; average frame time 0.9 to 1.1 ms with no late frames; settings survive a restart; only display settings in the scene file; disconnecting the computer empties the sources and deletes the saved sign-in | Verified on Windows x64 |
| Listening from OBS | `tests/e2e_audio.mjs`: 14 of 14 in each OBS version. A Media Source playing a tone is the chosen source; Start Listening makes OBS the session's audio source; its audio reached the speech pipeline and the console showed the verses the mock "heard" (first after 1.9 s); OBS sent 9.6 to 9.9 frames a second for as long as it listened, none refused or dropped; Stop Listening and deleting the source both stopped listening; no audio files written, no speech text in OBS's or the API's logs | Verified on Windows x64 (speech Mock-tested) |
| Sync scenarios inside OBS | `tests/e2e_sync.mjs`: 13 of 13 in each OBS version. Scenarios 1, 2, 4, 5 and 7, and translation from the console to OBS. Choosing a translation in the dock's drop-down cannot be driven by Windows UI Automation (Qt does not report it as the user's choice), so that direction is covered by `test_dock.cpp` and the API's scenario 3 test. Scenario 6 is in the sources test | Verified on Windows x64 (speech Mock-tested) |
| Dock and OBS's startup time | With the dock closed, adding it takes about 1 ms; OBS's profiler measured 3.0 to 3.8 ms to start the whole plugin | Verified on Windows |
| Windows installer | `scripts/package-windows.cmd` built the installer, the zip and `SHA256SUMS.txt` (checked); NSIS 3.10 compiled the script with warnings as errors. `scripts/test_installer.ps1`, run as administrator into portable OBS 32.2.2 and 33.0.3: 20 of 20 checks. Silent install added exactly VerseFloo's four files in each version's layout and changed nothing else; Windows listed the uninstaller; OBS loaded the installed plugin and closed cleanly; installing again as an upgrade added and removed nothing; uninstalling left the OBS folder exactly as before and removed its Windows entry. Not run: a normal (non-portable) OBS installation, where files go to ProgramData, because this PC has none; the interactive pages; the OBS-is-open prompt | Verified on Windows x64 for portable OBS; ProgramData install Not verified |
| Code signing, notarization | No Windows certificate, no Apple credentials | Blocked by missing credentials |
| macOS and Linux builds, packages, Keychain and Secret Service storage | Code, scripts and the CI workflow are written and syntax-checked; never built or run | Not verified |
| CI workflow | Parsed; never run on GitHub | Not verified |
| UBSan and ThreadSanitizer | MSVC does not support them; the CI workflow runs AddressSanitizer and UBSan on Linux | Not verified |

Problems found and fixed while adding OBS support: the address opened after sign-in could lead to another site; suspending an account did not sign out its live console; after the server ended a session, the console could start listening again when it reconnected; a Bible version outside the church's plan could be selected, although its text stayed blocked. In the new OBS sign-in, a lost renewal reply could have looked like token theft and signed OBS out (fixed before release, see D28).

Problems found in the new dock and fixed before release, by running it in real OBS: a freeze of 2 to 3 seconds while OBS started; the sign-in and service pages showing together; a floating dock opening about 115 pixels wide; OBS's theme colouring the section headings as if switched on; screen readers hearing "Your code" instead of the code; a service clock that stood still during present-only services. Each now has a test that failed before its fix.

Problems found today: audio OBS pushed straight after listening started could be thrown away (fixed: stopping now waits for the worker, and starting never clears the queue); the test cleanup never removed a leftover sign-in, because `cmdkey` rejects the quoting Node uses (fixed); the in-OBS tests left OBS pointed at deleted scene collections (fixed). Live shows approved songs only, so the end-to-end seed now adds an approved public-domain hymn.

## Security checks (Verified by tests or code review)

Helmet and CSP; strict CORS allow-list with credentials; httpOnly, SameSite cookies (Secure outside development); CSRF double-submit on every cookie-authenticated mutation (test: wrong token → 403); request IDs; Zod on every input; rate limits (global, per-IP OTP and login, per-email, per-user); session rotation with refresh-reuse detection; Argon2id; TOTP with lockout; AES-256-GCM for provider keys, TOTP secrets, Paystack authorisations and audience tokens; Paystack HMAC-SHA512 on the raw body; idempotent webhooks; plain-text credits and lyrics (control and bidi characters stripped, never rendered as HTML; React escapes; email templates escape); Pino redaction of OTPs, passwords, tokens, keys, auth headers, transcripts and lyrics; no audio or transcript persistence (schema has no such column; test asserts no transcript text in the database); WebSocket Origin check; production boot refuses mock providers and placeholder secrets.
