# VerseFloo for OBS Studio

A native OBS Studio plugin for VerseFloo (versefloo.com). It adds:

- a **VerseFloo control dock**: connect your VerseFloo account, start or join the live service, listen from an OBS audio source, and control scripture, lyrics, translation and appearance;
- three **sources** drawn by the plugin itself (no browser source): **VerseFloo Scripture**, **VerseFloo Lyrics** and **VerseFloo Presentation**.

The plugin is a second client of the same VerseFloo platform as the web app: the same account, subscription, Bible and song catalogue, and AI pipeline. It has no accounts, catalogue or speech recognition of its own.

Licence: GPL-2.0-or-later (this folder only; see `LICENSE`). The bundled Plus Jakarta Sans font is under the SIL Open Font License (`data/fonts/OFL.txt`).

## Requirements

- OBS Studio **32.0 or later**, 64-bit. Tested in OBS 32.2.2 and 33.0.3 on Windows 11.
- Windows 10/11 x64, macOS 12+ (Apple Silicon and Intel), or Linux x86_64. Only Windows has been built and run; see `../docs/VERIFICATION.md`.
- A VerseFloo account. Signing in happens in your browser; the plugin never asks for a password.

## Install

Download from versefloo.com/obs, close OBS, and run the installer for your system. Details, manual installs, uninstalling and what is stored on your computer: `../docs/OBS_INSTALLATION.md`. Problems: `../docs/OBS_TROUBLESHOOTING.md`.

## Build

| System | Command | Output |
|---|---|---|
| Windows | `scripts\build-windows.cmd` (Visual Studio 2022 Build Tools with C++) | `build_x64\RelWithDebInfo\versefloo-obs.dll` |
| Windows release files | `scripts\package-windows.cmd` (also needs NSIS 3) | `release\<version>\`: installer, zip, `SHA256SUMS.txt` |
| macOS | `scripts/package-macos.sh` (Xcode 15+) | `release/<version>/`: `.pkg`, zip, `SHA256SUMS.txt` |
| Linux | `scripts/package-linux.sh` (Ubuntu 24.04, OBS PPA; packages listed in the CI workflow) | `release/<version>/`: `.tar.gz`, `SHA256SUMS.txt` |

The first Windows build downloads the OBS 32.0.0 sources and prebuilt dependencies pinned in `buildspec.json` (their SHA-256 is checked) and builds libobs, which takes about 30 minutes. CI builds all three systems: `../.github/workflows/obs-plugin.yml`.

Developers can point the plugin at another API with `VERSEFLOO_API_URL` (https, or http on this computer only).

## Test

| What | Command |
|---|---|
| Unit tests (core, network against a mock server, dock and drawing with real Qt) | `scripts\test-windows.cmd` (add `asan` for AddressSanitizer); elsewhere `cmake -S . -B build && cmake --build build && ctest --test-dir build` |
| Load test in a portable OBS | `python -I scripts/smoke_test_obs.py <portable OBS folder>` |
| Plugin code against the real API | `node tests/e2e_api.mjs build/versefloo-network-tests.exe` (the program the unit-test build makes) |
| Inside a portable OBS with the real API | `node tests/e2e_obs.mjs` (dock), `tests/e2e_sources.mjs` (sources), `tests/e2e_audio.mjs` (listening), `tests/e2e_sync.mjs` (the sync scenarios), each with `<portable OBS folder> [pictures folder]` |

The end-to-end tests need `E2E_DATABASE_URL` pointing at a test database (its name must contain "test") prepared with `prisma migrate deploy`, the seed, and `versefloo-api/tests/e2e-seed.ts`. They refuse to run if Windows already holds a VerseFloo sign-in, use their own scene collection, and clean up after themselves.

## Layout

```
src/plugin.cpp       OBS entry points: dock, sources, audio capture, saved settings
src/audio            OBS audio capture callback (plugin only)
src/session          shared state, ordering rules, the connection manager, audio conversion
src/websocket        WebSocket framing and handshake (TLS by libcurl)
src/api, src/auth    HTTPS requests, device sign-in, secure storage per system, update check
src/dock             the control dock (Qt widgets) and its controller
src/sources          the three sources and their text drawing
tests/               unit tests (Catch2), mock API server, in-OBS tests
installers/          Windows (NSIS), macOS (pkg, notarization), Linux (install scripts)
```

Design: `../docs/OBS_ARCHITECTURE.md`. Supported versions and APIs used: `../docs/OBS_COMPATIBILITY.md`. Releases: `../docs/OBS_PLUGIN_RELEASES.md`.

Support: support@versefloo.com
