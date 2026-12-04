# Integrations

Every external provider has a TypeScript interface, a real adapter, a deterministic mock, env-based configuration, a health check and timeouts/retries (`versefloo-api/src/integrations`). Mocks exist for development and tests only: with `NODE_ENV=production` the API refuses to start if any provider is in mock mode or has a placeholder credential (`src/config/env.ts → productionProblems`).

**Status legend:** Verified (ran against the real service) · Mock-tested (ran against the mock or stubbed HTTP) · Blocked by missing credentials.

| Provider | Purpose | Adapter | Status |
|---|---|---|---|
| Paystack | Checkout, verification, renewals (charge authorisation), refunds, webhooks | `integrations/payments` | Mock-tested; live calls blocked by missing credentials |
| Google Pay | Through Paystack Checkout only | (Paystack) | Blocked by missing credentials and dashboard set-up |
| Resend | Every transactional email | `integrations/email` (official `resend` SDK) | Mock-tested; blocked by missing credentials |
| Cloudflare R2 | Receipts, export ZIPs, OG images, admin assets, Bible import files | `integrations/storage` (AWS SDK v3 S3 client + presigner) | Local adapter tested; R2 blocked by missing credentials |
| Gemini Live API | Primary speech-to-text | `integrations/speech` (GeminiLive) | Blocked by missing credentials (protocol checked against current docs) |
| Deepgram | Fallback speech-to-text | `integrations/speech` (DeepgramLive) | Blocked by missing credentials (protocol checked against current docs) |
| Anthropic Claude | Paraphrase and ambiguous-reference reasoning | `integrations/reasoning` (official `@anthropic-ai/sdk`) | Blocked by missing credentials |
| API.Bible | Licensed translations | `integrations/bible` | Mock-tested with stubbed HTTP (request shape, `api-key` header, caching); live blocked by missing credentials |
| Sentry | Error reporting (API, worker, three apps) | `integrations/errors`, `apps/*/lib/error-reporting.tsx` | Not verified (needs a DSN) |

Model IDs are configuration only: `GEMINI_TRANSCRIBE_MODEL`, `DEEPGRAM_MODEL_ID`, `ANTHROPIC_MODEL_ID`, or admin "AI providers". Keys can be replaced in admin; they are stored AES-256-GCM encrypted and are never returned to any client (only the last 4 characters are shown).

## Paystack

- **Flow:** the church picks a plan and interval → `POST /v1/billing/checkout` → the API loads the active plan and the published price for that interval from the database, refuses if none exists (`409 price_unavailable`), stores a `Payment` with a price snapshot, and calls `POST /transaction/initialize` with the server-computed amount. The browser opens the returned `authorization_url`. Activation happens only after the API verifies the payment itself (`GET /transaction/verify/:reference`), from the webhook, the payment-result poll or reconciliation. The amount and currency must equal the snapshot; otherwise the payment is marked failed and a system error is recorded.
- **Webhook:** `POST /v1/billing/webhooks/paystack`. `x-paystack-signature` is the HMAC-SHA512 of the **raw body** with the secret key (or `PAYSTACK_WEBHOOK_SECRET` if set). Idempotent by event key (`WebhookEvent`). The payload is never trusted: the API re-verifies with Paystack. Set this URL in Paystack → Settings → API Keys & Webhooks.
- **Renewals:** the hourly `renewals` job charges the saved authorisation at the subscription's agreed price. A failure moves the subscription to GRACE (`graceDays`). **Card update:** a 1.00 verification charge that is refunded once the new card is saved. **Reconciliation:** every 15 minutes, pending payments older than 10 minutes are re-verified; after 3 days they are marked abandoned.
- **Plan codes** (`PAYSTACK_PLAN_CODE_*`) are accepted for reference but are not used to set amounts. Prices never come from env or from Paystack.

### Google Pay activation and eligibility

1. Paystack business accounts in Nigeria, Kenya, Ghana and South Africa can enable Google Pay: Dashboard → Settings → Preferences → Payment channels → enable **Google Pay** and keep **Cards** enabled (Google Pay runs on the card channel).
2. With Paystack Checkout (how VerseFloo hands off), no extra domain registration or Google Pay merchant set-up is needed.
3. Google Pay appears **only** to customers whose device, browser, card and Google Pay set-up support it. Paystack currently processes Visa and Mastercard through Google Pay.
4. VerseFloo shows no Google Pay button of its own. The app says "Continue to secure payment", and Paystack decides what to offer.

Sources: paystack.com/docs/payments/google-pay, support.paystack.com (articles 10458690 and 10458754).

## Resend

Official SDK, `emails.send` with `from = EMAIL_FROM` (`VerseFloo <no-reply@versefloo.com>`) and `replyTo = SUPPORT_REPLY_TO` (`support@versefloo.com`). Templates (`integrations/email/templates.ts`) are responsive HTML plus plain text with a fallback link. Covered: OTPs (signup, login, device switch, deletion), welcome, trial ending and ended, payment confirmed and failed, receipt, renewal reminder, status change, emergency switch, device switched, admin invite, support reply, export ready, deletion confirmed, legal update. Domain verification is **not assumed**: a Resend error makes the request fail visibly (OTP returns 503) and is recorded as a system error. Before launch, verify `versefloo.com` in Resend (SPF, DKIM, DMARC).

## Cloudflare R2

`STORAGE_PROVIDER=r2` with `R2_ENDPOINT=https://<account>.r2.cloudflarestorage.com`, `R2_BUCKET`, an access key pair, and `R2_PUBLIC_ASSET_URL` only for the public OG image. Objects are private. Downloads use signed URLs (at most 1 hour; receipts 5 minutes; export links 15 minutes, re-issued from the app). Namespaces: `receipts/`, `exports/`, `og/`, `admin-assets/`, `bible-imports/`. Content-type and size limits are enforced per namespace (`checkUpload`). Object names are generated (owner id + time + random), never user-supplied. Exports are deleted after 7 days (`export-cleanup` job). Uploads and downloads are audited. Audio and transcripts are never stored.

## Speech: Gemini Live (primary), Deepgram (fallback)

- **Gemini:** WebSocket `…/BidiGenerateContent?key=…`. The setup message carries `model`, `generationConfig.responseModalities=["TEXT"]`, a silent system instruction and `inputAudioTranscription: {}`. Audio goes as `realtimeInput.audio` {base64 PCM16, `mimeType: "audio/pcm;rate=16000"`}; transcripts arrive in `serverContent.inputTranscription.text`, flushed on sentence end or `turnComplete`. Choose a Live model that supports input transcription (the docs list e.g. `gemini-3.1-flash-live-preview`). Keys stay server-side. Before production, confirm whether your chosen model requires `AUDIO` response modality.
- **Deepgram:** `wss://api.deepgram.com/v1/listen?model=…&encoding=linear16&sample_rate=16000&channels=1&interim_results=true&smart_format=true&punctuate=true&language=…`, header `Authorization: Token <key>`. Uses `Results` messages (`is_final`), `KeepAlive` every 8 s and `CloseStream` on stop. Recommended model: `nova-3`.
- **Failover:** see LIVE_PROTOCOL.md. It is never silent: the console shows "Using backup speech recognition".

## Anthropic Claude

Official SDK, `messages.create` with `output_config: { effort: "low", format: { type: "json_schema", schema } }`, 8 s timeout and 1 retry. The output is validated with Zod; malformed output is rejected. Inputs: up to 1,500 characters of the current spoken segment, the recent references and the set's song titles. Outputs are **references only**, capped below the auto-show threshold; displayed text always comes from a verified translation. The call budget is per session per hour (admin threshold `reasoningBudgetPerHour`). The server-side refusal fallback (`ANTHROPIC_SERVER_FALLBACK=true`) is optional. Suggested model: `claude-sonnet-5-5` (`ANTHROPIC_MODEL_ID`).

## API.Bible

Base URL `API_BIBLE_BASE_URL` (default `https://rest.api.bible/v1`), header `api-key`. Passages use `/bibles/{id}/passages/{JHN.3.16-JHN.3.18}`, chapters use `/bibles/{id}/chapters/{JHN.3}`, with `content-type=text` and no notes, titles or verse numbers. The text is stored exactly as returned in `BiblePassageCache`, with the copyright string and FUMS token. The cache refreshes every `refreshDays` (default 14, at most 30); stale content older than 30 days is deleted, not served. **FUMS:** each displayed passage's `fumsToken` is reported server-side to `https://fums.api.bible/f3?t=…&dId=…&sId=…&uId=…` with hashed IDs (no personal data). VerseFloo never trains or fine-tunes on this content. API access does not equal redistribution rights: before production, confirm your API.Bible agreement covers a paid subscription product, record the licence in admin "Bible source", and enter the attribution word for word.

## Third-party data flows (privacy)

| Data | Sent to | Stored by VerseFloo |
|---|---|---|
| Microphone audio during a service | Gemini or Deepgram (stream) | Never |
| Spoken text segments | Claude (only ambiguous segments, at most 1,500 characters) | Never |
| Church email and name | Resend (emails), Paystack (checkout) | Yes (account) |
| Payment details | Paystack only (VerseFloo stores card brand and last 4 digits, plus an encrypted authorisation code) | Last 4 only |
| Errors | Sentry (scrubbed; no bodies, cookies, OTPs, tokens, audio, transcripts, lyrics) | – |

## OBS Studio plugin

The OBS plugin (`versefloo-obs-plugin/`) is a second client of the same API, not a separate provider: it uses the existing accounts, subscription, Bible and song catalogue and speech pipeline. Details: `OBS_ARCHITECTURE.md`, `OBS_INSTALLATION.md`.

| Piece | Purpose | Status |
|---|---|---|
| Device sign-in (`/v1/obs/device-authorization`, `/device-token`) and the approval page in the customer app | Connect an OBS computer to an account without a password in OBS | Verified on Windows against the real API (local HTTP); approval sent straight to the API in the in-OBS tests |
| Live gateway for OBS (`/v1/live/ws` with a Bearer token) | Shared presentation state, commands both ways, audio from OBS | Verified on Windows inside OBS 32.2.2 and 33.0.3 against the real API; speech mocked |
| Audio from OBS | OBS's audio capture callback, converted to 16 kHz mono PCM16 in 100 ms frames, sent only while that OBS is the session's audio source | Verified inside OBS (frames reach the speech pipeline at 10 a second); real speech providers blocked by missing credentials |
| Releases (`/v1/obs/releases/latest`, `/compatibility`) | Update check in the dock; downloads on versefloo.com/obs | Unit-tested against a mock server; no release published yet |
| Code signing (Windows Authenticode, Apple Developer ID and notarization) | Signed installers | Blocked by missing certificates |

**Data flows added by OBS:** audio from the chosen OBS source goes to VerseFloo's API only while listening is on and that OBS is the audio source, and from there to Gemini or Deepgram as above. It is never stored. The plugin keeps its sign-in in the system's secure storage and nothing else about the account; see `OBS_INSTALLATION.md` → "What is stored on this computer".
