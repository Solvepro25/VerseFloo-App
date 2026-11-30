# versefloo-api

Backend for VerseFloo (versefloo.com): church accounts with email codes, one active device, Paystack billing with database-driven prices, Bible translations (local imports and API.Bible), song library with Credits and moderation, the live speech pipeline (Gemini Live → Deepgram fallback → reference detection → Claude for paraphrases), audience screens, data rights, and the admin API.

Stack: Node 22, TypeScript (strict), Fastify 5, PostgreSQL + Prisma 6, Redis + BullMQ, WebSockets, Zod, OpenAPI 3.1 at `/docs`, Pino, Argon2id, otplib (TOTP), Vitest, Docker, GitHub Actions.

## Quick start

```bash
npm ci
cp .env.example .env            # placeholders only; providers default to mock for development
npx prisma migrate deploy
npm run db:seed                 # plan structures WITHOUT prices, settings, Bible rights records, languages, legal drafts
ADMIN_BOOTSTRAP_EMAIL=you@versefloo.com ADMIN_BOOTSTRAP_NAME="You" npm run admin:bootstrap
npm run dev                     # http://localhost:4000, docs at /docs
npm run dev:worker              # jobs (needs REDIS_URL=redis://…)
```

With `REDIS_URL=memory://` (development and tests only) pub/sub and jobs run in-process. With `NODE_ENV=production` the server refuses to start if any provider is in mock mode, a secret is a placeholder, Redis is `memory://` or `SEED_DEMO=true`.

## Scripts

| Script | What it does |
|---|---|
| `dev` / `dev:worker` | API / worker with reload |
| `build` / `start` / `start:worker` | Production build (`dist/`) and run |
| `typecheck` / `lint` | `tsc --noEmit`, ESLint |
| `test` | All Vitest suites (unit; integration and WebSocket suites need `TEST_DATABASE_URL`) |
| `db:migrate` / `db:seed` | `prisma migrate deploy`, idempotent seed |
| `bible:import -- --code KJV --file ./kjv.json [--queue]` | Validated, idempotent translation import (see `docs/BIBLE_TRANSLATION_SOURCES.md`) |
| `admin:bootstrap` | Create the first Super Admin (only if none exists) |
| `openapi:export [file]` | Write the OpenAPI 3.1 document (default `openapi.json`) |

## Tests

```bash
TEST_DATABASE_URL=postgresql://user@localhost:5432/versefloo_test npm test
```

`TEST_DATABASE_URL` must name a disposable database whose name contains `test`. Migrations are applied (non-destructive) and the seed runs before the suites. Suites:

- `tests/unit`: reference parser, pricing, subscription states, metering, devices, permissions, thresholds, audit chain, import validation, credits, OTP, environment guard.
- `tests/integration`: auth and devices, pricing and Paystack billing (must-pass assertions 1–5), songs and Credits (6–12), admin auth/TOTP/RBAC/team/audit/providers/legal/support, Bible and API.Bible, export and deletion.
- `tests/ws`: live protocol with the replay harness (failover, resume, audience, forced logout, usage exhaustion).

## Layout

```
src/config        env (Zod), branding
src/domain        pure rules: pricing, subscription states, usage, devices, permissions, decision engine, credits, Bible parser and import validation
src/integrations  provider interfaces with real and mock adapters: payments, email, storage, speech, reasoning, bible, errors, provider-config
src/http          route helper (Zod → validation and OpenAPI), cookies, sessions, shared schemas
src/modules       public, auth, devices, account, billing, bibles, songs, data-rights, admin/*
src/live          live WebSocket protocol, session, detector, audience socket
src/jobs          queue (BullMQ or inline) and processors
src/services      accounts, billing, bible, otp, pricing, notify, system
prisma            schema, migrations (with the audit trigger), seed
```

Docs: `../docs/API.md`, `LIVE_PROTOCOL.md`, `INTEGRATIONS.md`, `RUNBOOK.md`, `DECISIONS.md`, `VERIFICATION.md`. If you received this project as `versefloo-api.zip`, those docs are included under `docs/`.

Support: support@versefloo.com
