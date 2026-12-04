# OBS architecture

This is the design of the OBS plugin and its server side (addendum phases 18–27). It describes how it works, not what has been verified; see `VERIFICATION.md` for results.

## One platform, two clients

The API is the only authority for accounts, subscriptions, usage, Bible and song permissions, live sessions, what is on screen, and AI. The web app and the OBS plugin are both clients. The plugin has no detection, no catalogue and no accounts of its own.

```
web console ──cookie + Origin──┐                    ┌── audience screens
                               ├─ /v1/live/ws ─ LiveSession ─ Redis state + pub/sub
OBS plugin ──Bearer token──────┘     (one owner process per church)
```

Both clients use the same gateway, `GET /v1/live/ws`. A request with an `Authorization: Bearer` header is authenticated as an OBS connection and must not send an `Origin`. Every other request keeps today's cookie, `Origin` and active-device checks unchanged.

## Shared presentation state

There is one state per live session. The process holding the church's Redis lock owns the session and is the **only** writer.

| Field | Meaning |
|---|---|
| `sessionId` | The `ServiceSession` ID |
| `version` | Session version. It rises each time the church starts a session, so a new session always outranks an old one |
| `sequence` | Starts at 1 and rises by exactly 1 for every state change within a session |
| `item` | Scripture, song stanza or cleared |
| `bibleCode`, `mode`, `appearance` | Translation, auto or manual, and appearance settings |
| `listening`, `provider`, `backup` | Speech state |
| `audioPublisher` | The one client allowed to send audio, or null |

Client rules, implemented the same way in the plugin and in the web client:

1. Lower `version`: discard as stale.
2. Higher `version`: discard the local state and request a snapshot, unless the message is a snapshot.
3. Same `version`, `sequence` not higher: discard as stale or duplicate.
4. Same `version`, `sequence` exactly one higher: apply.
5. Same `version`, larger jump: do not apply; request a snapshot.
6. Snapshots replace the local state, unless their version or sequence is older.
7. When disconnected, sources show their configured disconnected or cleared state. They never show old content as current.

State-change events carry the full new state. Short-lived events (usage ticks, suggestions, provider status) carry the current `version` and `sequence` but do not raise them, so dropping one under backpressure does not cause a gap.

**Storage:** the state is in Redis with a short expiry, renewed together with the session lock. If the owner process dies, the state expires and clients see no active session instead of old content. Ending a session also publishes a final cleared state. The existing audience-screen key `vf:audience:last:*` keeps its current behaviour; the plugin never reads it.

**Commands:** each session has one command queue. Console commands, OBS commands and automatic detections all change state through it, so the server decides their order. Slow work (speech, Claude) runs outside the queue; only the decision and the resulting change run inside it. Each command has a client command ID. The owner remembers recent results by client and command ID, so a repeat returns the original result and does not run twice. Every command is acknowledged with the resulting sequence, or an error.

**Several API instances:** a command that reaches a non-owner instance is forwarded to the owner over pub/sub, and the results come back the same way. Audio from an OBS client on another instance is relayed the same way, in memory only, never stored.

## Sessions, entitlement and usage

- A church has one live session at a time, enforced by the existing Redis lock. Clients that join it share **one** device entitlement and one usage record. Starting a second session is refused with `session_active`.
- Joining from OBS does not use a device switch. The web console must still be on the account's active device. The number of authorised OBS connections per account is limited.
- Present-only and listening are states of the same session. Moving between them keeps the session ID, so OBS stays attached. Talk time counts only while listening, with the existing idle cap. More clients never add usage.
- Reaching the allowance never stops a running session. Starting to listen, including in a present-only session, requires a permitted subscription state and remaining talk time.

## Audio publisher

A session has at most one publisher, which is either the console or one OBS connection. The server drops audio from anyone else. A second client that asks to publish gets `publisher_active`, naming the current publisher. A handover happens only when the user confirms it and the client sends an explicit takeover; the previous publisher is told to stop capturing.

**Capture in the plugin** (`src/audio/obs_audio.cpp`, `src/session/audio_capture.cpp`):

- The dock's chosen audio source (any OBS input with audio) is captured with `obs_source_add_audio_capture_callback`, only while the latest snapshot says this OBS is the connected publisher. OBS calls it on the source's audio thread with OBS's output format: planar 32-bit float at OBS's sample rate (44.1 or 48 kHz) and channel count.
- The callback only mixes the channels down to mono and copies the block into a fixed-size single-writer, single-reader ring (2 s). It never locks, waits or allocates. A block that does not fit is dropped whole and counted. Muted audio is sent as silence.
- The audio worker resamples to 16 kHz with a windowed-sinc filter (Blackman window, 16 zero crossings, cut-off at 90% of 8 kHz), so sound above the new limit is removed instead of folding back as noise. It cuts the result into 100 ms PCM16 frames and hands them to `SessionManager::send_audio`, which keeps at most 2 s and never sends old audio later.
- Stopping drops everything queued and any part-filled frame, and waits until the worker confirms, so nothing from before the stop is sent afterwards. The plugin holds a reference to the captured source, so it cannot be destroyed under the callback; removing the callback waits for a running one, because OBS calls it under the source's callback lock.
- If the user deletes the source being captured, capture stops and the plugin sends `obs.audio.stop`, so the session does not wait for audio that will never come.
- Capture changes are made on Qt's main thread. Snapshot changes from the network worker queue one update there.
- Limits: only OBS inputs are offered (not the output mix). Audio routed outside OBS, and devices OBS cannot open, cannot be captured. On macOS, desktop audio needs OBS's own capture source and the system's permission; on Linux, PulseAudio and PipeWire sources work as OBS exposes them. Only Windows has been run.

## OBS sign-in

This is a device-grant flow, like RFC 8628:

1. The plugin requests a device code and a short user code, then opens the approval page in the browser.
2. The user signs in with the normal email code, checks the client name, OS and version, and chooses Approve or Deny. Both actions are CSRF-protected.
3. The plugin polls no faster than the server's interval. Polling too fast returns `slow_down` and lengthens the interval. Codes expire and work once.
4. The server issues a short-lived access token and a rotating refresh token. Only hashes are stored. Reusing an old refresh token revokes the connection.

Revoking a connection, suspending the account, an admin device reset or deleting the account closes the plugin's socket promptly. Connected sockets are also rechecked periodically, in case a pub/sub message is lost.

## Plugin structure

```
Dock (Qt main thread) ──┐
                        ├── SessionManager ── network worker ── HTTPS / WSS
Sources (3 types) ──────┘        └── immutable state snapshots
   └── render worker (QImage) ── graphics thread (gs_texture)
OBS audio callback ── bounded lock-free queue ── audio worker ── network worker
```

| Thread | Allowed to |
|---|---|
| Qt main | Update the dock. No network or audio conversion. The only JSON it handles is the small appearance setting, read only when it changes, and short commands |
| Dock workers (two) | One starts, cancels and ends sign-in, which can take about a second. The other searches for songs and adds them |
| OBS graphics | Upload a finished image and draw it. No layout, network or waiting |
| OBS audio | Copy samples into a bounded queue, or drop them if it is full. No resampling, locks that can block, or network |
| Network worker | HTTP, WebSocket, JSON and reconnecting |
| Render worker | Text layout into an image |
| Audio worker | Resample to 16 kHz mono PCM16 and cut it into 100 ms frames |

Lifetime rules:

- `SessionManager` is the only shared object. Sources and the dock subscribe with RAII tokens. Destroying a token guarantees that its callback is not running and will not run again.
- Callbacks never hold raw source or widget pointers. OBS sources are held as weak references and Qt objects as `QPointer`.
- `SessionManager` publishes immutable snapshots, so drawing never waits on a network lock.
- At shutdown the order is: stop audio capture, remove the dock, stop the workers and join them, then release graphics resources inside `obs_enter_graphics`.

## Dock

- `Dock` contains only widgets. `DockController` connects it to `SignIn` and `SessionManager`, and is the only part that uses the network. Both are tested without OBS.
- Callbacks from other threads only queue one refresh on Qt's main thread. The refresh then reads the latest snapshot, so many quick changes cause one update.
- The dock's contents are created the first time it is opened, after it is already inside OBS. Qt applies OBS's whole theme again to everything inside a widget each time that widget moves to a new parent.
- `SignIn::account()` changes on every sign-in and sign-out. Song replies for an older account are dropped, and anything typed, edited or found is cleared.
- The server's next, previous and clear act on whatever is on screen. Verse buttons therefore work only while scripture is showing, and stanza buttons only while lyrics are showing.
- Text from the server is always shown as plain text. The sign-in address is checked again just before it is opened.
- The chosen audio source is saved in the scene collection as its OBS UUID, and nothing else is.

## Rendering

**Chosen: Qt text layout into a `QImage`, uploaded as a texture.** It needs no browser runtime, uses the Qt that OBS already includes, and shares one code path on all three systems.

- The worker lays out text into `QImage::Format_ARGB32_Premultiplied` at the source's configured size, and shrinks the text to fit when auto-resize is on.
- Images are cached by state version, sequence, source settings and size. Each job has a generation number, so late results are discarded.
- The graphics thread uploads the newest image as `GS_BGRA` with `gs_texture_create` or `gs_texture_set_image`, and draws with premultiplied blending and correct sRGB handling. Transitions cross-fade the previous and next textures.
- Fonts differ between systems. The plugin bundles an open-licensed default font so default output is consistent. Fonts picked by the user depend on what is installed.

Rejected: a browser source (the addendum rules it out), CEF or Qt WebEngine (an extra runtime to package on three systems), and embedding OBS's text sources (they differ by platform).

## Updates

When the dock is created, the controller's song worker asks `GET /v1/obs/releases/latest` for this OS, architecture and OBS version, with no sign-in. Values the API would not accept are left out of the question instead of being sent. If the newest supported release is newer than this plugin (compared by number; a pre-release is older than its release), the dock shows "VerseFloo for OBS <version> is available." with a **Download** button that opens versefloo.com/obs. Versions from the server are shown only if they are plain version numbers. The plugin never downloads or replaces files. A failed check is silent and is tried again the next time OBS starts.

## Packaging

The official obs-plugintemplate CMake modules build and install the plugin; scripts in `versefloo-obs-plugin/scripts` and `installers/` turn that into release files, and `.github/workflows/obs-plugin.yml` runs them on Windows, macOS and Linux. Each installer writes the layout of the OBS version it finds, removes only VerseFloo's own files, and leaves the saved sign-in alone on upgrade. See `OBS_INSTALLATION.md` and `OBS_PLUGIN_RELEASES.md`.

## Data on the user's computer

| Data | Where | Removed when |
|---|---|---|
| Refresh token | Windows Credential Manager, macOS Keychain, or Linux Secret Service (encrypted-file fallback, documented in `OBS_INSTALLATION.md`) | The user disconnects, or the uninstaller removes it |
| Access token | Memory only | OBS closes |
| Source appearance | The OBS scene collection; never contains tokens | The user deletes the source |
| Audio, transcripts, lyrics, Bible text | Memory only; never written or logged | Immediately after use |
