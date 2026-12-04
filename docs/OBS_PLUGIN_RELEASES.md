# VerseFloo for OBS Studio: releases

For the VerseFloo team that builds, publishes and supports plugin releases.

## Versions

- The version is in `versefloo-obs-plugin/buildspec.json` (`version`). It is compiled into the plugin and sent to the API at sign-in and with every token renewal, so the server always knows which version each connection runs.
- Format: `MAJOR.MINOR.PATCH`, with optional pre-releases such as `1.1.0-beta.1`. A pre-release is older than the release it leads to.
- The plugin compares versions by number (`1.0.10` is newer than `1.0.9`).

## Building the release files

CI builds everything: `.github/workflows/obs-plugin.yml`. Pushing a tag `obs-v<version>` (for example `obs-v1.0.0`) runs the unit tests on Windows, macOS and Linux (and with sanitizers on Linux), builds the three packages, collects them with one `SHA256SUMS.txt`, and creates a **draft** GitHub release. A person checks the draft and publishes it.

| File | Built by | Signed |
|---|---|---|
| `VerseFloo-OBS-Plugin-v<version>-Windows-x64.exe` (installer) | `scripts/package-windows.cmd` | Only if `WINDOWS_SIGN_PFX_BASE64` and `WINDOWS_SIGN_PASSWORD` are set (Authenticode, SHA-256, timestamped). The DLL is signed before it goes into the installer |
| `VerseFloo-OBS-Plugin-v<version>-Windows-x64.zip` (manual install) | same | The DLL inside, as above |
| `VerseFloo-OBS-Plugin-v<version>-macOS-Universal.pkg` | `scripts/package-macos.sh` | Only with the macOS secrets: Developer ID Application for the bundle (hardened runtime), Developer ID Installer for the package, then notarized and stapled (`installers/macos/notarize.sh`) |
| `VerseFloo-OBS-Plugin-v<version>-macOS-Universal.zip` | same | as above |
| `VerseFloo-OBS-Plugin-uninstall-macOS.sh` | same | No |
| `VerseFloo-OBS-Plugin-v<version>-Linux-x86_64.tar.gz` | `scripts/package-linux.sh` on Ubuntu 24.04 | No (Linux plugins are not signed; users check `SHA256SUMS.txt`) |
| `SHA256SUMS.txt` | `scripts/checksums.py` | No |

Names state the architecture actually built. Do not rename an artifact to claim an architecture it was not built for.

**Current signing status: nothing is signed.** VerseFloo has no Windows code-signing certificate and no Apple Developer ID yet. Unsigned Windows installers trigger SmartScreen warnings; unsigned macOS packages are blocked by Gatekeeper until the user overrides it. Never describe a release as signed or notarized unless the CI log shows the signing and `stapler validate` steps passing.

## Publishing a release

1. Update `version` in `buildspec.json`, add the release notes below, and merge.
2. Tag the merge commit `obs-v<version>` and push the tag.
3. When CI finishes, open the draft release. Check every file is there, that `SHA256SUMS.txt` matches (`python scripts/checksums.py --check <folder>`), and the signing lines in the log.
4. Install each package on a clean machine with the oldest and newest supported OBS (`OBS_COMPATIBILITY.md`), and run the checks in "Release checklist" below.
5. Publish the GitHub release.
6. In the admin dashboard's **OBS Studio** section (SUPER only), add the release metadata: version, minimum and maximum OBS version, one download per system and architecture (an https link on versefloo.com and its SHA-256), notes and known issues, and publish it. From then on, `GET /v1/obs/releases/latest` returns it, and older plugins show "VerseFloo for OBS <version> is available." with a **Download** button that opens versefloo.com/obs.
7. Update versefloo.com/obs downloads (they read the same metadata).

The plugin never downloads or installs updates itself.

## Deprecating or disabling a version

In the admin dashboard (SUPER only, audited):

- **Minimum supported version:** older plugins are refused at sign-in and on connect, and show "This version of the VerseFloo plugin is no longer supported. Download the latest version from versefloo.com."
- **Deprecated:** still works; the dock shows "This version of the plugin will stop being supported. Please update it at versefloo.com/obs."
- **Disabled:** refused, like a version below the minimum. Use this for a release with a serious bug.
- **Compatibility notice:** returned by `GET /v1/obs/releases/compatibility`. Neither the web pages nor the plugin display it yet (known gap).

## Release checklist

On each system with the oldest and newest supported OBS:

- [ ] Fresh install; OBS loads the plugin (`[versefloo] Version … loaded` in the log); **Docks → VerseFloo** appears.
- [ ] Connect Account; approve in the browser; the dock shows Connected.
- [ ] Add Scripture, Lyrics and Presentation sources; they follow the web console without a refresh.
- [ ] Start Listening from an OBS audio source; the web console shows OBS as the audio source.
- [ ] Restart OBS: still signed in; source settings kept.
- [ ] Disconnect the computer in the customer app: the dock signs out within seconds.
- [ ] Upgrade from the previous release: still signed in.
- [ ] Uninstall: files and saved sign-in removed; OBS's own files untouched.

On Windows, the automated version of most of this is `tests/e2e_obs.mjs`, `e2e_sources.mjs`, `e2e_audio.mjs` and `e2e_sync.mjs` in portable OBS copies (`versefloo-obs-plugin/README.md`).

## OBS plugin directory (obsproject.com forums, "Plugins" resources)

Prepared, **not submitted**, and no approval is claimed. A submission needs:

- Name: VerseFloo for OBS Studio. Category: Tools. Licence: GPL-2.0-or-later, with a link to the public source repository (the plugin folder must be public before submitting, because the plugin links libobs).
- Supported versions: OBS 32.0 and later; Windows x64 (macOS and Linux once they have been built and checked).
- Description: what the dock and the three sources do; that a VerseFloo account and subscription are needed; that audio is sent to VerseFloo's servers only while listening is on, and nothing is stored.
- Screenshots of the dock and of the sources in a scene (the in-OBS tests can save them: pass a pictures folder).
- Download links to the GitHub release, and the SHA-256 checksums.
- Support contact: support@versefloo.com.

## Release notes

### 1.0.0 (not yet released)

First release.

- Control dock: connect your account in the browser (no password in OBS); start, join and stop the live service; listen from an OBS audio source; auto and manual modes; scripture search, next and previous verse, translation; song search, show lyrics, next and previous stanza, add to the current set; appearance for scripture and lyrics; talk time and subscription status; update notice.
- Sources: VerseFloo Scripture, VerseFloo Lyrics and VerseFloo Presentation, drawn by the plugin with a bundled open-licence font, transparent by default, with cross-fade transitions.
- Sign-in stored in Windows Credential Manager, macOS Keychain or the Linux Secret Service.
- Works with the web console in the same live service, with one shared talk-time count.

Compatibility: OBS 32.0 or later. Built and tested on Windows x64 with OBS 32.2.2 and 33.0.3.

Known issues:

- The installers and plugin files are not signed.
- macOS and Linux packages have not been built or tested yet.
- The Linux archive does not work with the Flatpak OBS; a Flatpak extension is planned.
- The Windows uninstaller removes the saved sign-in only for the Windows account that runs it.
