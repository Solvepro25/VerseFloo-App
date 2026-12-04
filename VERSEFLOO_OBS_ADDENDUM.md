# VerseFloo OBS Studio Plugin: addendum prompt

Transcribed from the 9-page PDF "VerseFloo OBS Studio Plugin - Claude Code Addendum Prompt" received on 2026-12-01. Layout differs from the PDF; requirements are unchanged. Owner decisions taken after the PDF are in `docs/DECISIONS.md` (D21 onwards).

This is an ADDENDUM to the VerseFloo master prompt. It assumes the existing VerseFloo workspace (landing-main-app, admin-dashboard, versefloo-api, docs) already exists. Extend it; do not rebuild or redesign it. Add a native OBS Studio plugin as a second delivery channel for the same platform. Full implementation, not a prototype. Work through the phases in section 15 without waiting for approval unless blocked by missing information or an irreversible action.

## 1. Execution rules (read first)

1. Start by inspecting the existing workspace (API modules, Prisma schema, WebSocket gateway, LIVE_PROTOCOL.md, admin roles, standalone app routes) and the official OBS Studio SDK/docs. Never invent OBS APIs: confirm every libobs and obs-frontend-api call, and the minimum OBS version it needs, against the actual SDK headers and docs of the versions you target.
2. Existing standalone behaviour must not change: signup, trial, subscription, live console, billing, PWA all keep working. Run the existing test suites before and after your changes; any regression is a bug to fix.
3. After each phase: build the touched project, run its tests, fix every failure, then post a 5-line progress report with blockers.
4. Never claim anything works unless you ran it. Label every item: Verified / Mock-tested / Not verified / Blocked by missing credentials or build infrastructure. Do not claim signing, notarization, OBS directory approval, or cross-platform verification you could not perform (for example you cannot test macOS or Windows builds from a Linux-only environment: produce the build scripts and CI workflows, and report them as unverified).
5. Keep one platform: no second backend, account system, subscription system, Bible/song database, or AI pipeline. The plugin is a client of the existing services.
6. Same non-negotiables as the master prompt: no audio or transcript persistence or logging, no secrets in binaries, server-side enforcement, money in minor units, UTC timestamps, every sensitive mutation audited, branding VerseFloo only (versefloo.com, support@versefloo.com).

## 2. Architecture

One shared cloud platform, two presentation clients:

- Backend (Fastify, PostgreSQL, Redis, WebSocket gateway, Gemini/Deepgram STT, Claude reasoning) is the single authority for auth, identity, subscription, usage, Bible/song permissions, live sessions, presentation state and AI.
- Client A: existing standalone web app (live console + audience screen).
- Client B: new native OBS plugin (control dock + three presentation sources).
- The plugin never runs its own scripture/song detection and never keeps its own catalogue. Displayed scripture always comes from an authorised VerseFloo Bible source, never from Claude output.

**Shared presentation session model (build first, in the API):**

- Server-side authoritative presentation state per live session (current item: scripture or song stanza or cleared; Bible version; mode auto/manual; appearance settings; active audio publisher), stored in Redis and distributed via pub/sub.
- Every state change gets a monotonically increasing sequence number and the state carries a session version. Clients reject stale or out-of-order updates, request a full snapshot on a gap, and receive a snapshot on every (re)connect.
- Commands are idempotent where possible (client command IDs), serialised server-side, and acknowledged. Concurrent commands from several clients are ordered by the server.
- A disconnected client must never present stale content as current: sources show the configured disconnected/cleared state.
- Additional clients on one session (second OBS scene, several sources) must not create extra sessions or extra usage charges.

Required scenarios (each needs an automated test):

1. standalone detects scripture > OBS updates
2. OBS Next Verse > standalone console updates
3. translation change in either > both update
4. AI song detection > OBS lyrics source
5. OBS manual song pick > standalone and audience screen update
6. OBS reconnect after network drop > latest state restored
7. two OBS scenes with VerseFloo sources stay consistent

## 3. Plugin project: `versefloo-obs-plugin/`

C++20, libobs + obs-frontend-api, Qt 6 (match the Qt major version of the targeted OBS builds), CMake (start from the official obs-plugintemplate), HTTPS client, TLS WebSocket client, JSON. Independently buildable and installable; no dependency on the PWA. Structure:

`CMakeLists.txt, cmake/, include/{api,auth,dock,sources,session,presentation,websocket}, src/ (same subfolders + plugin.cpp), resources/{icons,styles,assets}, tests/, installers/{windows,macos,linux}, docs/, scripts/, README.md`

**Phase-17 compatibility audit (write to docs/OBS_COMPATIBILITY.md before coding):** minimum supported OBS version, Qt version, supported OS/arch matrix, dock registration API available per version, and the chosen rendering approach.

**Concurrency and lifetime rules (the main source of crashes; enforce in code review):**

- Never block the OBS UI thread or graphics/render thread with network, audio conversion or JSON work. Use worker threads and a thread-safe message queue; marshal UI updates to the Qt main thread and texture uploads to the graphics thread.
- One shared `SessionManager` (auth state, connection, presentation state) that all sources and the dock subscribe to; sources register/unregister in their create/destroy callbacks.
- No raw pointers to OBS sources or Qt widgets in callbacks: use weak references/handles and cancel subscriptions in destroy. Handle source create/update/destroy, scene switching, OBS shutdown, plugin unload, account revocation and network loss without use-after-free or leaks. Test with ASan/UBSan and a source create/destroy stress test.

## 4. Control dock

Register a native dock via the official frontend dock API (docking, undocking, resizing, floating, persisted layout where supported), VerseFloo-branded. Before sign-in show a Connect to VerseFloo screen with a Connect Account button. Sections:

- **Account/connection:** logo, church name, connection state (Connected, Connecting, Disconnected, Reconnecting, Authentication required, Subscription expired, Backup speech provider active), subscription status, remaining talk hours, current Bible version, active session. Expose no unnecessary private data.
- **Live controls:** Start/Stop Listening, Auto/Manual mode, microphone/audio source selection, current speech provider and latency, listening indicator, visible warning when `BACKUP_SPEECH` (Deepgram) is active.
- **Scripture:** detected reference, translation, text, confidence, previous/next suggestion; Show, Accept, Dismiss, Previous/Next Verse, Clear, Change Translation, reference search for manual selection.
- **Lyrics:** detected title, author, credits where appropriate, current and next stanza, confidence; Search/Select Song, Show Lyrics, Previous/Next Stanza, Clear, Add to Current Set. Respect existing catalogue rights and moderation rules.
- **Appearance:** scripture and lyrics theme (Classic, Light, High Contrast), font size/family, alignment, text colour, background colour and opacity, line spacing, margins, transition, optional attribution. Persist through the existing presentation-settings service.
- **Session:** duration, talk-hour usage, state, current item, audience sync state; Start/Stop Session, Reconnect, Open VerseFloo Dashboard. A running session is never terminated because the allowance is exhausted (existing rule).

## 5. Presentation sources

Register three native OBS source types (not a user-configured browser source, and not only a public URL):

1. **VerseFloo Scripture:** text, reference, translation abbreviation, optional copyright attribution.
2. **VerseFloo Lyrics:** current stanza, optional title and credits/attribution. Never show community lyrics that moderation or rights rules prohibit.
3. **VerseFloo Presentation:** combined source that shows scripture or lyrics according to the current state, transitions between them, and clears when cleared.

All sources: transparent background by default, typography, alignment, margins, text colour, background colour/opacity, auto-resize, smooth transitions, scene-safe rendering, auto-update from shared state, manual refresh. Expose settings through the official source-properties API (theme, font size, colours, opacity, alignment, show reference/translation/credits/title, transition style, margins, session selection, connection behaviour). Settings must persist through OBS restart, scene switching, project reopen, and compatible plugin updates. Never store tokens in settings or scene files.

**Rendering:** decide in Phase 17 and record in docs/OBS_ARCHITECTURE.md. Recommended default: lay out text off-thread with Qt text rendering (QPainter/QTextDocument into a QImage), upload to a gs_texture on the graphics thread, cache per state version, animate transitions with shader/alpha. Do not assume OBS ships Qt WebEngine or any browser runtime; if you choose a web renderer, document the dependency and its packaging on all three OS. Rendering must be consistent on Windows, macOS and Linux.

## 6. Authentication and subscription

Use the existing VerseFloo accounts; no second account system and no passwords entered in the plugin.

- **Device authorization flow (OAuth device-grant style):** plugin requests a short-lived device code and user code > opens the official VerseFloo authorization page in the default browser > user signs in with the normal OTP flow and explicitly approves OBS access > backend binds the request to the account > plugin polls (enforced minimum interval, slow-down, expiry) > backend issues revocable, rotating plugin tokens.
- **Tokens:** high entropy, hashed server-side, rotated on refresh with reuse detection, revocable. Never expose refresh tokens to the UI; never embed API keys or backend secrets in binaries; never log tokens.
- **Secure local storage:** Windows Credential Manager/DPAPI, macOS Keychain, Linux Secret Service (libsecret) with a documented encrypted-file fallback. Never in OBS config files.
- **Subscription enforcement is server-side** and must respect trial, expiry, active, grace, paused, cancelled, talk-hour allowance, Bible translation permissions and device limits. The plugin only displays state and handles `subscription.changed`, `auth.expired`, `force_logout`.
- **Device-limit policy:** approved clients (standalone console and OBS instances) attached to the same authorised live session count as ONE logical church device entitlement. The backend enforces concurrency; the exact rule is documented in docs/DECISIONS.md and tested (including: a second, different live session on another entitlement is still blocked).
- Users can revoke OBS instances or all of them from the standalone app; revocation disconnects the plugin promptly.

## 7. Real-time protocol

Extend the existing `docs/LIVE_PROTOCOL.md` and the existing WebSocket gateway (TLS only, authenticated). Do not fork a second protocol.

- **Client to server:** `obs.connect`, `obs.disconnect`, `obs.session.join`, `obs.session.leave`, `obs.session.resume`, `presentation.show_scripture`, `presentation.show_song`, `presentation.next`, `presentation.previous`, `presentation.clear`, `presentation.mode`, `presentation.version.change`, `presentation.settings.update`, `obs.heartbeat`.
- **Server to client:** `obs.connected`, `obs.session.state`, `presentation.state`, `presentation.scripture`, `presentation.song`, `presentation.cleared`, `presentation.suggestion`, `presentation.settings`, `session.started`, `session.stopped`, `usage.tick`, `provider.status`, `BACKUP_SPEECH`, `force_logout`, `auth.expired`, `subscription.changed`, `error`.
- Every server event carries session id, sequence number and version. Heartbeats, exponential-backoff reconnect with jitter, resume tokens, snapshot on reconnect, max frame size, rate limits, ownership checks on every command. Plugin-originated presentation commands go through the same server validation as standalone commands.

## 8. Audio

Reuse the existing speech pipeline (Gemini primary, Deepgram fallback, Claude reasoning). Two modes, selectable by the user:

- **Mode A:** standalone app captures the microphone; OBS only receives presentation updates.
- **Mode B:** OBS-initiated session: the plugin captures a selected microphone or supported OBS audio source via the official OBS audio capture/callback mechanisms, converts to the provider-required format (resample, mono, PCM chunks), applies backpressure, avoids unnecessary buffering, streams over the secure gateway.
- The backend tracks one **active audio publisher** per session and rejects a second one with a clear error and UI message, preventing duplicate microphone processing and double usage metering. Publisher handover is explicit.
- Never write raw audio to disk, never persist or log transcripts. Document per-platform capture limitations (OBS does not expose every system or device audio through one interface); do not promise unsupported capture.

## 9. Backend extension (inside the existing `versefloo-api`)

Add `src/modules/obs/{auth,devices,sessions,connections,presentation,releases,routes}`; extend the OpenAPI spec and regenerate typed clients.

- **Endpoints:** `POST /v1/obs/device-authorization`, `POST /v1/obs/device-token`, `GET /v1/obs/device-authorization/status`, `POST /v1/obs/revoke`, `GET /v1/obs/connections`, `DELETE /v1/obs/connections/:id`, `POST /v1/obs/sessions/join`, `POST /v1/obs/sessions/leave`, `GET /v1/obs/sessions/current`, `POST /v1/obs/sessions/resume`, `GET /v1/obs/releases/latest`, `GET /v1/obs/releases/compatibility`. Plus the user-facing approval page/endpoint for the consent step (CSRF-protected, shows OBS client name/OS/version and requires explicit Approve/Deny).
- **Prisma models + migrations:** `ObsConnection`, `ObsDeviceAuthorization`, `ObsSession`, `ObsReleaseMetadata`, `ObsAuditEvent` with indexes, unique constraints, expiry cleanup (BullMQ job). Store hashes of codes/tokens, never plaintext.
- Authentication, ownership checks, rate limiting, audit logging on every sensitive operation. Plugin version checks: reject or warn for disabled/deprecated versions.
- Update the existing Sentry/Pino redaction rules for the new token types.

## 10. Standalone app and website additions (do not alter existing flows)

- **`/app/integrations/obs`** (linked from Account Settings/Device Management): Connect OBS Studio, downloads for Windows/macOS/Linux (OS suggested when reliably detectable), install instructions, connected OBS instances (status, last active, plugin and OBS version, OS), revoke one / disconnect all, supported OBS versions. OBS is optional; the standalone app stays fully functional without it.
- **Public site:** OBS integration feature section, how it works, install guide, supported OS, downloads, troubleshooting, FAQ. Reuse the existing visual design.
- Live console reflects OBS-originated changes and shows which client is the active audio publisher.

## 11. Admin dashboard additions (inside the existing admin app)

New OBS Studio section: connected/active instances, plugin versions, OS and OBS versions, failed connections, auth errors, latency, release history, supported/deprecated versions. SUPER only: set minimum supported plugin version, deprecate or disable versions, publish compatibility notices, manage release metadata. SUPPORT: view connections and errors, troubleshoot, revoke a compromised connection if the existing role matrix allows it. Enforce in the backend; audit every mutation.

## 12. Installers, updates, releases

- **Windows x64:** installer (NSIS or WiX) with OBS install detection (standard and custom paths), correct plugin directory, validation, upgrade handling preserving auth, clean uninstaller, useful errors, no overwriting unrelated OBS files, code signing when a certificate exists.
- **macOS:** Apple Silicon (and Intel/universal only if the OBS support matrix needs it), correct plugin bundle layout, .pkg, uninstall instructions, signing + hardened runtime + notarization scripts. Do not claim notarization unless actually completed with real Apple credentials.
- **Linux:** audit Ubuntu/Debian packages, Fedora where practical, Flatpak OBS compatibility, other installs. Provide binaries, install/uninstall scripts, dependency docs and version checks. Do not assume one binary fits all distributions.
- **Update check:** plugin compares installed vs latest compatible version, shows a notification, opens the official download page. Never silently replace binaries.
- **CI/CD (GitHub Actions):** build and test Windows x64, macOS, Linux targets; versioned artifacts named for architectures actually built (for example `VerseFloo-OBS-Plugin-v1.0.0-Windows-x64.exe`); SHA-256 checksums, signed artifacts where possible, release notes, compatibility, known issues. Prepare OBS plugin directory submission docs; do not claim approval.

## 13. Security and privacy

TLS only; secure device authorization; secure token storage, rotation, revocation; authenticated WebSocket; rate limiting; session ownership and source access validation; signed releases with checksum verification; minimum permissions. Never: embed provider keys or backend secrets, store passwords, store raw audio, persist transcripts, put tokens in scene files, log tokens, send audio/transcripts to Sentry, bypass subscription checks. Document local data storage and deletion behaviour (uninstall and Disconnect remove stored credentials).

## 14. Testing

- **Backend (Vitest, run for real):** device authorization (expiry, polling limits, denial, replay), token rotation/reuse detection, revocation, ownership, rate limits, sequence ordering, snapshot on reconnect, stale-update rejection, idempotent commands, audio-publisher exclusivity, one-logical-entitlement rule, subscription enforcement, usage metering with multiple clients (no double counting), failover events reaching OBS clients, admin permissions for OBS management, audit entries.
- **Plugin unit tests (CTest/GoogleTest or Catch2) against a mock server:** auth, token refresh/revoke, WebSocket handling, state machine and sequence ordering, reconnection, session join, source settings, scripture/lyrics rendering, source lifecycle, error handling, with sanitizer builds.
- **Real OBS integration tests on each OS (manual checklist with recorded results where automation is impossible):** plugin loads, dock appears/moves/resizes, account authorization, join existing session, add each source to a scene, updates without refresh, scene switching, OBS restart restores settings, network interruption reconnects, revocation disconnects, expired subscription enforced, usage correct, multiple sources do not create duplicate sessions, shutdown cleans up, OBS rendering not blocked (frame-time check).
- **Cross-platform:** install, upgrade, uninstall on Windows, macOS, supported Linux.
- **E2E synchronisation:** all seven scenarios in section 2 plus translation change in both directions and state restoration after interruption, using the mock speech providers and replay harness.
- **Standalone regression:** existing Playwright and API suites must still pass; new Playwright tests for `/app/integrations/obs` and the admin OBS section.

## 15. Docs, deliverables, phases

**Docs:** extend API.md, LIVE_PROTOCOL.md, INTEGRATIONS.md, VERIFICATION.md; add OBS_ARCHITECTURE.md, OBS_INSTALLATION.md, OBS_COMPATIBILITY.md, OBS_PLUGIN_RELEASES.md, OBS_TROUBLESHOOTING.md, plus plugin README.md.

**Deliverables:** four independent ZIPs: landing-main-app.zip, admin-dashboard.zip, versefloo-api.zip (all updated), and new versefloo-obs-plugin.zip (source, CMake, dock, three sources, auth, WebSocket client, secure storage, tests, per-OS build and installer scripts, CI workflows, docs). Generate real platform installers only where build environments and signing credentials exist; otherwise deliver scripts and report the gap.

**Phases (continue numbering after the master prompt):**

- 17 OBS research and compatibility audit
- 18 Shared session model and OBS backend module (API first, with tests)
- 19 Plugin foundation (CMake, lifecycle, SessionManager, threading)
- 20 Authentication and secure storage
- 21 Control dock
- 22 Presentation sources and rendering
- 23 Real-time synchronisation
- 24 OBS audio capture and publisher coordination
- 25 Standalone OBS management page and public site content
- 26 Admin OBS management
- 27 Cross-platform packaging and CI
- 28 Testing and bug-fixing
- 29 Release docs and final verification of all four deliverables

## 16. Definition of done

Standalone app unchanged and fully working (existing suites green, PWA installable). Plugin builds and loads in the supported OBS versions; dock registered natively; browser-based authorization works; credentials stored securely; revocation works; Scripture, Lyrics and Presentation sources addable to scenes with persistent properties; real-time two-way sync with the standalone app including reconnect snapshots and stale-update rejection; OBS can join or initiate a session; audio goes through the existing pipeline with Gemini-to-Deepgram failover and a single active publisher; manual/auto modes; usage metered once per session; subscription rules enforced server-side; no duplicate sessions from multiple sources; OBS stays responsive; installers and uninstallers for each OS verified or honestly reported as unverified; checksums generated; signing/notarization status accurately reported; docs complete; four ZIPs created and checked. A web page inside an OBS browser source does NOT count as done.

## 17. Final report

Add an OBS section: architecture, supported OBS versions and OS compatibility, dock, authentication, each source, synchronisation, audio capture, subscription enforcement, rendering approach, installer/signing/notarization status, release artifacts, test results, known limitations, ZIP and installer locations. Label every item Verified / Implemented but not verified / Mock-tested / Blocked by credentials or build infrastructure. Confirm explicitly: one account, one subscription, one Bible and song catalogue, one AI pipeline, standalone flows unchanged.

BEGIN WITH PHASE 17: INSPECT THE EXISTING WORKSPACE AND THE OBS SDK.
