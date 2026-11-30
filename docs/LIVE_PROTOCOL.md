# VerseFloo live protocol

Two WebSockets on the API. Every frame is JSON text, except microphone audio, which is binary.

## `GET /v1/live/ws`: live console

**Authentication:** the customer session cookie (`vf_session`). The socket is refused with 401 when there is no session, with 403 when the `Origin` is not an allowed app origin, and with 409 when this device is not the account's active device.

**Limits:** message frames up to 256 KB, audio frames up to `LIVE_MAX_FRAME_BYTES` (64 KB). Ping/pong heartbeat every 20 s. Sessions end after `LIVE_IDLE_TIMEOUT_SECONDS` without audio (default 300) or after `LIVE_MAX_SESSION_HOURS` (default 6). When the socket is backed up past 1 MB, non-critical updates (`suggestions`, `usage.tick`) are dropped.

**One live session per church:** a Redis lock `vf:live:lock:<user>` (45 s TTL, refreshed every 15 s). A second console gets `error{code:"session_active"}`.

### Audio

The browser captures the microphone with `getUserMedia` (echo cancellation, noise suppression, auto gain). An AudioWorklet (`vf-pcm-capture`) produces **16 kHz mono signed 16-bit little-endian PCM** in 100 ms frames (1,600 samples, 3,200 bytes), each sent at once as a binary frame. While the socket reconnects, at most about 1 s of audio is kept. `{"type":"audio.chunk","data":"<base64>"}` is accepted as an alternative to binary frames. The server forwards audio to the speech provider and keeps nothing.

### Client → server

| type | fields | meaning |
|---|---|---|
| `session.start` | `mode` auto\|manual, `language`, `sampleRate?`, `bibleCode?`, `resumeToken?`, `listen` (default true) | Start or resume a session. `listen:false` starts a present-only session: manual control, no speech provider, no talk time used. A listening session needs talk time left. |
| `audio.chunk` | `data` (base64 PCM16) | Audio, if binary frames are not used. |
| `session.stop` | – | End the session; talk time is metered. |
| `control.next` / `control.previous` | – | Next/previous verse or stanza. |
| `control.clear` | – | Clear the audience screen (shows the waiting state). |
| `control.mode` | `mode` | Auto or manual. In manual mode the server never changes the screen by itself. |
| `show.scripture` | `reference`, `bibleCode?` | Show a passage; text comes from a verified translation. |
| `show.song` | `songId`, `stanza` | Show a stanza from the church's set or the approved library. |
| `suggestion.accept` / `suggestion.dismiss` | `id` | Act on a suggestion. |
| `version.change` | `bibleCode` | Switch version; re-shows the current passage. |
| `ping` | `t?` | Answered with `pong`. |

### Server → client

| type | fields |
|---|---|
| `session.started` | `sessionId`, `resumeToken`, `mode`, `provider`, `resumed` |
| `listening.state` | `state` listening\|reconnecting\|paused\|stopped, `provider`, `backup` |
| `usage.tick` | `sessionSeconds`, `usedSeconds`, `allowanceSeconds`, `remainingSeconds` (every 10 s) |
| `now.showing` | `item` (audience message), `trigger` AUTO\|MANUAL\|SUGGESTION_ACCEPTED |
| `suggestions` | `items[]` {`id`, `reference`, `confidence`, `layer`, `preview`} |
| `song.following` | `follow` {`songId`, `title`, `credit`, `confidence`, `stanzas[]`, `current`} or null |
| `warning` | `code` BACKUP_SPEECH\|USAGE_80\|USAGE_EXHAUSTED\|BIBLE_SOURCE_UNAVAILABLE\|REASONING_PAUSED\|LANGUAGE_UNSUPPORTED\|IDLE\|MAX_DURATION, `message` |
| `audience.presence` | `screens` (number of open audience screens) |
| `force_logout` | `reason`. Sent when the account switches device; the socket then closes with code 4001. |
| `error` | `code` (`usage_exhausted`, `session_active`, `language_unsupported`, `speech_unavailable`, `validation`, `no_session`, `passage`, `song`, `internal`), `message` |
| `pong` | `t?` |

### Reconnection

If the socket drops without `session.stop`, the server keeps the session for `LIVE_RESUME_GRACE_SECONDS` (default 45). The client reconnects with backoff (0.5 s doubling to 10 s) and sends `session.start` with the `resumeToken`, which reattaches the same session (`resumed:true`). Metering ends at the earlier of the disconnect and the last audio plus the idle timeout. Resume requires sticky routing to the same API instance; behind a load balancer, enable session affinity for `/v1/live/ws`.

### Pipeline (in memory only)

audio → speech provider (Gemini Live primary; Deepgram fallback on error, connection failure, or sustained speech with no transcript for 2× `failoverLatencyMs`; every failover sends `warning BACKUP_SPEECH` and records a `FAILOVER` event) → final transcript segments → detection layers (rules → full-text quote match → overlap re-ranking → Claude for paraphrases, budgeted per hour) → decision engine (auto-show threshold 0.85 by default, editable in admin) → audience. Song following uses the church's set (titles, authors, credits as metadata, stanza text) and needs a higher score to jump to a different song.

**Never stored or logged:** audio, transcripts and partial text. Persisted metadata only: `ServiceSession` (start, end, duration, language, mode, provider, failovers) and `ServiceEvent` (what was shown, reference/version or song/stanza, trigger, confidence, time).

**Usage:** warnings at 80% and 100%. A running service is never stopped for running out of talk time; new listening sessions are refused until the next cycle or an upgrade.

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
