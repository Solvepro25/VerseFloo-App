# Final report: OBS Studio plugin

The OBS section of the final report (addendum §17), as of 2026-12-04. Every item is labelled **Verified** (run here and passed), **Mock-tested** (run against a mock), **Implemented, not verified** (written but never built or run), or **Blocked** (needs credentials or build machines VerseFloo does not have yet). Test details and counts: `VERIFICATION.md`. Machine: Windows 11 x64, 8 GB RAM, PostgreSQL 16, no Redis (in-memory), mock email and speech.

## One platform

Confirmed: one account system, one subscription, one Bible and song catalogue, one AI pipeline. The plugin signs in with the existing VerseFloo accounts, the API enforces every subscription and catalogue rule, and OBS audio goes through the same speech pipeline as the web console. The standalone flows are unchanged: the 120 original API tests still pass among the 219, and today's work did not touch the web apps (the browser suite last ran on 2026-12-01: 374 passed).

## Architecture

The API is the only authority. The web console and the plugin are two clients of the same live gateway, sharing one presentation state per live session with a version and sequence number. Clients reject stale updates and ask for a snapshot on a gap. See `OBS_ARCHITECTURE.md`. **Verified** for one API instance; several instances with real Redis: **Implemented, not verified**.

## Supported OBS versions and systems

| | Status |
|---|---|
| OBS 32.2.2 and 33.0.3, Windows 11 x64, one plugin build against the 32.0.0 SDK | **Verified** |
| Other OBS 32.x and 33.x | Expected to work (same API), not run |
| macOS 12+ universal, Linux x86_64 (Ubuntu 24.04) | **Implemented, not verified**: code, build scripts and CI written; never built |

## Dock

Native dock through `obs_frontend_add_dock_by_id`, created lazily so a closed dock costs OBS about 1 ms. Sign-in, service, listening, scripture, lyrics, appearance and session sections, the update notice, and every message in `OBS_TROUBLESHOOTING.md`. **Verified** in both OBS versions (23 of 23 in-OBS checks), plus 33 dock and 10 controller unit tests with real Qt widgets. Not driven inside OBS: the appearance editor, suggestions in manual mode, Add to Current Set, and choosing a translation in the drop-down (UI Automation cannot trigger a Qt drop-down choice; covered by unit and API tests).

## Authentication

Browser device sign-in with explicit approval (no password in OBS), rotating refresh tokens with reuse detection, revocation that signs the plugin out within seconds. **Verified** on Windows against the real API, with Windows Credential Manager. macOS Keychain and Linux Secret Service (with encrypted-file fallback): **Implemented, not verified**.

## Sources

| Source | Status |
|---|---|
| VerseFloo Scripture | **Verified** in both OBS versions |
| VerseFloo Lyrics | **Verified** in both OBS versions |
| VerseFloo Presentation (scripture or lyrics, cross-fade, clears when cleared) | **Verified** in both OBS versions |

Transparent by default; theme, font, colours, opacity, alignment, margins, line spacing, transition, shown parts, and disconnected behaviour through OBS's properties; settings survive restarts; no tokens or content in scene files. 32 of 32 in-OBS checks in each version, including pixel checks of colour and alignment, 300 sources created and deleted during changes, and average frame times of about 1 ms.

## Rendering

Qt text layout into an image on a worker thread, uploaded as a texture on OBS's graphics thread, with the bundled Plus Jakarta Sans font (OFL). No browser runtime. **Verified** on Windows; the same code on macOS and Linux is **not verified**.

## Synchronisation

| Scenario | Inside OBS (real plugin) | API (scripted OBS client) |
|---|---|---|
| 1. The console detects scripture, OBS updates | **Verified** | **Verified** |
| 2. Next Verse in OBS, the console updates | **Verified** | **Verified** |
| 3. Translation change in either | Console to OBS **Verified**; OBS to console covered by unit tests only | **Verified** both ways |
| 4. AI song detection reaches the OBS Lyrics source | **Verified** (speech mocked) | **Verified** |
| 5. A song picked in OBS updates the console | **Verified** (console; the audience screen at API level) | **Verified**, with the audience screen |
| 6. Reconnecting after a network drop restores the latest state | **Verified** (`e2e_sources.mjs`, connection cut by a proxy) | **Verified** |
| 7. Several OBS sources and scenes stay consistent, one session | **Verified** (two scenes, identical pictures, one OBS client) | **Verified** (two OBS installations) |

## Audio capture

OBS's audio capture callback on the input chosen in the dock, a lock-free queue on OBS's audio thread, 16 kHz mono PCM16 in 100 ms frames, one audio publisher per session with explicit takeover. **Verified** inside both OBS versions: frames reached the speech pipeline at 9.6 to 9.9 a second with none dropped, Stop Listening and deleting the source both stopped listening, and no audio or speech text reached the disk or logs. The speech itself was the mock; real Gemini and Deepgram are **Blocked** by missing credentials. macOS and Linux capture: **not verified**.

## Subscription enforcement

Server-side: trial, active, grace, paused, cancelled, expired, talk-hour allowance, translation permissions, one logical device per live session, a running service never stopped. **Verified** by the API suite. The plugin only displays these states.

## Installers, signing and notarization

| | Status |
|---|---|
| Windows NSIS installer and zip, with OBS detection, per-version layout, portable support, upgrade and uninstaller | **Verified** for portable OBS 32.2.2 and 33.0.3 (silent install, layout, OBS loads it, upgrade, clean uninstall: 20 of 20 checks); installing into a normal OBS (ProgramData) **not verified** |
| macOS `.pkg`, notarization script, uninstall script | **Implemented, not verified** |
| Linux archive with install and uninstall scripts | **Implemented, not verified** |
| CI on GitHub Actions (Windows, macOS, Linux; sanitizers on Linux; draft release on `obs-v*` tags) | **Implemented, not verified** (never pushed to run) |
| Windows Authenticode signing | **Blocked**: no certificate |
| Apple Developer ID signing and notarization | **Blocked**: no Apple credentials |
| SHA-256 checksums | **Verified** (`SHA256SUMS.txt` written and checked) |
| OBS plugin directory | Submission prepared in `OBS_PLUGIN_RELEASES.md`; **not submitted** |

## Release artifacts and ZIPs

- Windows release files (unsigned): `versefloo-obs-plugin/release/1.0.0/` (`VerseFloo-OBS-Plugin-v1.0.0-Windows-x64.exe`, `.zip`, `SHA256SUMS.txt`), also inside the plugin ZIP.
- The four ZIPs (`python scripts/package-zips.py`): `dist-zips/landing-main-app.zip`, `admin-dashboard.zip`, `versefloo-api.zip`, `versefloo-obs-plugin.zip`.

## Test results (summary)

| Suite | Result |
|---|---|
| API (Vitest) | 219 of 219 |
| Plugin unit tests | 68 of 68 test entries, normally and with AddressSanitizer |
| Plugin against the real API (`e2e_api.mjs`) | 12 of 12 checks (59 inside the test program) |
| Load test | 10 of 10 in OBS 32.2.2 and 33.0.3 |
| Inside OBS: dock / sources / listening / sync | 23/23, 32/32, 14/14, 13/13 in each of OBS 32.2.2 and 33.0.3 |
| Deliberate bugs caught (this phase) | audio code 10 of 10, update check 8 of 8 |

## Known limitations

- Nothing is signed; macOS and Linux have never been built or run; the Windows installer has been run only into portable OBS copies.
- The Linux archive does not work with the Flatpak OBS; a Flatpak extension is not built.
- Several API instances with real Redis have not been run.
- The compatibility notice set in the admin dashboard is returned by the API but not yet shown anywhere.
- The Windows uninstaller removes the saved sign-in only for the Windows account that runs it.
- Choosing a translation in the dock's drop-down could not be automated inside OBS.
