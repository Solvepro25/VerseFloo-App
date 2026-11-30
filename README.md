# VerseFloo

VerseFloo listens during a church service and puts Bible scriptures and worship lyrics on the church screen. This repository holds the four projects of the platform:

| Project | Path | Dev URL | Production | What it is | ZIP |
|---|---|---|---|---|---|
| Landing site | `apps/landing` | http://localhost:3000 | versefloo.com | Marketing pages, live pricing from the database, FAQ, contact form, legal pages. PWA. | `landing-page.zip` |
| Customer app | `apps/app` | http://localhost:3001 | app.versefloo.com | Sign-up and sign-in with email codes, devices, live console (microphone → live WebSocket), audience screen, songs with Credits, Bible versions, usage, billing, settings, data rights. PWA. | `main-app.zip` |
| Admin console | `apps/admin` | http://localhost:3002 | admin.versefloo.com | Staff console: password + authenticator, pricing, customers, payments, moderation, Bible sources, AI providers, health, audit log, team. PWA, never indexed. | `admin-dashboard.zip` |
| API + worker | `versefloo-api` | http://localhost:4000 (`/docs`) | api.versefloo.com | Fastify, PostgreSQL/Prisma, Redis/BullMQ, WebSockets. See `versefloo-api/README.md`. | `versefloo-api.zip` |

Shared frontend packages: `packages/ui` (primitives, icons), `packages/tokens` (design tokens, fonts), `packages/config` (brand, URLs, API mode; **no prices**), `packages/api-types` (Zod contract and typed client shared with the API).

## Install

Frontends: Node 20.18+ (22 recommended), pnpm 10. Backend: Node 22, PostgreSQL 15+, Redis 7.

```bash
pnpm install
cp apps/landing/.env.example apps/landing/.env.local   # and the same for apps/app and apps/admin
# backend: see versefloo-api/README.md (npm ci, migrate, seed, admin:bootstrap, npm run dev)
pnpm dev                                               # all three apps
```

`NEXT_PUBLIC_API_MODE=live` (the default) talks to the API at `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL`. `NEXT_PUBLIC_API_MODE=mock` (or the older `NEXT_PUBLIC_USE_MOCKS=true`) runs the demo adapters for development and visual tests only. Mock mode never fakes payments, email delivery, speech recognition or Bible text; such actions show "Not connected to backend".

## Build and test

```bash
pnpm typecheck && pnpm lint && pnpm build              # frontends
cd versefloo-api && npm run typecheck && npm run lint && npm run build
TEST_DATABASE_URL=postgresql://…/versefloo_test npm test   # 120 API tests (unit, integration, WebSocket)
pnpm test                                               # Playwright, mock mode: routes, interactions, overflow 390/820/1280, a11y, PWA, visual
cd tests && E2E_DATABASE_URL=postgresql://…/versefloo_test npx playwright test -c playwright.live.config.ts   # live journeys across all four projects
```

> **Windows:** build from a terminal whose working directory starts with an upper-case drive letter (`C:\…`). See docs/ASSUMPTIONS.md T1.

## Package

```bash
python scripts/package-zips.py     # → dist-zips/landing-page.zip, main-app.zip, admin-dashboard.zip, versefloo-api.zip
```

Each ZIP contains its complete source, README, `.env.example`, its own lockfile and `docs/`, and installs and builds on its own.

## Docs

- Master prompt: `VERSEFLOO_MASTER_PROMPT.md`
- Inventory and audit: `docs/FRONTEND_PAGE_INVENTORY.md`, `docs/FRONTEND_AUDIT.md`, `docs/INTEGRATION_MATRIX.md`
- API: `docs/API.md` (generated from OpenAPI), `docs/LIVE_PROTOCOL.md`
- Integrations: `docs/INTEGRATIONS.md` (Paystack and Google Pay, Resend, R2, Gemini, Deepgram, Claude, API.Bible, Sentry), `docs/BIBLE_TRANSLATION_SOURCES.md`
- Operations: `docs/RUNBOOK.md` (install, migrations, workers, prices, credits workflow, webhooks, failover, imports, monitoring, deployment, backups, secrets)
- Decisions and results: `docs/DECISIONS.md`, `docs/VERIFICATION.md`, `docs/ASSUMPTIONS.md`, `docs/PLACEHOLDERS.md`
- Earlier frontend contract: `docs/BACKEND.md` (superseded by `docs/API.md`)

## Design source

The original design bundle is not committed; `design/screens/*.html` and `design/screens.json` (extracted) are, so the visual tests run without it. See `scripts/extract.py`.

## Licence

MIT (see `LICENSE`). Plus Jakarta Sans is under the SIL Open Font License 1.1 (`packages/tokens/fonts/OFL.txt`). Support: support@versefloo.com
