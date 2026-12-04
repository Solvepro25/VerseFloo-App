# VerseFloo live protocol

Two WebSockets on the API. Every frame is JSON text, except microphone audio, which is binary.

## `GET /v1/live/ws`: live console and OBS

The web console and the OBS plugin share this socket. A request with an `Authorization` header is treated as OBS (see "OBS clients" below) and never falls back to cookies. Every other request is a console.

**Console authentication:** the customer session cookie (`vf_session`). The socket is refused with 401 when there is no session, with 403 when the `Origin` is not an allowed app origin, and with 409 when this device is not the account's active device.

**Limits:** message frames up to 256 KB, audio frames up to `LIVE_MAX_FRAME_BYTES` (64 KB). Ping/pong heartbeat every 20 s. Sessions end after `LIVE_IDLE_TIMEOUT_SECONDS` without audio (default 300) or after `LIVE_MAX_SESSION_HOURS` (default 6). When the socket is backed up past 1 MB, non-critical updates (`suggestions`, `usage.tick`) are dropped.

**One live session per church:** a Redis lock `vf:live:lock:<user>` (45 s TTL, refreshed every 15 s). A second console gets `error{code:"session_active"}`. If OBS started the session and no console is attached, a console that sends `session.start` joins that session instead. Messages on one socket are handled in order, so commands sent straight after `session.start` wait for it.

### Audio

The browser captures the microphone with `getUserMedia` (echo cancellation, noise suppression, auto gain). An AudioWorklet (`vf-pcm-capture`) produces **16 kHz mono signed 16-bit little-endian PCM** in 100 ms frames (1,600 samples, 3,200 bytes), each sent at once as a binary frame. While the socket reconnects, at most about 1 s of audio is kept. `{"type":"audio.chunk","data":"<base64>"}` is accepted as an alternative to binary frames. The server forwards audio to the speech provider and keeps nothing.

### Client → server

| type | fields | meaning |
|---|---|---|
| `session.start` | `mode` auto\|manual, `language`, `sampleRate?`, `bibleCode?`, `resumeToken?`, `listen` (default true) | Start or resume a session. `listen:false` starts a present-only session: manual control, no speech provider, no talk time used. A listening session needs talk time left. |
| `audio.chunk` | `data` (base64 PCM16) | Audio, if binary frames are not used. |
| `session.watch` | `resumeToken?` | Join the church's live session now, or when one starts later (for example in OBS). It never starts a session, and gives no error when nothing is live or another console is in control. Send it again with the `resumeToken` after a reconnect. |
| `session.listen` | `on`, `takeover` (default false) | Start or stop listening in the same session, so attached OBS clients stay connected. Only listening time uses talk time. |
| `session.stop` | – | End the session for every attached client; talk time is metered. |
| `control.next` / `control.previous` | – | Next/previous verse or stanza. |
| `control.clear` | – | Clear the audience screen (shows the waiting state). |
| `control.mode` | `mode` | Auto or manual. In manual mode the server never changes the screen by itself. |
| `show.scripture` | `reference`, `bibleCode?` | Show a passage; text comes from a verified translation. |
| `show.song` | `songId`, `stanza` | Show a stanza from the church's set or the approved library. |
| `suggestion.accept` / `suggestion.dismiss` | `id` | Act on a suggestion. |
| `version.change` | `bibleCode` | Switch version and re-show the current passage, in one state change. Refused, with no change, if the plan does not include the version. |
| `ping` | `t?` | Answered with `pong`. |

Any command may also carry a `commandId` (up to 64 characters). It then runs only once, even if it is sent again, and is answered with `command.ack`.

### Server → client

| type | fields |
|---|---|
| `session.started` | `sessionId`, `resumeToken`, `mode`, `provider`, `resumed`, `clientId` |
| `listening.state` | `state` listening\|reconnecting\|paused\|stopped, `provider`, `backup` |
| `usage.tick` | `sessionSeconds`, `usedSeconds`, `allowanceSeconds`, `remainingSeconds` (every 10 s) |
| `now.showing` | `item` (audience message), `trigger` AUTO\|MANUAL\|SUGGESTION_ACCEPTED |
| `suggestions` | `items[]` {`id`, `reference`, `confidence`, `layer`, `preview`} |
| `song.following` | `follow` {`songId`, `title`, `credit`, `confidence`, `stanzas[]`, `current`} or null |
| `warning` | `code` BACKUP_SPEECH\|USAGE_80\|USAGE_EXHAUSTED\|BIBLE_SOURCE_UNAVAILABLE\|REASONING_PAUSED\|LANGUAGE_UNSUPPORTED\|IDLE\|MAX_DURATION, `message` |
| `presentation.state` | `snapshot`, `state` (the shared state below). `snapshot:true` when attaching, then one message for each change. |
| `obs.presence` | `clients` (OBS clients attached to the session). While it is above 0, the console should stop listening with `session.listen`, because `session.stop` would blank the stream. |
| `command.ack` | `id`, `ok`, `sequence`, `version`, and `code` and `message` on failure. Only for commands sent with a `commandId`. |
| `audience.presence` | `screens` (number of open audience screens) |
| `force_logout` | `reason`. Sent when the account switches device; the socket then closes with code 4001. |
| `error` | `code` (`usage_exhausted`, `session_active`, `publisher_active`, `audio_format`, `language_unsupported`, `speech_unavailable`, `validation`, `no_session`, `passage`, `song`, `internal`), `message` |
| `pong` | `t?` |

### Reconnection

If the socket drops without `session.stop`, the server keeps the session for `LIVE_RESUME_GRACE_SECONDS` (default 45). If OBS is still attached after that, the session continues without the console. If the console was the audio source, listening stops and its talk time ends when it disconnected. The client reconnects with backoff (0.5 s doubling to 10 s) and sends `session.start` with the `resumeToken`, which reattaches the same session (`resumed:true`). Metering ends at the earlier of the disconnect and the last audio plus the idle timeout. A console that started its session must resume on the same API instance, so enable session affinity for `/v1/live/ws` behind a load balancer. OBS clients and consoles that joined later can use any instance, because their commands and audio are passed to the instance that owns the session. That forwarding has been tested with one instance only.

### Pipeline (in memory only)

audio → speech provider (Gemini Live primary; Deepgram fallback on error, connection failure, or sustained speech with no transcript for 2× `failoverLatencyMs`; every failover sends `warning BACKUP_SPEECH` and records a `FAILOVER` event) → final transcript segments → detection layers (rules → full-text quote match → overlap re-ranking → Claude for paraphrases, budgeted per hour) → decision engine (auto-show threshold 0.85 by default, editable in admin) → audience. Song following uses the church's set (titles, authors, credits as metadata, stanza text) and needs a higher score to jump to a different song.

**Never stored or logged:** audio, transcripts and partial text. Persisted metadata only: `ServiceSession` (start, end, duration, language, mode, provider, failovers) and `ServiceEvent` (what was shown, reference/version or song/stanza, trigger, confidence, time).

**Usage:** warnings at 80% and 100%. A running service is never stopped for running out of talk time; new listening sessions are refused until the next cycle or an upgrade.

## Shared presentation state

There is one state per live session. The instance that holds the church's lock is its only writer. The state is stored in Redis for 60 seconds at a time, is renewed every 15 seconds, and is published to every client on each change.

```json
{ "sessionId": "…", "version": 1764550000000, "sequence": 7,
  "item": { "type": "scripture | lyrics | waiting", "…": "same shape as the projector messages" },
  "bibleCode": "KJV", "mode": "auto", "appearance": { "fontSize": 64 },
  "listening": true, "provider": "GEMINI", "backup": false,
  "audioPublisher": { "clientId": "obs:…", "kind": "obs", "label": "Sound desk" } }
```

`version` rises with every new session of the church. `sequence` rises by exactly 1 for each state change. Clients must follow these rules (reference implementation: `acceptUpdate` in `src/domain/presentation.ts`):

| Incoming message | Client action |
|---|---|
| Lower `version`; or same `version` and an older `sequence` | Discard it |
| Same `version` and `sequence`, not a snapshot | Discard it (duplicate) |
| Same `version`, `sequence` exactly 1 higher | Apply it |
| Same `version`, larger jump; or a higher `version` that is not a snapshot | Do not apply it; ask for a snapshot |
| Snapshot that is not older than the local state | Replace the local state |

A disconnected client must show its disconnected or cleared state, never the last item.

## OBS clients

**Authentication:** `Authorization: Bearer <access token>`, with no `Origin` header. Any `Origin` is refused with 403, a bad token with 401, and a disabled plugin version with 409. Production clients must use `wss://`.

Every server message carries `sessionId` (null when not in a session), `version` and `sequence`. Only the state-change messages below raise `sequence`. The others carry the current values and can be dropped under load without causing a gap.

### OBS → server

| type | fields | meaning |
|---|---|---|
| `obs.connect` | – | Ask for `obs.connected`. |
| `obs.heartbeat` | `t?`, `latencyMs?` | Echoed. Send one every 15 s, with the last measured round trip. |
| `obs.session.join` | – | Join the church's current session. Answered with `obs.session.state`, where `state` is null if nothing is live. |
| `obs.session.resume` | `resumeToken?` | With a token: rejoin after a reconnect. Without one: ask for a snapshot. |
| `obs.session.leave`, `obs.disconnect` | – | Leave the session; close the socket. |
| `obs.session.start` | `id`, `listen`, `mode?` | Start a session with OBS as host. Refused with `session_active` if one is already live. |
| `obs.session.stop` | `id` | End the session for every client. |
| `obs.audio.start` | `id`, `takeover?` | Become the audio source, starting listening if needed. Refused with `publisher_active` if another client is the source, unless `takeover` is true. |
| `obs.audio.stop` | `id` | Stop listening; the session continues. |
| `presentation.show_scripture` | `id`, `reference`, `bibleCode?` | |
| `presentation.show_song` | `id`, `songId`, `stanza` | Approved songs only. |
| `presentation.next`, `presentation.previous`, `presentation.clear` | `id` | |
| `presentation.mode` | `id`, `mode` | |
| `presentation.version.change` | `id`, `bibleCode` | |
| `presentation.settings.update` | `id`, `appearance` | Replaces the saved appearance settings. |
| `suggestion.accept`, `suggestion.dismiss` | `id`, `suggestionId` | |
| binary frame | – | Mono 16 kHz signed 16-bit little-endian PCM, normally 100 ms (3,200 bytes). Only the current audio source's frames are used. |

Messages with an `id` are commands. Console and OBS commands run through one queue and the same checks. Each command is answered with `command.ack` {`id`, `ok`, `code?`, `message?`}. Sending the same `id` again returns the first result and does not run it twice, for the last 500 commands in the session. `obs.session.start` has no such memory: if its reply is lost, send `obs.session.join`.

### Server → OBS

| type | fields |
|---|---|
| `obs.connected` | `connectionId`, `clientId`, `church`, `subscription` {`state`, `canGoLive`}, `usage`, `defaultBibleCode`, `translations`, `live`, `support`, `audio` format, `heartbeatSeconds`, `dashboardUrl` |
| `obs.session.state` | `snapshot:true`, `state` (or null, with an optional `reason`). After joining it also has `resumeToken` (join and resume only), `clientId`, `suggestions`, `song`, `usage`, `screens` and `obsClients` |
| `presentation.scripture`, `presentation.song`, `presentation.cleared`, `presentation.settings`, `presentation.state` | **State changes.** Each carries the full new `state`. `presentation.state` covers the mode, translation, listening, provider and audio source. |
| `session.started` | A session started. It contains no content; join to receive it. |
| `session.stopped` | `state`, already cleared. This is also a state change. |
| `presentation.suggestion` | `scripture[]`, `song` |
| `usage.tick` | As for the console, every 10 s while listening |
| `provider.status` | `state`, `provider`, `backup`, `latencyMs` (an estimate: the time from the last loud audio frame to the final transcript) |
| `BACKUP_SPEECH`, `warning` | `code`, `message` |
| `audience.presence` | `screens` |
| `subscription.changed` | `subscription` |
| `auth.expired` | Refresh the token over HTTPS within 60 s and this socket stays open. Otherwise it closes with 4401. |
| `force_logout` | `reason`; the socket then closes with 4001 |
| `error` | `code`, `message`: `validation`, `rate_limited`, `not_joined`, `not_publisher`, `audio_format`, `subscription_inactive`, `internal` |

**Limits:** text messages up to 64 KB (larger ones close the socket with 1009; over 256 KB the connection is dropped). Text messages: 20 a second, with bursts of 40. Audio frames: 25 a second, with bursts of 60. Short-lived messages are dropped when 1 MB is waiting to be sent, and the connection is dropped at 4 MB.

**One socket per connection:** a newer socket closes the older one with 4009. Do not reconnect automatically after 4009 or 4001.

**Reconnecting:** use exponential backoff with random jitter (from 0.5 s up to 10 s). Then send `obs.connect` and `obs.session.resume` with the latest `resumeToken`. Each token works once and only for the same connection and session; every join and resume returns a new one. If the result is null, send `obs.session.join`. Resuming skips the subscription check, so a subscription that expires mid-service does not blank the stream. Joining and starting a session require an active subscription, and starting to listen also needs talk time.

**Every 20 seconds** the server rechecks the connection, account, token and subscription. Revoking a connection, suspending the account, an admin device reset or confirming account deletion normally signs OBS out at once. This check is the backup if that message is lost.

**Staying live:** a session with OBS attached continues when the console closes. If no audio arrives for the idle timeout, only listening stops, so a muted microphone does not blank the stream. The session ends when the last client has been gone for the grace period.

## `GET /v1/audience/ws?token=<audience token>`: projector

Read-only. The token is a 192-bit random value from `GET /v1/audience-link` (stored hashed and encrypted). `POST /v1/audience-link/reset` rotates it and closes open screens (code 4004). On connect the screen receives `{"type":"theme","theme":…}` and the current state (or `{"type":"waiting"}`), then every change:

```json
{ "type": "scripture", "text": "…", "reference": "John 3:16", "version": "KJV", "versionName": "King James Version", "copyright": "…" }
{ "type": "lyrics", "song": "…", "stanzaLabel": "Verse 1", "lines": ["…"], "credits": "only when the song's licence requires attribution" }
{ "type": "waiting" }
```

The only message a screen may send is `{"type":"sync-request"}`. No account identity or contributor information is ever sent to a screen.

## Tests

`versefloo-api/tests/ws/live.test.ts` runs the replay harness: a scripted mock speech provider (`tests/fixtures/service-replay.json`) drives real sockets through the full pipeline. It covers authentication and origin checks, auto display to the audience, manual-mode suggestions, Gemini→Deepgram style failover, resume, the single-session lock, forced logout on device switch, and usage exhaustion mid-session.

`versefloo-api/tests/ws/obs-live.test.ts` covers the seven console and OBS sync scenarios. It also covers ordering and snapshots, repeated commands, the single audio source and takeover, talk time, resume, subscription rules, revocation, failover and limits. Speech is mocked, and everything runs in one API instance. `tests/unit/obs-domain.test.ts` covers the ordering rules on their own.
