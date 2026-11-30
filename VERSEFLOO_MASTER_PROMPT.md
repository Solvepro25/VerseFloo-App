# VerseFloo — Claude Code master prompt

> Transcribed from `VerseFloo - Claude Code Master Prompt.pdf` (17 pages) supplied by the owner on 2026-11-26. This is the governing build specification. Where it conflicts with an earlier document, this one wins. How each requirement was handled is recorded in `docs/DECISIONS.md` and `docs/VERIFICATION.md`.

Build the complete, production-ready VerseFloo platform (AI church presentation app: listens to services, auto-displays Bible verses and song lyrics on a projector screen). Full implementation, not a prototype or architecture proposal.

**Important existing-work context:** The three frontend applications have already been converted from their original HTML designs into Next.js applications and are organised in one monorepo. All WordAlive-to-VerseFloo branding changes have also already been made. Do not repeat either task. Inspect, preserve, complete and integrate the existing applications.

Work through the phases in section 17 without waiting for approval unless blocked by missing information or an irreversible action.

## 1. Execution rules (read first)

1. Inspect the whole workspace before writing code: the existing three Next.js frontend applications, their pages, routes, components, CSS, JavaScript/TypeScript, images, SVGs, fonts, PWA configuration, services, stores, forms, and the original backend specification (a source document: keep its functional, database, security, API and testing requirements; never silently drop any).
2. The HTML-to-Next.js conversion has already been completed. Do not repeat HTML conversion, recreate the frontend applications, replace their existing architecture, or scaffold new frontend projects. Work directly with the existing Next.js applications.
3. The WordAlive-to-VerseFloo branding replacement has already been completed. Do not repeat a global rebranding exercise. Inspect and verify branding consistency, correcting only any remaining WordAlive references, generic placeholders or inconsistencies that are actually found.
4. Work in the order of the phases. After each phase: run install, typecheck, lint and build for the touched project, fix every error, then post a 5-line progress report with blockers.
5. Never claim something works, passes or is verified unless you actually ran it. In every report label items: Verified / Mock-tested / Not verified / Blocked by missing credentials.
6. Never fabricate payments, email delivery, speech recognition, or Bible text. Never expose API keys to frontends. Never commit real credentials.
7. Prefer small, typed, modular code. TypeScript strict everywhere. Validate every input and environment variable with Zod. Money = integer minor units. Timestamps = UTC.
8. Every external provider gets: a TypeScript interface, a real adapter, a deterministic mock adapter, env-based config, health check, timeouts/retries, and integration tests. Verify provider APIs, model IDs, protocols and audio formats against current official docs before finalising adapters; model IDs are config, never hardcoded.
9. Enforce permissions server-side. Every admin mutation writes an AuditLog entry.
10. Do not use mock data in production mode. Production boot must fail if required providers are in mock mode or have placeholder credentials. Default frontend API mode is live; mock is for dev/test only.

## 2. Constants and existing branding

- Company/product: VerseFloo; domain versefloo.com; support support@versefloo.com (also reply-to); transactional sender no-reply@versefloo.com. Do not invent other addresses.
- Centralise these in one branding config module per project.
- The existing applications have already been rebranded from WordAlive to VerseFloo. Do not perform another blanket replacement or unnecessarily modify existing branding files.
- Inspect and verify the existing branding across names, titles, metadata, OG/SEO, logos and alt text where editable, footer/copyright, emails, domains, JS/CSS constants, PWA names, email templates, documentation, environment examples and database names/users.
- Correct only remaining occurrences of WordAlive or generic placeholders such as COMPANY NAME, YOUR BRAND, SUPPORT@EXAMPLE.COM, etc. Use the VerseFloo values specified above.
- Grep the final workspace to verify that no unintended WordAlive references or generic branding placeholders remain in active code. Historical reference documents may retain them where appropriate.
- The backend project must be named `versefloo-api/`. If the original backend specification requires the name `wordalive-api`, document the naming decision in `docs/DECISIONS.md` and retain VerseFloo branding everywhere.

## 3. Deliverables: four independent projects

The workspace already contains three separate Next.js frontend applications in one monorepo. Preserve their existing structure and work within them.

1. `landing-page/` — Existing Next.js application containing the public landing website. Inspect, preserve and complete its existing implementation.
2. `main-app/` — Existing Next.js application containing the main VerseFloo user application. Inspect, preserve and complete its existing implementation.
3. `admin-dashboard/` — Existing Next.js application containing the VerseFloo administration dashboard. Inspect, preserve and complete its existing implementation.
4. `versefloo-api/` — New backend project: Node LTS, TypeScript, Fastify, PostgreSQL, Prisma, Redis, BullMQ, WebSockets, Zod, OpenAPI 3.1 at `/docs`, Pino, Argon2id, Vitest, Docker, GitHub Actions.

Frontend project rules:

- The three existing frontends are already converted to Next.js. Do not convert HTML again.
- Do not recreate, replace, or scaffold new frontend applications.
- Do not move existing pages between projects unless an actual architectural issue makes it necessary.
- Do not discard existing components, layouts, assets, routes, styling, or interactions.
- Inspect the actual directory structure and adapt to it rather than assuming a different structure.
- Each frontend must install, build and deploy independently.
- The three frontend applications and backend communicate through the API contract. Do not introduce direct database access from the frontends.
- A shared package may be used for types or utilities only if it does not create unwanted coupling between independent builds.

Backend project: Create `versefloo-api/` as a new independent project. It must not overwrite or replace any of the existing frontend applications.

Packaging: Package as FOUR separate ZIPs: `landing-page.zip`, `main-app.zip`, `admin-dashboard.zip`, `versefloo-api.zip`. Each ZIP must contain its complete source code, README and `.env.example`, plus any project-specific configuration required to install and build independently. Also keep `docs/` and `VERSEFLOO_MASTER_PROMPT.md` at the workspace root. Never create one combined ZIP instead of the four individual project ZIPs. Never omit source code. No screenshots instead of code.

Frontend libraries: Preserve the libraries already used by the existing applications where practical. React, Framer Motion, Lucide React, React Hook Form, Zod, Zustand/Context, Playwright. Use typed API clients generated from the OpenAPI spec.

## 4. Phase 0 — inspection (do before any implementation)

Inspect the existing monorepo and all three Next.js frontend applications before making changes. Identify the actual frontend directory structure, routes, pages, layouts, components, styles, assets, fonts, forms, validation, stores, services, mock data, API calls, interactions, responsive behaviour and PWA configuration.

For every existing frontend page determine: owning application; current route and purpose; links and navigation; reusable components; interactions and form validation; assets, images, icons and fonts; existing JavaScript/TypeScript behaviour; responsive intent; existing frontend services and mock data; required backend endpoint; assumptions or missing functionality.

Create:

- `docs/FRONTEND_PAGE_INVENTORY.md` — every existing frontend page, its owning application, current Next.js route and purpose.
- `docs/FRONTEND_AUDIT.md` — page, route, app section, components, interactions, frontend services, backend endpoint, assumptions and missing information.
- `docs/INTEGRATION_MATRIX.md` — frontend screen-to-backend endpoint mapping, to be completed as integration progresses.

Do not create an HTML conversion inventory or repeat HTML-to-Next.js conversion. Inspect the original HTML or design source files only where they are available and genuinely needed to verify the existing Next.js implementation or recover missing design details. The existing Next.js applications are the implementation starting point.

Inspect the original backend specification and ensure that every functional, database, security, API, integration and testing requirement is retained.

Reconstruct and document these user journeys, adapting route names to the actual existing Next.js routes:

- Landing > Get Started > account setup > email OTP > trial started > dashboard > live console > audience screen > songs > Bible versions > usage/billing > settings.
- Landing > Sign in > email OTP > existing-device check > app.
- Admin: login > password > authenticator code > dashboard > modules.

Do not begin backend implementation until the inspection and audit documents exist.

## 5. Frontend requirements

The existing Next.js applications are the source of truth for the frontend implementation. Preserve their current visual design and functionality. Do not recreate the frontend from HTML, generate replacement templates, or unnecessarily redesign existing pages. Preserve the original visual design (colours, fonts, spacing, cards, tables, sidebars, illustrations, dimensions and interactions). Reuse existing assets. Do not replace the existing design with generic templates. All buttons, forms, links and interactions must work; no dead UI.

**Existing `landing-page/` application.** Inspect and complete its existing pages and routes, including: home, features, pricing, about/other public pages, contact, FAQ and legal; register, verify-email/OTP, login, device switching, trial started/ended and terms-update gate.

**Existing `main-app/` application.** Inspect and complete its existing pages and routes, including: app dashboard; live console; audience screen and link management; Bible library and versions; song library; song details; my songs; service history; usage/plan; billing/receipts; settings; devices; data export/deletion; support.

**Existing `admin-dashboard/` application.** Inspect and complete its existing modules and routes, including: auth, authenticator setup and recovery; overview; users and user details; payments; plans and pricing; Bible coverage; Bible translations; Bible API config; song catalogue; takedowns; support inbox; landing SEO; legal pages; AI providers; languages; system health; audit logs; admin team. Preserve and complete every existing admin page. Do not recreate pages that already exist.

**Responsive requirements.** Desktop, laptop, tablet, Android, iPhone and small mobile (test 1280/820/390px). Responsive sidebar, mobile drawer, responsive tables/forms/modals, touch targets and no unintended horizontal overflow.

**Motion.** Subtle page transitions, dropdowns, modals, sidebar, button feedback, skeletons, toasts, accordions and card hover. Respect reduced-motion.

**PWA (all three frontend applications).** Inspect the existing PWA implementation in each application and complete it where necessary: valid manifest; icons; standalone display; service worker; offline fallback; static asset caching; Android install; iOS Add to Home Screen. NEVER cache authenticated API responses, private data, WebSocket traffic or payment pages.

**Integration layer (all three apps).** Implement or complete: central HTTP client; service layer (keep existing service function names where practical); auth state; session refresh; CSRF; error mapping; loading/empty/error states; WebSocket client. Replace every runtime mock/demo data source with real calls. Preserve the existing frontend service structure where practical.

Env: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, `NEXT_PUBLIC_API_MODE=live`, `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY`, `NEXT_PUBLIC_SENTRY_DSN`.

## 6. Mandatory feature: configurable pricing (no hardcoded prices)

- No subscription price may be hardcoded anywhere (frontend, backend, seed, env, checkout, Paystack adapter). In particular never hardcode or seed $29.99 for Starter.
- Seed creates Starter, Growth, Ministry plan structures with NO prices. Prices (monthly + annual per plan), currency, annual discount (default = two free months, configurable), effective date and publication status are stored in PostgreSQL and edited in the admin dashboard.
- Only SUPER admins can change pricing/plans. Changes are validated, audited, written to PricingHistory, applied to new checkouts per effective date, and never rewrite an existing subscription's agreed price or completed payments (store price snapshots on Subscription and Payment).
- Public pricing page reads published prices from `GET /v1/public/plans`. Unpublished/missing price => show an unavailable state; backend rejects checkout for that plan/interval.
- Admin pricing UI covers: Starter/Growth/Ministry monthly and annual prices, talk-hour allowances, Bible-version limits, annual discount, plan status, effective dates, history.
- Trial: 7 days, 1 talk hour, KJV only, no card.

## 7. Mandatory feature: song Credits

- Add nullable credits (reasonable max length, sanitised, exact text preserved, never rendered as HTML) to the Song/UserSong model. Do not merge it with author.
- The Add New Song Lyrics form must show: title, author, language, stanzas/lyrics, Credits (label *Credits*; placeholder *Enter the name of the songwriter, copyright owner or person/organisation to credit.*; helper *Enter the name of the songwriter, copyright owner, original lyrics owner or organisation that should receive credit for these lyrics.*), rights-attestation checkbox (mandatory, separate), optional permission-source explanation, plus any other fields in the existing frontend.
- Accept credits in `POST /v1/songs` and `PUT /v1/songs/:id`; return it in song details; preserve it on edit/resubmit; include it in audit records, moderation records, and data export.
- Display it on: song details, My Songs, admin moderation (with title, contributor, author, credits, language, rights declaration, status, submission date, reports/takedowns), and the audience screen when licence/rights conditions require.
- Credits is attribution, NOT legal permission. A song cannot be approved without the rights declaration, whatever credits say. New submissions go to a pending queue.

## 8. Backend modules and API

Versioned under `/v1`, admin under `/v1/admin`. Error shape: `{error:{code,message,details}}`.

Modules: public, auth, onboarding, account, devices, billing, usage, bibles, songs, live, audience, history, dataRights, support, admin; plus integrations, pipeline, jobs, lib.

- Public: GET plans, bible-versions, landing-seo, legal/:type, health; POST contact.
- Auth: POST signup/start, signup/verify, otp/resend, login/start, login/verify, refresh, logout; GET me; POST terms/accept.
- Devices: GET current; POST switch/start, switch/confirm; GET switch/availability; POST emergency-switch, emergency-switch/cancel; GET emergency-switch, emergency-switch/confirm/:token.
- Usage: GET /usage, /usage/history.
- Bibles: GET /bibles; PUT /bibles/default; GET /bibles/:code/passage.
- Songs: GET /songs, /songs/:id, /songs/mine; POST /songs, /songs/:id/add, /songs/:id/report; PUT /songs/:id; DELETE /songs/:id/remove.
- Audience: GET /audience-link, /audience/ws; POST /audience-link/reset.
- Account/data: GET/PUT /account; GET/PUT /settings/presentation; POST /data/export, /data/delete/start, /data/delete/confirm; GET /data/export/latest.
- Billing: GET overview, payments/:reference, receipts, receipts/:id/download; POST checkout, webhooks/paystack, change-plan, cancel, resume, update-payment, renew.
- Live: GET /live/ws.
- Admin: see section 14.

## 9. Data model (PostgreSQL + Prisma, migrations, indexes, constraints)

- Identity: User (church name, email, city, country, presentation language, default Bible version, optional music licence no., status, terms version, created/last active), EmailOtp, Device, Session, DeviceSwitchLog, EmergencySwitchRequest, AdminUser, AdminRecoveryCode, AdminInvite, AdminSession.
- Billing: Plan, PlanBibleVersion, PricingSettings, PricingHistory, Subscription, Payment (unique reference, provider ref, price snapshot), WebhookEvent, Receipt, UsageLedger, UsageAdjustment.
- Bible: BibleVersion (code, name, language, source, API translation ID, rights status, licence type/details, status, import version/timestamp, cache policy, attribution), BibleBook, BibleVerse, BiblePassageCache.
- Songs: Song, SongStanza, UserSong, SongReport, TakedownRequest (title, author, credits, language, rights, status, contributor, rejection reason, usage count).
- Live: ServiceSession, ServiceEvent, AudienceLink. There must be NO transcript column. Store only metadata: start/end, duration, language, scripture/song shown, trigger type, version, confidence, operational metrics.
- Platform: ProviderConfig, AiThresholds, LanguageSupport, SystemMetric, SystemError, SupportMessage, DataExport, DeletionRequest, AuditLog, LegalDocument, LegalVersion, UserTermsAcceptance, LandingSeo.
- AuditLog is append-only with a verifiable hash chain, enforced by DB trigger or restricted permissions.

## 10. Auth, devices, account states

- Church users: passwordless email OTP. Signup: account info + accept latest Terms/Privacy > 6-digit OTP (hashed, never stored raw; 10-min expiry; 5 attempts; 60s resend cooldown; per-email and per-IP rate limits) > Resend email > verify > create account, register device, session, start 7-day trial, welcome email.
- One active device per subscription: registration, fingerprinting, switch via OTP, default 6 self-service switches per rolling year, configurable cooldown, emergency switch (24h delay, confirmation email, cancel, auto-complete via BullMQ, notify owner), revocation, immediate forced logout of the old device over WebSocket.
- States (enforced server-side): TRIAL, ACTIVE, GRACE, EXPIRED, PAUSED, CANCELLED_PENDING_END.
- Admins: email + password (Argon2id) + 6-digit TOTP; TOTP enrolment (QR) required on first login; recovery codes, lockout, rate limiting, session management. Admin and user auth contexts are fully separate.

## 11. Billing (Paystack, Google Pay via Paystack Checkout)

- Server flow: fetch active plan + interval > fetch published DB price > validate > compute amount server-side > store price snapshot on Payment > initialise Paystack transaction > frontend opens returned checkout URL > backend independently verifies with Paystack before activating/updating a subscription. Never trust the frontend callback or a frontend-submitted amount.
- Use Paystack's official checkout; keep Card channel enabled; Google Pay appears only when Paystack and the device support it (no fake Google Pay UI). Document Google Pay activation/eligibility in docs/INTEGRATIONS.md.
- Capabilities: checkout, monthly/annual, upgrade/downgrade, renewal, verification, history, receipts (PDF to R2), cancel/resume, refund status, webhooks, reconciliation.
- Webhooks: verify signature against the raw body; idempotent processing.
- Usage metering: count seconds between live session start and stop/disconnect timeout; resets at billing-cycle boundary. A running session is never terminated when allowance is exhausted: send warning at 80% and when exhausted, let the current service continue, block NEW sessions until next cycle/upgrade.
- Env: PAYSTACK_MODE, PAYSTACK_SECRET_KEY, PAYSTACK_PUBLIC_KEY, PAYSTACK_WEBHOOK_SECRET, PAYSTACK_PLAN_CODE_{STARTER|GROWTH|MINISTRY}_{MONTHLY|ANNUAL}. No price env vars.

## 12. Bible translations

- API.Bible adapter (licensed translations): discovery, metadata, passage/chapter lookup, books, search, attribution, licensing records, usage tracking, cache refresh. Refresh cached content at least every 30 days (schedule ~14). Preserve exact text; show required copyright attribution; implement Fair Use Management System requirements; never train/fine-tune AI on this content. Do not assume API access = redistribution rights; before production verify the commercial agreement covers a paid subscription model. Env: API_BIBLE_MODE, API_BIBLE_KEY, API_BIBLE_BASE_URL.
- Local import from https://github.com/jadenzaleski/bible-translations (docs: https://jadenzaleski.github.io/bible-translations/): inspect the real repo (licence, formats, JSON/SQL structure, book order, chapter/verse counts, completeness). Do not assume the repo's software licence covers the Bible text or that BibleGateway availability permits redistribution. Per translation (KJV, ASV, WEB, YLT, DARBY, DRA) establish public-domain/licence status, commercial redistribution, attribution, local-storage permission. Import only rights-verified translations; mark unclear ones LICENCE_MISSING and block them from going live.
- Import pipeline (repeatable, idempotent, run by a controlled command + BullMQ job, never on startup): inspect > retrieve > validate format/metadata/books/chapters/verses > duplicate and versification checks > record attribution and rights > import > report > admin approval. Document in docs/BIBLE_TRANSLATION_SOURCES.md.
- Translation IDs live in the DB/config, not components. Plan-based access restrictions per translation; admin activation.
- Reference parser: John 3:16, 3:16-18, Genesis 1:1, Psalm 23, 1 Corinthians 13, Malachi 4, Song of Solomon, multiple refs per sentence, aliases, abbreviations, numbering and versification edge cases. Extensive unit tests.

## 13. Live pipeline and WebSocket protocol

Flow: mic > AudioWorklet PCM frames (getUserMedia, configurable sample rate, low-latency chunks, no unnecessary buffering) > authenticated WebSocket > backend STT > reference extraction > Bible matching > song matching > decision engine > audience screen.

- STT primary: Gemini live transcription (configurable model ID, env GEMINI_TRANSCRIBE_MODEL; verify current model/protocol/auth/audio format in official docs). Partial and final events, language detection, health, reconnection, timeouts. Keys stay server-side; use a backend-controlled adapter.
- STT fallback: Deepgram live WebSocket (DEEPGRAM_MODEL_ID). Auto-failover on failure/latency thresholds; emit BACKUP_SPEECH to the console; never fail over silently.
- Reasoning: Anthropic Claude Sonnet (ANTHROPIC_MODEL_ID) behind a ReasoningProvider interface: extract scripture refs, paraphrase candidates, song/stanza assistance, ambiguous speech, confidence + evidence. Returns candidate references only (Zod-validated structured JSON, reject malformed output, timeouts, retries, token/latency budgets). Claude never authors displayed scripture; text always comes from a verified translation.
- Scripture detection layers: rule-based refs > full-text quote match > semantic match against verified passages > Claude for ambiguous paraphrases.
- Song matching: titles, authors, credits (metadata), stanza text, language, active set; track stanza progression; avoid jumping on weak matches.
- Decision engine: default auto-show threshold 0.85, editable by admin. Auto/manual modes, suggestions, accept/dismiss, next/previous, clear, stanza progression, version switch. In manual mode never change the audience screen automatically.
- Privacy: audio and transcripts are processed in memory only; never stored, never logged, never sent to Sentry. Document all third-party data flows.
- Protocol (GET /v1/live/ws, document in docs/LIVE_PROTOCOL.md). Client: session.start, audio.chunk, session.stop, control.next/previous/clear/mode, show.scripture, show.song, suggestion.accept/dismiss, version.change, ping. Server: session.started, listening.state, usage.tick, now.showing, suggestions, song.following, warning, force_logout, error. Redis lock = one live session per user; Redis pub/sub to audience; heartbeats, idle timeout, reconnection, resume tokens, max frame size, max session duration, backpressure, disconnect handling, usage metering. Build a replay test harness with mock providers and fixtures.
- Audience screen: link generation, QR, copy, open in new window, reset/token rotation, high-entropy tokens, read-only audience WebSocket, waiting/reconnecting states, scripture and lyric display, Classic/Light/High Contrast themes, no account identity or contributor info exposed.

## 14. Songs, admin API and roles

- Songs: search, rights/language filters, details, add/remove from set, contribute, edit/resubmit, report, moderation (approve/reject/remove), takedowns, sanitisation, abuse detection; moderators see credits + rights declaration before approving; keep rights-attestation evidence and moderation decisions.
- Admin API: auth/TOTP/recovery; overview (subscriptions, revenue, trials, conversion, expiring, charts, recent payments); users (list/search/filter/sort/paginate/CSV, details, reset device, extend, grant hours, suspend/unsuspend, grant/end trial); payments (list, detail, verified totals, failures, refunds, webhook errors, CSV, reverify with Paystack, manual override requiring a reason); plans & pricing (section 6, history); Bible coverage matrix, translations (imports, progress, reports, licences, activation), Bible source (config, replace key, test, reference tests, usage); song catalogue (all/pending/reported/takedowns, approve/reject/remove, shows Credits); support inbox (list/filter/view/reply via Resend/handled/export); landing SEO (title, description, canonical, Search Console, analytics ID, indexing toggle, OG image; default versefloo.com); legal (privacy, terms, refund; draft/preview/publish/versions; publishing Terms triggers the Terms-update gate); AI providers (Gemini, Deepgram, Claude config, model IDs, key replacement, thresholds, health, connection tests); languages (enable only if evaluated and provider-supported); system health (API, DB, Redis, WebSockets, providers, webhook failures, latency charts, errors, resolve); audit log (search/filter/paginate/CSV/hash-chain verify); admin team (invite, resend, reset 2FA, change role, disable; never remove or demote the last SUPER).
- Roles. Inspect the existing admin frontend role matrix and preserve its exact restrictions. Defaults: SUPER and SUPPORT both can view customers/payments, reset devices, extend accounts, grant hours, moderate songs. SUPER only: pricing, plans, provider keys, Bible sources, payment-verification override, admin team, publishing legal docs, landing SEO, languages. SUPPORT can never change prices or payment amounts. Enforce in the backend.
- ProviderConfigService: provider selection, models, key replacement, connection tests, health, latency, failover thresholds. Secrets encrypted with AES-256-GCM, never returned to the frontend, env values as bootstrap defaults, cache invalidated on update.

## 15. Other integrations and jobs

- Resend (official SDK): OTPs (signup/login/device switch/account deletion), welcome, trial start/ending/ended, payment confirmation/failure, receipts, renewal reminders, status changes, emergency switch, admin invites, support replies, data export links, deletion confirmation. Responsive branded templates, clear subjects, fallback links. Don't assume the domain is verified. Env: EMAIL_PROVIDER, RESEND_API_KEY, EMAIL_FROM, SUPPORT_REPLY_TO.
- Cloudflare R2 via a provider-independent StorageProvider (AWS SDK v3 S3 client + presigner): receipts, export ZIPs, OG images, admin assets. Private by default, short-lived presigned URLs, content-type and size limits, ownership checks, secure object names, separate namespaces, auto-delete of expired exports (default 7 days), audit of uploads/downloads. Never store audio or transcripts. Env: STORAGE_PROVIDER, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_ENDPOINT, R2_PUBLIC_ASSET_URL.
- Sentry (backend, all three Next.js apps, workers; source maps, releases, environment tags, performance) behind a central error-reporting abstraction. Pino stays the primary logger. Redact OTPs, passwords, tokens, API keys, auth headers, payment secrets, transcripts, audio, private song/Bible content. Env: SENTRY_DSN, NEXT_PUBLIC_SENTRY_DSN, SENTRY_ENVIRONMENT, SENTRY_RELEASE.
- BullMQ jobs (retry, exponential backoff, idempotency, failure reporting, dead-letter, admin monitoring): trial expiry, renewal reminders, grace expiry, usage reset, Paystack reconciliation, emergency switch, data export, data deletion, Bible imports, language evaluation, receipt PDFs, health checks, Bible cache refresh, OTP and session cleanup.
- Data rights: export (BullMQ > JSON/ZIP in R2 > emailed link, includes songs and credits); deletion (OTP + explicit confirmation, cancel subscriptions, revoke sessions, anonymise community songs, keep legally required payment records, delete other data per retention policy, confirmation email).

## 16. Security, environment, tests, docs

- Security: Helmet, strict CORS, CSRF, secure HttpOnly SameSite cookies, request IDs, Zod validation, rate limiting, session rotation, secure refresh tokens, Argon2id, TOTP, AES-256-GCM, webhook signature verification, idempotency, output sanitisation (no stored XSS via credits or lyrics), redaction.
- Environment: complete .env.example per project (backend: NODE_ENV, PORT, DATABASE_URL, REDIS_URL, APP_ENCRYPTION_KEY, SESSION_SECRET, PUBLIC_APP_URL=https://versefloo.com, PUBLIC_ADMIN_URL, API_URL, CORS_ALLOWED_ORIGINS, all provider vars above, STT_PRIMARY_PROVIDER=GEMINI, STT_FALLBACK_PROVIDER=DEEPGRAM, LLM_PROVIDER=ANTHROPIC, SEED_DEMO=false). Zod-validated; one canonical naming convention; placeholders only.
- Tests (run them and record real results):
  - Unit: reference parser, subscription state machine, pricing (Starter/Growth/Ministry dynamic), usage metering, OTP, device switching, permissions, AI thresholds, audit hash chain, Bible import validation, credits validation/persistence.
  - Integration: auth, payment, webhooks, Bible API, Resend, R2, provider config, user/admin permissions, pricing config/history, song create/update/retrieve with credits, export, deletion.
  - WebSocket: live protocol, Gemini>Deepgram failover, reconnection, audience, forced logout, usage exhaustion mid-session.
  - Playwright E2E (user): landing > signup > OTP > trial > live console > scripture > audience > songs > contribute with Credits > upgrade > mock Paystack payment > webhook > billing > device switch > export > deletion.
  - Playwright E2E (admin): login > TOTP > overview > users > payments > plans > configure Starter price > Bible translations > AI providers > song moderation > review credits > support > audit log.
  - Must-pass assertions: (1) unpriced plan cannot be checked out; (2) SUPER can set Starter monthly/annual prices; (3) public pricing shows DB prices; (4) checkout uses DB price; (5) price change does not rewrite past payments; (6)–(10) credits can be entered, stored, shown in details, My Songs and admin moderation; (11) update preserves/updates credits; (12) a song cannot be approved with credits but without rights declaration. Also test routes, navigation, forms, mobile nav, PWA config at 1280/820/390px.
- Docs: README.md, docs/FRONTEND_PAGE_INVENTORY.md, FRONTEND_AUDIT.md, INTEGRATION_MATRIX.md, API.md, LIVE_PROTOCOL.md, INTEGRATIONS.md, BIBLE_TRANSLATION_SOURCES.md, DECISIONS.md, RUNBOOK.md, VERIFICATION.md. Cover install, DB/migrations/seed, Redis/workers, provider config, PWA install, testing, production build, deployment, backups, secrets, webhook verification, failover, translation imports, monitoring, branding/domain config, price configuration and history, credits field/API and rights workflow. Everything must say VerseFloo.

## 17. Phases

1. Inspection and inventory.
2. Frontend architecture review and backend setup.
3. Landing site.
4. Main app (including the Credits field).
5. Admin dashboard (including pricing management and Credits moderation).
6. PWA for all three frontends.
7. Backend foundation: database-driven pricing, Credits, schema, migrations, seed and infrastructure.
8. Auth, devices, RBAC.
9. Payments.
10. Bible and songs.
11. AI and live pipeline.
12. Resend, R2, Sentry.
13. Admin backend, jobs, health.
14. Frontend-API integration: replace mock services and demo data with real API calls.
15. Testing and bug-fixing.
16. Production prep: builds, environment validation, security, Docker, CI.
17. Packaging and ZIP verification: `landing-page.zip`, `main-app.zip`, `admin-dashboard.zip`, `versefloo-api.zip`.

## 18. Definition of done

- All existing frontend pages and routes in the three Next.js applications have been inspected, accounted for and completed. No unnecessary frontend recreation or HTML-to-Next.js conversion has occurred.
- The existing three frontend applications have been preserved and remain independently installable and buildable.
- The backend is independently installable and buildable.
- All navigation, buttons and forms work.
- All three frontends are installable PWAs.
- Migrations, Redis and BullMQ run.
- User OTP, admin TOTP and device switching work.
- Paystack with Google Pay via Checkout implemented.
- Starter, Growth and Ministry prices configurable in admin with audit and history and no hardcoded price.
- Gemini, Deepgram, Claude, API.Bible, GitHub import (with rights validation), Resend, R2 and Sentry implemented.
- Usage metering works.
- Credits field works end to end with rights attestation kept separate.
- No audio or transcript persistence.
- Existing VerseFloo branding is preserved and verified. No unintended WordAlive branding remains in active code.
- versefloo.com and support@versefloo.com used consistently.
- Docs complete.
- Four separate ZIPs created and verified, each containing complete source code, README and .env.example.
- Anything needing real credentials is documented as awaiting them; never present mock mode as live.

## 19. Final report

Report: existing frontend pages inspected and completed, grouped by application; main-app modules; admin modules; backend modules; endpoint count; database tables; integrations; Bible translations imported with rights status; pipeline status; test and build results (each labelled Verified / Mock-tested / Not verified / Blocked by credentials); security checks; remaining placeholders; deployment steps; exact locations of all four ZIPs.

Plus explicit confirmations for:

1. The existing three Next.js frontend applications were preserved and completed; no repeated HTML conversion or unnecessary frontend recreation occurred.
2. Existing VerseFloo branding was inspected and verified; only remaining inconsistencies were corrected.
3. Pricing is configurable, DB-driven, audited, and has no fixed Starter price.
4. Credits are present in the form, API, DB, song details, My Songs and admin moderation, and remain separate from rights attestation.
5. All four projects install and build independently.
6. Four separate ZIPs were created and verified, with complete source code.
