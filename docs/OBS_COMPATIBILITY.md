# OBS compatibility audit (Phase 17)

Checked on 2026-12-01 against the official sources: the OBS Studio tags `32.0.0` and `33.0.3` (headers, loader code, `CMakePresets.json`), the release notes, the OBS knowledge base and `obs-plugintemplate` `master`. "Source-checked" below means the code or header was read. It does **not** mean the plugin was run there; run results belong in `VERIFICATION.md`.

## Decision

| Item | Choice |
|---|---|
| Minimum OBS | **32.0.0** |
| Build SDK | libobs and obs-frontend-api **32.0.x**, with the Qt 6 that OBS 32.0 was built with |
| Must be tested on | the newest 32.x and the newest 33.x |
| Unsupported | OBS 31 and older |

Why one build against 32.0:

- The module loader rejects a plugin compiled with a newer major.minor libobs and ignores the patch number (`libobs/obs-module.c`: `mod.ver() & 0xFFFF0000`, then `MODULE_INCOMPATIBLE_VER`). A 33.0 build cannot load in 32.x, so we build against the oldest supported version.
- `struct obs_source_info` only gained two fields at the **end** in 33 (`get_dark_icon`, `get_light_icon`). `obs_register_source` passes the struct size, so a 32.0 plugin keeps its layout.
- Qt keeps binary compatibility forward within Qt 6, so a plugin built with OBS 32's Qt should run on OBS 33's newer Qt. Only public Qt API may be used. **Load and unload verified on Windows x64, 2026-12-01:** one DLL built for 32.0.0 loaded and unloaded cleanly in OBS 32.2.2 and 33.0.3. It included sign-in and the dock, which were also used inside both versions (`VERIFICATION.md`). Sources and audio must be tested in both versions too.
- After `obs_frontend_add_dock_by_id` succeeds, OBS owns the dock's widget. If it fails, the plugin must delete the widget. The dock is removed on `OBS_FRONTEND_EVENT_EXIT`, because OBS turns its frontend API off straight after that event (checked in the 32.0.0 and 33.0.3 sources).

If one build fails the 33.x tests, ship one build per OBS major version. The release metadata already carries OBS version ranges, so this needs no API change.

## What changed in OBS 33.0

Third-party plugins have a new location and layout. Legacy locations load until at least OBS 34.0 (about August 2027). Qt 6.4–6.9 support was removed, so 33 needs Qt 6.10 or newer. Ubuntu 24.04 and FFmpeg 6/7 support were removed. Windows builds use Visual Studio 2026 with SDK 26100 (toolset v143 14.44). `gs_image_file` changed (we do not use it). Safe Mode does not load third-party plugins. The official template still pins 31.1.1, so its pins must be replaced.

## Install locations (source-checked)

| Platform | OBS 32.x | OBS 33.x |
|---|---|---|
| Windows, installed | `%ProgramData%\obs-studio\plugins\versefloo-obs\bin\64bit\versefloo-obs.dll`, data in `…\versefloo-obs\data` | `%ProgramData%\obs-studio\plugins\versefloo-obs\versefloo-obs.dll`, data in `…\versefloo-obs\data` |
| Windows, portable | `ProgramData` is ignored. `obs-plugins\64bit` and `data\obs-plugins\versefloo-obs` inside the OBS folder | `plugins\versefloo-obs\versefloo-obs.dll` and `…\data` inside the OBS folder |
| macOS | `~/Library/Application Support/obs-studio/plugins/versefloo-obs.plugin` | unchanged |
| Linux, per user | `~/.config/obs-studio/plugins/versefloo-obs/bin/64bit/` and `…/data` | `${XDG_DATA_HOME:-~/.local/share}/obs-studio/plugins/versefloo-obs/` and `…/data` |
| Linux, system | `<libdir>/obs-plugins` and `share/obs/obs-plugins/versefloo-obs` | `<libdir>/obs-modules/plugins` and `share/obs/obs-modules/plugins/versefloo-obs` (the 33 loader comments; distribution builds may differ) |
| Flatpak | extension point `com.obsproject.Studio.Plugin`, `lib/obs-plugins` | same extension point, now versioned (`stable;test`), `lib/obs-modules/plugins`; legacy merge directories remain |

Consequences for the installers:

- The installer must detect the OBS version and use that version's layout. Upgrading from 32 to 33 leaves the plugin in a legacy folder: it still loads, but is flagged. Running the installer again moves it.
- The Windows flat and `bin\64bit` layouts share one parent folder. Installing both is not assumed to be safe: OBS 33 skips the legacy copy only if the new one loaded. The installer writes **one** layout and removes our own file from the other.
- Never write to `C:\Program Files\obs-studio`, except that a portable OBS folder the user picks may be used. Never remove files we did not install.
- The knowledge base says Linux guidance is "coming soon". The 33.x Linux rows come from the loader source and must be rechecked before each release.

## API used

Every call was found in the headers of **both** 32.0.0 and 33.0.3.

| Purpose | Calls |
|---|---|
| Dock | `obs_frontend_add_dock_by_id`, `obs_frontend_remove_dock` |
| Frontend lifecycle | `obs_frontend_add_event_callback`, `obs_frontend_remove_event_callback`; events `FINISHED_LOADING`, `SCENE_COLLECTION_CLEANUP`, `EXIT`; `obs_frontend_get_main_window` |
| Sources | `obs_register_source`, flags `OBS_SOURCE_VIDEO`, `OBS_SOURCE_CUSTOM_DRAW`, `OBS_SOURCE_SRGB`, `obs_source_update_properties` |
| Safe references | `obs_source_get_weak_source`, `obs_weak_source_get_source`, `obs_weak_source_release`, `obs_source_get_uuid`, `obs_get_source_by_uuid` |
| Graphics | `obs_enter_graphics`, `obs_leave_graphics`, `gs_texture_create`, `gs_texture_set_image`, `gs_texture_destroy`, `gs_blend_function_separate`, `gs_effect_set_texture_srgb`, `gs_enable_framebuffer_srgb` |
| Audio | `obs_enum_sources`, `obs_source_get_output_flags`, `obs_source_removed`, `obs_get_source_by_uuid`, `obs_source_add_audio_capture_callback`, `obs_source_remove_audio_capture_callback`, `obs_get_audio_info`, `get_audio_channels`; the `source_remove` signal. Capture callbacks receive OBS's output format, planar float (`obs-source.c`, 32.0.0). The plugin resamples to 16 kHz itself (`src/session/audio_capture.cpp`) instead of using `audio_resampler_*`, so the conversion is the same on every system and can be unit-tested |

The audio calls added on 2026-12-04 (`obs_source_removed`, `get_audio_channels`, the `source_remove` signal) were checked in the 32.0.0 headers and source, and ran inside OBS 33.0.3 in `tests/e2e_audio.mjs`; the 33.0.3 headers were not opened for them.

**Dock API by version** (headers checked at 30.0.0, 31.0.0, 32.0.0 and 33.0.3):

| Call | 30.0 | 31.0 | 32.0 | 33.0.3 |
|---|---|---|---|---|
| `obs_frontend_add_dock_by_id` (used) | yes | yes | yes | yes |
| `obs_frontend_add_custom_qdock` | yes | yes | yes | yes |
| `obs_frontend_add_dock` | yes | yes | removed | removed |

OBS owns the dock frame, so docking, floating, resizing and saved layout come from OBS. The dock ID `versefloo-control-dock` must never change, because OBS restores the layout by ID.

## Platform matrix

| Platform | Built | Status |
|---|---|---|
| Windows 10/11 x64 | yes | Target. See `VERIFICATION.md` for results |
| macOS Apple Silicon, macOS 13 or newer | yes, in CI | OBS 33 targets macOS 13.0. **Not verified**: no Mac available |
| macOS Intel | not in v1 | OBS still ships an Intel build. Add a universal build if churches need it |
| Ubuntu 24.04 x64 | yes, in CI | For OBS 32.x only; OBS 33 dropped 24.04. **Not verified** |
| Ubuntu 26.04 x64 | separate build | For OBS 33.x. Needs its own build and CI image. **Not verified** |
| Fedora, Arch and others | build from source | Distribution Qt and libobs versions vary. No binary is promised |
| Flatpak OBS | separate extension build | Host binaries must not be copied into the sandbox. **Not verified** |
| Windows on ARM | no | Not planned for v1 |

No single Linux binary fits every distribution. The install script checks the distribution, the libobs version and the Qt version, and stops with instructions if they do not match.

## Build tools

| Platform | Needed |
|---|---|
| Windows | Visual Studio 2022 (v143) or newer, a Windows SDK of at least 10.0.20348 (OBS's own check in 33.0.3), CMake 3.28+ (the minimum in OBS's presets) |
| macOS | The template lists Xcode 16 and CMake 3.30.5. Building **OBS 33 itself** needs Xcode and SDK 26.5; whether a plugin built on the 32.0 SDK does too is not verified |
| Ubuntu | CMake 3.28+, ninja, pkg-config, build-essential, libobs and Qt 6 development packages |

The build machine's state and any failed tool installs are recorded in `VERIFICATION.md`.

## Rendering

Text is laid out with Qt into a premultiplied `QImage` on a worker thread, then uploaded to a `gs_texture` on the graphics thread. No browser runtime is used. See `OBS_ARCHITECTURE.md`.

## Network client

Checked in the official Windows x64 zips of OBS 32.2.2 and 33.0.3: both contain Qt Core, Gui, Network, Svg, Widgets and Xml. Neither contains a Qt TLS plugin (there is no `tls` folder) or Qt WebSockets, so the plugin cannot rely on Qt for HTTPS. Both contain `libcurl.dll`, but OBS can change or remove its copy in any version.

**Chosen: libcurl.**

| Platform | libcurl | TLS and trusted certificates |
|---|---|---|
| Windows | 8.21.0, built into the plugin and pinned by checksum | Schannel, with the Windows certificate store |
| macOS, Linux | The system's copy, 7.86 or newer | Whatever the system's copy uses |

curl makes the connection and checks the certificate. The WebSocket handshake and framing are our own code (`src/websocket`), so curl's optional WebSocket support is not needed. Certificate and host name checks cannot be turned off, TLS 1.2 is the minimum, redirects are never followed, and plain `http://` works only for `127.0.0.1` and `localhost`. On Windows, a certificate is still accepted if its revocation server cannot be reached. Test results are in `VERIFICATION.md`. macOS and Linux are **not verified**.

## Licence

`obs-plugintemplate` is GPL-2.0 and the plugin links libobs (GPL-2.0-or-later). By the owner's decision the plugin folder is licensed **GPL-2.0-or-later**; the rest of the repository stays MIT. Everything statically linked into the plugin must be GPL-compatible. Get this confirmed by a lawyer before release.
