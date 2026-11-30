# VerseFloo runbook

## Projects and hosts

| Project | Folder | ZIP | Production host |
|---|---|---|---|
| Landing site | `apps/landing` | `landing-page.zip` | versefloo.com |
| Customer app | `apps/app` | `main-app.zip` | app.versefloo.com |
| Admin console | `apps/admin` | `admin-dashboard.zip` | admin.versefloo.com |
| API + worker | `versefloo-api` | `versefloo-api.zip` | api.versefloo.com (+ worker process) |

## Install and run locally

**Backend:** Node 22+, PostgreSQL 15+. Redis 7 is needed for the worker; `memory://` works for API-only development.

```bash
cd versefloo-api
npm ci
cp .env.example .env          # fill DATABASE_URL, REDIS_URL, APP_ENCRYPTION_KEY, SESSION_SECRET; providers stay "mock" in development
npx prisma migrate deploy     # or: npm run db:migrate:dev
npm run db:seed               # plans WITHOUT prices, settings, Bible rights records, languages, legal drafts
ADMIN_BOOTSTRAP_EMAIL=you@versefloo.com ADMIN_BOOTSTRAP_NAME="Your Name" npm run admin:bootstrap
npm run dev                   # API on :4000, OpenAPI UI at /docs
npm run dev:worker            # BullMQ worker (needs real Redis)
```

**Frontends:** Node 20.18+, pnpm 10.

```bash
pnpm install
cp apps/landing/.env.example apps/landing/.env.local   # and the same for apps/app and apps/admin
# point NEXT_PUBLIC_API_URL / NEXT_PUBLIC_WS_URL at http://localhost:4000 and ws://localhost:4000
pnpm dev
```

On Windows, start builds from a shell whose working directory uses an upper-case drive letter (`C:\…`). See `ASSUMPTIONS.md` T1.

`NEXT_PUBLIC_API_MODE=mock` (development only) runs the demo adapters. They never fake payments, email, speech or Bible text; such actions say "Not connected to backend".

## Database, migrations, backups

- Migrations live in `versefloo-api/prisma/migrations`. Apply them as a release step: `npx prisma migrate deploy`. Never run `migrate reset` against a shared database.
- The init migration installs the AuditLog immutability trigger (UPDATE, DELETE and TRUNCATE are rejected), CHECK constraints and full-text indexes.
- **Backups:** daily logical backups (`pg_dump -Fc`) plus point-in-time recovery from your managed Postgres. Keep at least 30 days. Test a restore quarterly into a scratch database and run `GET /v1/admin/audit/verify` against it.
- **Audit chain:** `GET /v1/admin/audit/verify` recomputes every hash. A failure means rows were altered outside the API; investigate before anything else.

## Redis and workers

Run at least one worker: `node dist/worker.js` (same image, different command). It registers repeatable maintenance jobs:

| Job | Schedule |
|---|---|
| trial-expiry, grace-expiry, paystack-reconciliation | 15 min |
| renewals, export-cleanup | hourly |
| renewal-reminders, usage-reset, bible-cache-refresh, otp-session-cleanup | daily |
| health-checks | 5 min |

It also processes the task queue: emergency switch, data export, data deletion, receipt PDF, Bible import, language evaluation and email fan-out. Jobs retry with exponential backoff (5 attempts). A job that exhausts its attempts goes to the `versefloo-dead-letter` queue and is recorded as a system error (admin → System health). Queue counts: `GET /v1/admin/jobs`. Use Redis with `maxmemory-policy noeviction` and AOF persistence.

## Provider configuration

Set env values (see `versefloo-api/.env.example`), then refine in admin → AI providers (provider, model ID, thresholds, key replacement, connection test) and admin → Bible source. Keys entered in admin are encrypted with `APP_ENCRYPTION_KEY`; **rotating that key makes stored provider keys and TOTP secrets unreadable**, so re-enter provider keys and reset admin 2FA after rotating it. Production refuses to start with mock providers or placeholder secrets.

## Prices and plans

1. Admin → Plans and pricing (Super Admin only).
2. Enter the monthly and annual price per plan in major units (`19.99`), choose the currency, and optionally an "Effective from" date in the future.
3. Save. Every change is validated, written to `PricingHistory` and the audit log, and shown in "Price history".
4. Existing subscriptions keep their agreed price. Completed payments are never changed. New checkouts use the price in effect at checkout.
5. A plan or interval without a published price shows "Price not available yet" on the website and in the app; checkout returns `price_unavailable`.

## Song credits and the rights workflow

The church submits title, author, language, lyrics, **Credits** (optional attribution, at most 300 characters, plain text) and the mandatory rights declaration, plus an optional note on where the permission comes from. The submission goes to the moderation queue (`PENDING`). The moderator sees author, credits, contributor, rights declaration, permission source, reports and takedowns. **Approval is refused without the rights declaration, whatever the credits say.** Every decision stores the evidence (`SongModeration`) and an audit entry. "Show credits on screen" (licence condition) adds the credits line to the audience screen. Edits by the contributor go back to the queue; credits are kept unless changed.

## Webhooks

Paystack: `https://api.versefloo.com/v1/billing/webhooks/paystack`. The signature is checked against the raw body; processing is idempotent. Failed processing returns 500 (Paystack retries) and appears in admin → Payments ("Webhook errors") and System health.

## Speech failover

If the console shows "Using backup speech recognition", the primary failed or went silent while speech was detected. Check admin → System health and AI providers → Test connection. The service continues on the fallback. If both fail, the console can still show scriptures and songs manually.

## Bible translation imports

See BIBLE_TRANSLATION_SOURCES.md: `npm run bible:import -- --code KJV --file ./kjv.json`, review the report in admin, then turn the translation on.

## Monitoring

- `GET /v1/public/health` (database and Redis) for load balancers and uptime checks.
- Admin → System health: services, providers, webhook failures, latency, errors (resolve them there), queue counts.
- Sentry: set `SENTRY_DSN` (API, worker) and `NEXT_PUBLIC_SENTRY_DSN` (apps), plus `SENTRY_ENVIRONMENT` and `SENTRY_RELEASE`. Events are scrubbed.
- Logs: Pino JSON to stdout. Request IDs are in `x-request-id`. Secrets, OTPs, tokens, lyrics and transcripts are redacted.

## Production build and deployment

1. **API:** `docker build -t versefloo-api .` (see `Dockerfile`). Run migrations with `docker run … npx prisma migrate deploy`. Run the API (`node dist/server.js`) behind TLS at api.versefloo.com with WebSocket support and session affinity for `/v1/live/ws`. Run the worker with `node dist/worker.js`. Set `COOKIE_DOMAIN=.versefloo.com`, `CORS_ALLOWED_ORIGINS` to the three origins and `TRUST_PROXY=true` behind a proxy.
2. **Frontends:** each app is an independent Next.js server (`next build && next start`) or a Vercel project with its own root directory. Set `NEXT_PUBLIC_API_MODE=live`, `NEXT_PUBLIC_API_URL=https://api.versefloo.com`, `NEXT_PUBLIC_WS_URL=wss://api.versefloo.com` and the site/app URLs. Serve over HTTPS (service workers and the microphone need a secure context).
3. **DNS:** versefloo.com, app., admin., api. Put the admin console behind an IP allow-list or SSO proxy if possible.
4. **Secrets:** use your platform's secret store. Never commit `.env`. Rotate the Paystack, Resend, R2, Gemini, Deepgram, Anthropic and API.Bible keys in admin or env. `SESSION_SECRET` rotation invalidates OTPs in flight and CSRF tokens (users simply sign in again).

## Branding and domain

The product name, domains and email addresses are centralised in `packages/config/src/index.ts` (frontends) and `versefloo-api/src/config/branding.ts` (API): versefloo.com, support@versefloo.com (also reply-to), no-reply@versefloo.com (sender). Landing SEO values are edited in admin → Landing SEO.

## PWA install

- **Android/Chrome:** open the site or app → menu → Install app (or the install prompt).
- **iOS Safari:** Share → Add to Home Screen.

Each app has a manifest, icons, a versioned service worker that caches only static assets and the offline page (never API responses, private pages, WebSockets or payment pages), and an offline fallback.
